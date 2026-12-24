# Architecture

## Current foundation

The npm workspace contains the Express app in `apps/api`, the React/Vite app in `apps/web`, and canonical schemas in `packages/contracts`. Development proxies API requests through Vite. In production, Express serves the built SPA with reserved routing for `/api` and `/mcp`. SPA navigation requires an HTML Accept header. The process health endpoint has no database dependency in Part 1.

The JSON parser caps API bodies at 32 KiB and rejects compressed JSON. Helmet provides security headers. Responses use a generated request ID and safe error codes, and request logs record ID, elapsed time, and status. Neither input data nor request headers are included in those logs. Test configuration is passed directly to the app.

## Application topology

```mermaid
flowchart TD
  Browser[Browser] -->|HTTPS| Edge[Host TLS edge]
  Edge --> UI[Genie web app]
  UI -->|Chat and SSE| Agent[Genie orchestration and MCP client]
  Agent -->|Bounded model requests| Gemini[Google Gemini]
  Agent -->|User bearer token| MCP["MCP Streamable HTTP /mcp"]
  External[External MCP client] -->|HTTPS and user bearer token| Edge
  Edge --> MCP
  MCP --> Commerce[Shared commerce services]
  UI -->|Authenticated REST| Commerce
  Eval["POST /api/eval/token"] --> Identity[Identity and profiles]
  Identity --> DB[(PostgreSQL)]
  Commerce --> Rules[Server-side guardrails and transactions]
  Rules --> DB
```

| Model                  | Proposed keys and constraints                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| User, profile, session | One profile per user, unique normalized email where applicable, hashed credentials, expiring owner-scoped sessions |
| Restaurant, dish       | Preserve source IDs; dish foreign key to restaurant; indexes for city, availability, and menu lookups              |
| Cart, cart item        | One active cart per owner, version increment on edits, one item per dish and cart, positive bounded quantity       |
| Order, order item      | Owner-scoped, immutable item and price snapshots, lifecycle timestamps, unique placement reference                 |
| Confirmation           | Owner, cart ID and version, profile and total snapshot, expiration and consumption fields                          |
| Chat, message          | Owner-scoped history, persisted pending approval, safe tool traces                                                 |

### Competition requirements

- The application serves the exact token and MCP paths in [README](README.md) and all eight named tools. Service authorization derives the caller from the authenticated session or bearer token.
- Checkout requires an unexpired preview confirmation and an additional approval above ₹2,000. Genie requires an explicit new user action after showing the preview.
- ETA includes preparation and distance-based travel. Closed restaurants cannot take orders. Diet and allergen rules are enforced in code.
- Successful orders progress through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` via a simulator.

### Design decisions

- Use a modular Express application and PostgreSQL with Prisma. Catalogue data is read from authoritative tables seeded from the official JSON. Keep raw descriptions out of model context and select structured fields for tools.
- Calculate travel time using Haversine distance from restaurant to user and a fixed documented speed. Use a documented city-center fallback for evaluator profiles. Single-restaurant carts use the longest item prep time plus travel. Treat the dataset open flag as authoritative to keep availability reproducible.
- Store amounts in integer paise. A requested cap applies to the whole cart, with the profile default used when there is no explicit request. The profile default remains a hard ceiling until the user explicitly changes it in their profile. Simulated fees and taxes are zero. The preliminary token profile schema accepts budgets through ₹100,000 with paise precision.
- Bind short-lived confirmation records to the owner, cart version, profile, constraints, and exact snapshot. Revalidate and consume in the same transaction that creates the order. High-value placement issues a second challenge before creating an order. MCP can enforce this sequence, while Genie can additionally enforce a new human approval event at each stage.
- Derive simulated progression from persisted timestamps so it can continue across a process restart. Use SSE for chat and tracking. Use structured catalogue search and tool calling, with no model training or retrieval infrastructure required.
- Deploy a single HTTPS Node service with persistent managed PostgreSQL once authorized. Choose hosting after verifying streaming support, uptime, and capacity through the competition's 31 January 2027 requirement.

## Part 2 implemented data and identity

```mermaid
erDiagram
  USER ||--o| PROFILE : owns
  USER ||--o{ SESSION : authorizes
  USER ||--o| CART : owns
  USER ||--o{ ORDER : owns
  RESTAURANT ||--o{ DISH : lists
  RESTAURANT |o--o{ CART : scopes
  RESTAURANT ||--o{ ORDER : fulfills
  CART ||--o{ CART_ITEM : contains
  DISH ||--o{ CART_ITEM : references
  CART ||--o{ CONFIRMATION : snapshots
  CONFIRMATION ||--o| ORDER : authorizes
  ORDER ||--o{ ORDER_ITEM : snapshots
  ORDER ||--o{ ORDER_STATUS_EVENT : records
  USER ||--o{ GENIE_CONVERSATION : owns
  GENIE_CONVERSATION ||--o{ GENIE_TURN : records
```

The PostgreSQL migration uses one stable cart per user and unique dish lines. The confirmation foreign key includes the cart owner. The order foreign key includes the confirmation owner and allows one order per confirmation. Database checks cover coordinate pairing, catalogue ranges, positive quantities, version and expiry bounds, and the distinction between browser accounts with password hashes and evaluator users without credentials. Part 3 implements ordering and transition behavior on these tables.

Signup, demo provisioning, and evaluator provisioning each create a user, profile, empty cart, and session in one nested Prisma write. Passwords use Node's scrypt with a 16-byte random salt, 64-byte derived key, N=32768, r=8, and p=3. Unknown account logins run the same key derivation as known accounts. Sessions use 32 random bytes, persist only a SHA-256 digest and expiry, and distinguish cookies from bearer tokens. The server authenticates each request before deriving the owner for every profile query. Bearer profile calls and the MCP transport verify the same credentials. Production browser cookies are host-only with Secure, HttpOnly and SameSite Strict. Same-origin checks protect cookie writes and the API grants no cross-origin CORS access. Demo guests use the existing credentialless user kind with a two-hour browser cookie. Each new guest owns its cart and conversation history. Rate limiting bounds provisioning per source IP, and an existing valid browser session is reused.

A profile update locks the user's database row to serialize constraint changes. A change to diet, location, listed allergens or the budget increments both consent and cart versions, invalidates unused previews, and records profile compatibility issues on existing cart lines. Items remain available for correction. Commerce cart and checkout writes take the same owner lock before inspecting consent or changing the cart. Changing the address or city without an explicit coordinate pair clears stored coordinates. Approximate city centers serve as stable synthetic fallback origins.

| City      | Latitude | Longitude |
| --------- | -------: | --------: |
| Bengaluru |  12.9716 |   77.5946 |
| Chennai   |  13.0827 |   80.2707 |
| Delhi     |  28.6139 |   77.2090 |
| Hyderabad |  17.3850 |   78.4867 |
| Mumbai    |  19.0760 |   72.8777 |
| Pune      |  18.5204 |   73.8567 |

The seed validates the supplied fixture and uses parameterized, set-based upserts in one PostgreSQL transaction. It writes only restaurants and dishes and checks the final row counts before committing. The MCP transport now consumes the shared commerce services. Chat orchestration remains a subsequent phase.

## Part 3 commerce and order simulation

`apps/api/src/commerce` holds the service functions behind the REST router. The MCP adapter calls those same services using the authenticated user ID. Structured catalogue projections exclude descriptions at query time. Search evaluates each dish against the same constraints, ranks by text match, restaurant rating, dish rating, ETA, price, and IDs, and returns up to three eligible candidates per restaurant. The bounded per-city catalogue is practical to rank in-process. The response page and candidate cap limit payload growth.

Each cart write holds a row lock on its owner. Cart and checkout validation read current dish and restaurant values, with short shared catalogue locks during writes so a concurrent catalogue update cannot change the checked rows before commit. Updates keep a single restaurant and version a cart only as part of a successful transaction. Profile, request, and current catalogue safety rules are shared across search, profile revalidation, cart, preview, and placement. Removing a line can repair an invalid cart after a profile change. Explicit cart clearing requires the current version and releases the stored request constraints. A preference revision also requires the current version and retains request diet and allergen restrictions.

Repeating a delivered order is a version-checked cart edit. It reads dish IDs and quantities from the owner’s stored order under the same lock, requires an empty cart, and validates the full batch against current catalogue data and both profile and cart constraints. A stale or unsafe repeat leaves the cart untouched. The cart edit creates no approval or order.

An exact dish selection in Genie uses `get_menu` scoped to one dish and its restaurant, followed by `add_to_cart` with both IDs. Display names, when supplied, must match the catalogue. The cart write checks the restaurant again in the transaction and applies the current profile, conversation constraints, and cart totals. This path runs without a model call and uses the separate checkout and approval flow.

```mermaid
sequenceDiagram
  participant Client
  participant Commerce
  participant DB as PostgreSQL
  Client->>Commerce: Preview current cart
  Commerce->>DB: Validate and store owner-bound snapshot
  Commerce-->>Client: Exact cart and expiring confirmation
  Client->>Commerce: Place after approval
  opt Total exceeds ₹2,000
    Commerce->>DB: Store digest of short-lived challenge
    Commerce-->>Client: Additional approval required
    Client->>Commerce: Place with confirmation and challenge
  end
  Commerce->>DB: Revalidate and compare snapshot, consume once, create order, reset cart
  Commerce-->>Client: Simulated order
```

The durable confirmation binds owner, cart ID and version, profile consent version, item snapshot, price, ETA, and the delivery location. A challenge is valid only for its own high-value confirmation record. Transactions and database uniqueness prevent concurrent placement from creating duplicate orders. A failed write rolls back consumption and cart changes. Repeated placement after successful consumption returns a structured conflict. Genie captures each explicit approval in its own conversation state. An independently operated bearer client can perform the checkout sequence itself.

The simulator stores the placement timestamp, reconciles elapsed transitions during track or cancel, and writes each resulting event once. Every operation reads and writes only the caller's order. Cancellation is terminal and uses the reconciled status, including when a client has been offline since placement.

The implementation follows the documented transaction and shared row-lock behavior in [Prisma interactive transactions](https://www.prisma.io/docs/orm/v7/prisma-client/queries/transactions) and [PostgreSQL explicit locking](https://www.postgresql.org/docs/17/explicit-locking.html).

## Part 4 MCP transport and boundary

Express mounts the official SDK Streamable HTTP server at `/mcp`. Every request goes through an exact Origin check when an Origin header is supplied, then database-backed bearer verification. The POST JSON parser limits messages to 32 KiB. The adapter builds an SDK server and transport for each request and closes them after the response. The authenticated user ID lives in that request's handler closure. GET and DELETE authenticate and return 405 in stateless JSON response mode.

The SDK `Server` handles JSON-RPC, protocol negotiation, and request framing. The tool registry supplies static capabilities, shared Zod input validation, and typed successful and error payloads. Using the SDK request handlers lets the adapter return structured domain errors without exposing raw validation data, database errors, or arbitrary client input. Generated JSON schemas are served by `tools/list`. The output schemas describe disjoint success and error variants so clients that validate structured failures can read their codes and the high-value challenge. Tool callbacks delegate to the same cart, catalogue, order, and profile services as REST. The MCP layer has no direct database queries or model calls. Bearer credentials, confirmation IDs and submitted tool arguments stay out of HTTP logs.

Checkout preserves the Part 3 transaction and confirmation semantics. The protocol requires a valid preview and may require a second challenge. A client presents those approvals to the user. Genie's own orchestration can independently enforce that each approval came from a separate user action.

The transport was checked against the [MCP Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and the [official TypeScript SDK v1 server guide](https://ts.sdk.modelcontextprotocol.io/server).

## Part 5 Genie orchestration

Express authenticates the chat request and opens an official MCP SDK client against the application’s own `/mcp` over Streamable HTTP. Bearer clients reuse their token. Browser sessions receive a short-lived, per-user MCP grant that the server revokes during cleanup. Genie reads the current profile and cart from MCP. Vercel AI SDK runs bounded Gemini tool calling with a per-turn allowlist of catalogue and cart actions. The model receives structured catalogue data with raw descriptions omitted. Passwords, bearer credentials, precise addresses, and checkout secrets are kept out of model context.

`GenieConversation` stores current constraints, selected items, and pending action state for an authenticated owner. `GenieTurn` stores the request ID, redacted messages, trace, and replayable events. An expiring per-user lease serializes turns. On retry, a completed request replays its saved events and a conflicting request ID is rejected. The turn streams tool names, redacted fields, duration, and outcome as tools run. The assistant text is grounded in structured results and delivered after the turn is saved.

Checkout starts with a server-created preview. A later user message or conversation-bound approval ID can authorize placement. The state machine verifies expiry and cart version and handles the high-value challenge as a separate phase with its own approval ID. Cart edits replace pending approvals. Only the orchestrator can invoke checkout, cancel, or clear from chat. The commerce service independently enforces ownership and uses its transactional confirmation rules for every MCP client. Provider timeout and quota errors return a safe status so a client can display the failure. [AI SDK tool calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)

## Part 6 web workspace and order streams

The React workspace uses same-origin requests with the session cookie issued by Express. It loads owned conversation history and reconstructs saved responses and safe tool activity from recorded events. Chat submits a UUID for each turn and consumes the SSE response incrementally with a UTF-8 reader. MCP calls appear as they execute. Assistant text arrives as grounded SSE chunks after the server validates and saves the response. The browser renders chat and catalogue strings as text.

The cart comes from the commerce API after relevant mutations and MCP results, on window focus, and every four seconds in a visible tab. Older cart versions cannot overwrite a newer view. Direct quantity and remove actions provide the version they are based on. A confirmed restaurant switch checks the same version and replaces the cart inside one commerce transaction after validating the replacement. The preview card compares its version with the live cart. Text and button approvals use the same server state machine.

The order stream authenticates the request and rechecks the credential before producing each snapshot. Each connection receives the latest first page and then updated snapshots when persisted state changes. The server reconciles due simulator steps under the owner lock every 2.5 seconds while tracking, limits concurrent streams per owner, and closes each stream after approximately 30 seconds. The browser reconnects automatically, hydrates from the owned REST endpoint after an error, and polls REST while SSE is disconnected. History pagination uses the same owned order view. [MDN Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)

## Part 7 evaluation boundary

The live grader acts as an external client. It sends the supplied fixture profile to evaluator provisioning, verifies a fresh empty account, and uses the same chat stream and MCP execution as the web interface. Approval messages are issued as separate turns only after a preview matches the requested dish, quantity, total, dietary rules and current cart. The grader checks persisted orders over REST. The independent scoring code uses fixture metadata and a reference ETA calculation to avoid equating a model claim with a successful action.

The measured failures led to three safeguards in orchestration. Party-size requests carry their quantity through both MCP search and add. A named restaurant or supplied catalogue ID constrains the grounded selection. If a precise phrase was searched and produced no eligible match, a wider result is identified as an alternative and requires a selection. An explicit dish ID already verified by MCP can reach preview if the model stops after reading. Placement still belongs to the separate approval state machine. Provider transient errors and quota failures preserve their own codes so evaluation can retain the failed attempt and safely continue.

## Part 8 recommendations and voice

Genie routes meal and usual-dish requests to typed, read-only MCP tools. Meal lookup derives a local hour from the browser-provided IANA time zone and filters catalogue dishes with meal-appropriate categories. Usual-dish lookup reads only the caller’s latest 30 delivered orders, ranks dish IDs by frequency and recency, and looks up current catalogue records. Both apply the shared profile and cart constraints to a single serving. A subsequent cart update independently checks the entire cart. The tools return a bounded set of grounded choices and require no model call.

Voice uses the browser Web Speech APIs. The microphone starts only after a click. Final recognition text becomes a draft, and browser synthesis reads a finished reply only on demand. Recognition and synthesis are stopped when their controls unmount. Twiggy receives the submitted text through the usual chat route. The checkout state machine handles voice-originated text the same way as typed text, with a fresh approval turn for placement. Browser driver tests substitute recognition and synthesis events and use the real app for chat and tracking. [Web Speech API specification](https://webaudio.github.io/web-speech-api/)

## Part 9 release boundary

The non-root production container serves the built SPA and the application routes from one listener. The target TLS edge forwards same-origin requests and SSE without adding a second application. PostgreSQL is separate, uses TLS on the selected hosted provider, and owns all durable state. The health route checks the process. The release readiness route checks seeded catalogue counts. Keeping the provider health probe independent of PostgreSQL preserves the database’s opportunity to suspend when idle.

| Threat or failure                          | Control and test                                                                                                                                                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forged identity or cross-account access    | The server derives ownership from scoped session credentials, with strict origins on cookie writes, transactional owner checks, and owner-scoped tracking. External release verification checks foreign cart, preview and order access.                              |
| Unsafe or replayed checkout                | Typed input, current catalogue and profile checks, versioned snapshots, single-use confirmation, and transactional placement. Local HTTPS verification exercised direct allergen, diet and budget rejection and both high-value stages.                              |
| Catalogue or model injection               | Structured projections omit raw descriptions, and model tools exclude placement. Local MCP and live agent tests cover the boundary.                                                                                                                                  |
| Sensitive data in release or logs          | The Docker context excludes raw fixtures, credentials and artifacts. Application logs contain request metadata and safe error status.                                                                                                                                |
| Restarts and proxy interruption            | The persisted order and timeline survive process loss. The browser can reconnect or fetch the current order state over REST. Local HTTPS tests include restart recovery and event-stream delivery. Hosted cold starts and quotas still require separate measurement. |
| Shared evaluator endpoint and model budget | Evaluator provisioning is intentionally public and rate-limited. Each token is isolated and short-lived, and each Genie turn has a bounded model and tool budget. Heavy public use or repeated cold starts can still hit shared limits.                              |

See the [deployment and recovery guide](DEPLOYMENT.md) for runtime variables and verification commands.

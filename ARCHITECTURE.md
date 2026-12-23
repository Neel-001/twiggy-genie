# Architecture

## Current foundation

The npm workspace contains the Express app in `apps/api`, the React/Vite app in `apps/web`, and canonical schemas in `packages/contracts`. Development proxies API requests through Vite. In production, Express serves the built SPA with reserved routing for `/api` and `/mcp`. SPA navigation requires an HTML Accept header. The process health endpoint has no database dependency in Part 1.

The JSON parser caps API bodies at 32 KiB and rejects compressed JSON. Helmet provides security headers. Responses use a generated request ID and safe error codes, and request logs record ID, elapsed time, and status. Neither input data nor request headers are included in those logs. Test configuration is passed directly to the app.

## Planned application

```mermaid
flowchart TD
  UI[Genie web app] -->|Chat and SSE| Agent[Genie orchestration and MCP client]
  Agent -->|User bearer token| MCP["MCP Streamable HTTP /mcp"]
  External[External MCP client] -->|User bearer token| MCP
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

- The hosted origin exposes the exact token and MCP paths in [README](README.md) and all eight named tools. Service authorization derives the caller from the authenticated session or bearer token.
- Checkout requires an unexpired preview confirmation and an additional approval above ₹2,000. Genie requires an explicit new user action after showing the preview.
- ETA includes preparation and distance-based travel. Closed restaurants cannot take orders. Diet and allergen rules are enforced in code.
- Successful orders progress through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` via a simulator.

### Proposed decisions

- Use a modular Express application and PostgreSQL with Prisma. Catalogue data is read from authoritative tables seeded from the official JSON. Keep raw descriptions out of model context and select structured fields for tools.
- Calculate travel time using Haversine distance from restaurant to user and a fixed documented speed. Use a documented city-center fallback for evaluator profiles. Single-restaurant carts use the longest item prep time plus travel. Treat the dataset open flag as authoritative to keep availability reproducible.
- Store amounts in integer paise. A requested cap applies to the whole cart, with the profile default used when there is no explicit request. Confirm increases beyond the profile default. Simulated fees and taxes are zero. The preliminary token profile schema accepts budgets through ₹100,000 with paise precision.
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
```

The PostgreSQL migration uses one stable cart per user and unique dish lines. The confirmation foreign key includes the cart owner. The order foreign key includes the confirmation owner and allows one order per confirmation. Database checks cover coordinate pairing, catalogue ranges, positive quantities, version and expiry bounds, and the distinction between browser accounts with password hashes and evaluator users without credentials. Ordering and transition behavior is scheduled for Part 3.

Signup and evaluator provisioning each create a user, profile, empty cart, and session in one nested Prisma write. Passwords use Node's scrypt with a 16-byte random salt, 64-byte derived key, N=32768, r=8, and p=3. Unknown account logins run the same key derivation as known accounts. Sessions use 32 random bytes, persist only a SHA-256 digest and expiry, and distinguish cookies from bearer tokens. The server authenticates each request before deriving the owner for every profile query. Bearer profile calls verify the same credentials intended for the future MCP transport. Production browser cookies are host-only with Secure, HttpOnly and SameSite Strict. Same-origin checks protect cookie writes and the API grants no cross-origin CORS access.

A profile update locks the user's database row to serialize constraint changes. A change to diet, location, listed allergens or the budget increments both consent and cart versions, invalidates unused previews, and records profile compatibility issues on existing cart lines. Items remain available for correction. Later commerce writers should take the same owner lock before inspecting consent or mutating the cart. Changing the address or city without an explicit coordinate pair clears stored coordinates. Approximate city centers serve as stable synthetic fallback origins.

| City      | Latitude | Longitude |
| --------- | -------: | --------: |
| Bengaluru |  12.9716 |   77.5946 |
| Chennai   |  13.0827 |   80.2707 |
| Delhi     |  28.6139 |   77.2090 |
| Hyderabad |  17.3850 |   78.4867 |
| Mumbai    |  19.0760 |   72.8777 |
| Pune      |  18.5204 |   73.8567 |

The seed validates the supplied fixture and uses parameterized, set-based upserts in one PostgreSQL transaction. It writes only restaurants and dishes and checks the final row counts before committing. Ordering, MCP protocol, and chat behavior enter through the subsequent phases.

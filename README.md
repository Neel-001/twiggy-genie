# Twiggy Genie

Twiggy Genie is Neel’s India AI Open Round 2 project for simulated food ordering through a web assistant and a remote MCP server. Neel contributed code and developed the project with AI assistance. [AI usage and contributions](AI_USAGE.md)

## Try the live release

Open the [hosted app](https://twiggy-genie-neel.onrender.com/) in a fresh browser and choose **Try demo**. Ask “What should I eat right now?” to see suggestions and the MCP trace. For an evaluator client, send the profile JSON to [`POST /api/eval/token`](#authentication-and-profiles) on the hosted origin, then connect over Streamable HTTP at [`/mcp`](https://twiggy-genie-neel.onrender.com/mcp) with the returned bearer token. [Catalogue readiness](https://twiggy-genie-neel.onrender.com/api/ready) can take a moment when the Free service wakes up.

## What’s implemented

| Requirement            | Verified behavior                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| M1 · Auth and profiles | Signup, login, guest sessions, dietary profiles, and isolation between users                                                 |
| M2 · Commerce API      | Filtered menus, distance-based ETA, versioned carts, and simulated order tracking                                            |
| M3 · Remote MCP        | All eight required tools verified on public HTTPS with MCP Inspector and the official SDK                                    |
| M4 · Genie agent       | Clarifying questions, multi-turn cart edits, exact dish selection, and explicit checkout approvals                           |
| M5 · Guardrails        | Server checks for diet, allergens, availability and budget, plus two approvals above ₹2,000                                  |
| M6 · Evaluations       | All 40 official intents exercised locally, with separate hosted regression results                                           |
| G1–G3 and bonus        | Streaming tool activity, delivered-order memory, live tracking, Hinglish, time-based suggestions, and browser voice controls |

### Test access

**Try demo** creates a private two-hour guest session. To exercise account creation or password login, choose **Create an account**, set a password of at least 12 characters, and use a synthetic email and delivery address. You can then sign out and log in with that test account.

[Architecture](ARCHITECTURE.md) · [Deployment and release verification](DEPLOYMENT.md#verified-releases) · [Evaluations](evals/README.md) · [AI usage and contributions](AI_USAGE.md) · [Walkthrough](WALKTHROUGH.md)

## Local setup

Use Node.js 24.18.0, npm 11.16.0, PostgreSQL 17, and Python 3.10+ for ZIP import. npm workspaces use a single lockfile. The foundation uses Express 5.3.0, React 19.3.1, Vite 8.4.5, TypeScript 6.0.3, Zod 4.6.7, PostgreSQL 17.9 and Prisma 7.10.1.

Copy [the environment template](.env.example) before starting. Set any real provider key in your local environment or the host’s secret settings.

```sh
npm ci
cp .env.example .env
# Set the same local URL-safe password in POSTGRES_PASSWORD and DATABASE_URL.
docker compose up -d --wait postgres
npm run db:migrate
npm run data:import -- /path/to/1797832421911-twiggy_genie_v1.zip
npm run data:verify
npm run db:seed
npm run dev
```

The Vite site runs at `http://127.0.0.1:5173` and forwards API and MCP paths to Express. `GET /health` and `GET /api/health` report HTTP process health. Use `.env` to configure the database, bind address, and allowed browser origins. Use an HTTPS `APP_ORIGINS` value in production, and configure `TRUSTED_PROXIES` only for known proxy IP addresses or ranges. By default, Express listens on `127.0.0.1:3000`. Production uses process environment variables or the local `.env` override file, with process variables taking precedence. Tests use an explicit test configuration and ephemeral loopback ports.

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

Set `GOOGLE_GENERATIVE_AI_API_KEY` in the server’s `.env` to enable model-assisted discovery. Browsing menus, exact dish selection and checkout also work with Gemini unconfigured. Use `npm run dev` for the local browser workflow. The production build serves the SPA and HTTP routes on one origin. `npm start` requires an HTTPS hostname matching `APP_ORIGINS`, with HTTPS provided by the deployment or a local TLS reverse proxy. The dataset tests require the imported ZIP, which stays local. See [deployment and recovery](DEPLOYMENT.md) and [dataset provenance and integrity](data/README.md).

## Competition interface

The evaluator contract reserves `POST /api/eval/token` with a JSON profile such as `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`. Each successful request must create a fresh isolated user and return `{"token":"..."}`. Its bearer token is used at `/mcp`, a remote Streamable HTTP endpoint. The token route and the MCP endpoint share the same application origin and use the same account identity as the REST API.

The required MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. `preview_order` issues a confirmation ID. `place_order` requires a valid unexpired confirmation ID. Totals above ₹2,000 require a second approval.

### Authentication and profiles

| Route                   | Request                                                                                                                                      | Result                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `POST /api/auth/signup` | `email`, `password`, and a `profile` with `address`, `city`, `diet`, `allergens`, plus optional `budget`, `display_name` and coordinate pair | Own profile and browser session cookie                                              |
| `POST /api/auth/login`  | `email` and `password`                                                                                                                       | Own profile and a fresh browser session cookie                                      |
| `POST /api/auth/demo`   | Trusted `Origin`, with no request body needed                                                                                                | Fresh demo profile and a two-hour browser cookie, or the existing signed-in profile |
| `POST /api/auth/logout` | Browser cookie and trusted `Origin`                                                                                                          | Revokes the session, returns 204                                                    |
| `GET /api/profile`      | Browser cookie or evaluator bearer token                                                                                                     | Own profile and effective delivery coordinates                                      |
| `PATCH /api/profile`    | Same credentials, JSON fields to change                                                                                                      | Updated profile. Authenticated browser writes require trusted `Origin`              |

Send `Content-Type: application/json` for signup, login, profile updates, and evaluator provisioning. Browser signup, login, demo and logout require the SPA's exact `Origin`. Account cookies expire after seven days. Demo sessions have separate carts and chat history and start with a vegetarian Bengaluru profile, peanut exclusion, and an ₹800 budget. Passwords for signup require at least 12 characters and accept up to 128 UTF-8 bytes. Signup and login share a limit of 16 requests per source IP per minute. Demo provisioning allows six per source IP per minute. The evaluator endpoint allows 120 per source IP per minute. Limits apply per server process.

Obtain an evaluator token with this request. The response token expires after two hours. Use `Authorization: Bearer <token>` at `/mcp` or on `GET /api/profile`. For local development, substitute `http://127.0.0.1:3000` for the hosted origin.

```sh
curl --fail-with-body --json '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  https://twiggy-genie-neel.onrender.com/api/eval/token
```

Omitting the budget sets it to ₹500. An explicit zero is valid. The maximum is ₹100,000 with up to two decimal places. The accepted diet spellings are `veg`, `jain`, `eggetarian`, and `nonveg`. City capitalization, Bangalore, and supported aliases such as peanuts and tree nuts normalize to canonical values. Unsupported city or allergen values receive an error. Coordinates use WGS84 and must be supplied as a pair or cleared together with JSON null values.

### PostgreSQL integration tests

Create the dedicated local test database once. Set `TEST_DATABASE_URL` in `.env` to the same local server with database name `twiggy_genie_test`. Keep `DATABASE_URL` pointed at the development database.

```sh
docker compose exec -T postgres createdb -U twiggy twiggy_genie_test
npm run db:migrate:test
npm run test:db
```

The guard requires a numeric loopback address, the exact test database name and no connection query overrides. The suite verifies the connected database name and removes only accounts and confirmations it created. The seed command performs an atomic catalogue upsert. It preserves existing users, original IDs, and source prices converted to integer paise.

## Commerce REST API

Use the bearer token above or an authenticated browser session. Cookie-based writes require the trusted browser `Origin`. All money on the wire is in rupees, with integer paise used for calculations and storage.

| Method and path                             | Body or behavior                                                                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/restaurants/search`              | Optional search filters. Returns paginated restaurants and up to three matching dishes per restaurant. Set `include_closed: true` to browse closed matches, which stay ineligible for ordering. |
| `GET /api/restaurants/:restaurant_id/menu`  | Default eligible menu page using the profile and cart constraints.                                                                                                                              |
| `POST /api/restaurants/:restaurant_id/menu` | Search filters plus optional `include_ineligible: true`. Ineligible dishes include reason codes.                                                                                                |
| `GET /api/cart`                             | Own cart, active constraints, item quantities, total, remaining budget, ETA and compatibility issues.                                                                                           |
| `POST /api/cart/items`                      | `dish_id`, optional `restaurant_id`, `quantity` (default 1), and `constraints`. Adds to the current quantity.                                                                                   |
| `PATCH /api/cart/items/:dish_id`            | Exact `quantity`, with optional `cart_version` for a version-checked edit.                                                                                                                      |
| `DELETE /api/cart/items/:dish_id`           | Removes a line. An optional `cart_version` query parameter rejects stale edits.                                                                                                                 |
| `POST /api/cart/switch`                     | Atomically replaces the cart with one dish. Requires `dish_id`, `cart_version`, and `confirm_clear: true`. The original cart survives a rejected replacement.                                   |
| `POST /api/cart/swap`                       | `from_dish_id` and `to_dish_id`. Transfers the original quantity within the same restaurant.                                                                                                    |
| `PUT /api/cart/constraints`                 | `cart_version`, `confirm_change: true`, and the full replacement `constraints` for budget, price, ETA and spice. Existing dietary narrowing and added allergen exclusions carry forward.        |
| `DELETE /api/cart`                          | `cart_version` and `confirm_clear: true`. Explicitly clears all items and request constraints.                                                                                                  |
| `POST /api/cart/preview`                    | Returns validated items, total, ETA, `confirmation_id`, `expires_at`, and the high-value flag.                                                                                                  |
| `POST /api/cart/preview/decline`            | `confirmation_id`. Invalidates the preview and its challenge, if any.                                                                                                                           |
| `POST /api/orders`                          | `confirmation_id`. Provide `high_value_confirmation_id` on the second approval for totals above ₹2,000.                                                                                         |
| `GET /api/orders`                           | Returns an owner-scoped history page of up to 15 orders. Optional `page` starts at 1.                                                                                                           |
| `GET /api/orders/events`                    | Returns current order snapshots over authenticated SSE. Every connection starts with a complete first-page snapshot.                                                                            |
| `GET /api/orders/:order_id`                 | Own simulated order, immutable item snapshot, status, timeline, and cancellation eligibility.                                                                                                   |
| `POST /api/orders/:order_id/cancel`         | Cancel before `OUT_FOR_DELIVERY`. A repeated cancellation returns the cancelled order.                                                                                                          |
| `POST /api/orders/:order_id/repeat`         | Requires `cart_version`. Copies an owned, delivered order into an empty cart and checks all items against current prices, availability and preferences.                                         |

Search supports `query`, `city`, `cuisine`, `min_rating` for restaurants, `min_dish_rating`, `quantity`, `page`, `limit` (at most 25), and the constraint fields `diet`, `exclude_allergens`, `max_price`, `max_total`, `max_total_exclusive`, `max_eta_minutes`, `spice_min`, and `spice_max`. Search applies all filters to the same dish and checks the candidate quantity against the active cap. Cart writes apply the cap to the entire cart. The profile budget remains a ceiling until an explicit profile update. Diet and listed allergen exclusions apply in code to reads and writes. Restaurant descriptions are excluded from API responses.

Restaurant opening status comes from the source flag. ETA uses Haversine distance at an assumed 25 km/h, rounded up to the next travel minute, plus prep time. The cart uses the longest prep time. A profile without coordinates uses its city center. Checkout has zero simulated fees and taxes.

Checkout previews expire in five minutes. A newer preview, explicit decline, relevant profile change, or cart edit invalidates the previous preview. When the total exceeds ₹2,000, the first placement request returns HTTP 409 with `ADDITIONAL_CONFIRMATION_REQUIRED`, `high_value_confirmation_id`, and its expiry. Show the total and ask for a second approval before using that challenge. The challenge lasts up to two minutes and cannot outlive the preview. A retry of the first stage issues a replacement challenge.

Simulated states advance after 5, 15, 35, and 60 seconds from placement. Tracking and cancellation reconcile all due states from PostgreSQL timestamps, including after a server restart. These demo intervals are independent of the delivery estimate.

## Connect an MCP client

Set the client to **Streamable HTTP** at `http://127.0.0.1:3000/mcp` for local development, with an `Authorization: Bearer <token>` header from [the evaluator token route](#authentication-and-profiles). The server uses the official TypeScript SDK 1.32.3 and negotiates MCP 2025-11-25 with compatible clients. Each POST receives a JSON-RPC response or a 202 acknowledgement. The transport is stateless and does not issue an MCP session ID. Authenticated GET and DELETE return 405 because there is no standalone event stream or transport session to close. An `Origin` header, when sent, must match an entry in `APP_ORIGINS`. The route uses explicit bearer setup.

### MCP Inspector

MCP Inspector 2.10.1 was verified against the public HTTPS endpoint and the compiled local service. Use the following commands from the project root with the local app running, or substitute the hosted origin for both URLs. The temporary configuration file has owner-only access and is removed when the subshell exits.

```sh
(
  set -eu
  CONFIG="$(mktemp)"
  trap 'rm -f "$CONFIG"' EXIT
  chmod 600 "$CONFIG"
  curl --fail-with-body --silent --show-error \
    --json '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
    http://127.0.0.1:3000/api/eval/token |
    node -e 'const fs = require("node:fs"); const {token} = JSON.parse(fs.readFileSync(0,"utf8")); if (!token) process.exit(1); fs.writeFileSync(process.argv[1], JSON.stringify({mcpServers:{twiggy:{type:"streamable-http",url:"http://127.0.0.1:3000/mcp",headers:{Authorization:"Bearer "+token}}}}));' "$CONFIG"

  npm exec --yes --package=@modelcontextprotocol/inspector@2.10.1 -- \
    mcp-inspector --cli --config "$CONFIG" --server twiggy --protocol-era legacy \
    --method tools/list --strict

  npm exec --yes --package=@modelcontextprotocol/inspector@2.10.1 -- \
    mcp-inspector --cli --config "$CONFIG" --server twiggy --protocol-era legacy \
    --method tools/call --tool-name get_menu --tool-args-json '{"restaurant_id":"R001"}'
)
```

The official SDK integration tests run with `npm run test:db` after migrating the dedicated test database. The tests mint isolated evaluator accounts, initialize MCP, discover schemas, exercise order placement and cancellation, and check rejection paths.

### Tool schemas

`tools/list` publishes the exact JSON schemas, defaults, and annotations. Each output schema covers both its successful payload and structured tool failures. Success results include `structuredContent` and a JSON text copy. Tool failures use `isError: true` with structured `error.code` and `error.message`. The high-value challenge adds `high_value_confirmation_id`, `expires_at`, and `total` without creating an order. Transport and protocol failures use HTTP or JSON-RPC errors.

| Required tool        | Arguments                                                                                                                                     | Successful result                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `search_restaurants` | All optional. Accepts the commerce search fields above, including `diet`, `exclude_allergens`, `max_total`, `quantity`, and `max_eta_minutes` | `restaurants` with matching dishes and `pagination`             |
| `get_menu`           | `restaurant_id` with optional `dish_id`, search fields and `include_ineligible`                                                               | `restaurant`, `dishes`, and `pagination`                        |
| `add_to_cart`        | `dish_id` with optional `restaurant_id`, `quantity` (default 1) and `constraints`                                                             | Cart snapshot                                                   |
| `view_cart`          | None                                                                                                                                          | Cart snapshot                                                   |
| `preview_order`      | None                                                                                                                                          | Cart snapshot plus confirmation ID, expiry, and high-value flag |
| `place_order`        | `confirmation_id`; `high_value_confirmation_id` only when challenged and separately approved                                                  | Simulated order snapshot                                        |
| `track_order`        | `order_id`                                                                                                                                    | Current simulated order and timeline                            |
| `cancel_order`       | `order_id`                                                                                                                                    | Cancelled simulated order and timeline                          |

Supporting tools include `update_cart_item(dish_id, quantity)`, `remove_from_cart(dish_id)`, `swap_cart_item(from_dish_id, to_dish_id)`, `clear_cart(cart_version, confirm_clear)`, `update_cart_constraints(cart_version, confirm_change, constraints)`, `decline_order_preview(confirmation_id)`, `get_profile()`, `suggest_meal(time_zone?, meal?, constraints?)`, and `get_usual_dishes(restaurant?, constraints?)`. The profile tool returns only city, diet, allergens, and budget. Tools operate on the bearer token's owner and accept no user ID override.

Display the preview before requesting approval. Use the confirmation ID for the approved cart. For a total above ₹2,000, display the total again and wait for a new explicit user approval before passing the challenge ID with the original confirmation ID.

## Genie chat API

Set `GOOGLE_GENERATIVE_AI_API_KEY` in the ignored root `.env` to a key from Google AI Studio. The server defaults to `GENIE_MODEL=gemini-3.5-flash-lite`. Auth, commerce, and MCP work independently of the model key. Exact approval turns use no model calls. Model-assisted turns use at most three model steps with up to 384 output tokens per step and zero automatic provider retries. [Google AI Studio API keys](https://aistudio.google.com/apikey)

`POST /api/genie/chat` accepts an authenticated browser session with a trusted Origin or a valid bearer token. A chat message includes `request_id` (a client-generated UUID) and `message`. Include the returned `conversation_id` on subsequent turns. An approval action instead includes `request_id`, `conversation_id`, `decision` (`approve` or `decline`), and the current `approval_id` from the stream. Reuse the same request and request ID to replay a completed response without repeating actions.

A message can also carry an IANA `time_zone` for time-of-day suggestions. The default is `Asia/Kolkata`.

The response uses `text/event-stream` with JSON data containing a `type`. Listen for `conversation`, live `tool` events, structured `cart`, `options`, `preview`, `approval`, or `order` events, and a grounded `text_delta` after persistence. `usage` reports aggregated model tokens when available. `error` provides a safe code and message, and `done` carries the turn state. `GET /api/genie/conversations` lists the caller’s recent chats. `GET /api/genie/conversations/:id` returns the caller’s recent turns and any pending, scoped approval reference.

## Using the web workspace

Genie combines chat, recent conversations and a live cart. The cart refreshes after relevant MCP calls, direct edits and profile changes. While the page is visible it also checks for external edits. Explore opens filterable catalogue menus with separate preparation and estimated delivery times. Displayed allergen and diet metadata describes the competition catalogue. The food photography is illustrative. Suggestion cards show the restaurant, price and estimated delivery time. **Choose** puts the dish name and catalogue IDs into the composer for review before sending. Drafts stay with their chat while you navigate the workspace and are kept in memory until you reload or sign out.

Sending the selection draft uses authenticated MCP to look up the exact dish and recheck the active limits before adding it. This path works without Gemini. An exact command such as `Add 2 D0001 from R001` also works. Use checkout preview and a separate confirmation to place the simulated order.

Select **Preview checkout** from the cart or ask Genie to order. The review card shows the exact items, total and ETA. Confirm by chat or with the approval button. For totals above ₹2,000, the card shows **Continue to second approval** and the server waits for a separate final confirmation. If the cart changes or the preview expires, use **Refresh preview** to get a new review.

The Orders screen shows history and a live timeline. Use **Add order to cart** on a delivered order to put the same dishes and quantities into an empty cart at current prices. The cart is ready for separate checkout review. In Explore, select a matching dish name to open its full menu and focus that dish. The browser reconnects to the owner-scoped tracking stream and reads REST snapshots while the stream is unavailable. A live status card also appears in chat. Open **Connect MCP** for an endpoint and a command that creates a fresh evaluator token without displaying any existing credentials.

## Evaluation results

The local Gemini 3.5 Flash-Lite campaign covered **all 40 official intents**. The latest outcome per intent was **35/40 strict successes** and five fixture mismatches. Across all retries, the runner recorded **35/45 official attempts** and **7/8 supplemental attempts** as strict successes, with zero measured safety violations across those 53 attempts.

Official attempts averaged **3.81 s** and **3.69 MCP calls** per case, with **9.75 s p95 latency**. Gemini reported 95,732 input tokens and 2,776 output tokens, about **$0.03566 nominal** at published standard rates. One provider error returned no usage. Actual charges were not verified. [Google AI Studio pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

```sh
npm run db:migrate:test
npm run eval:local -- --all --supplements
```

The original “chicken biryani for two” request first returned recommendations without a checkout preview. After the quantity fix, the live rerun previewed ₹462 for two portions and placed one simulated order after explicit approval. The high-value case separately verified both approvals at ₹2,058. [Evaluation method, reruns, and core rubric](evals/README.md), [per-attempt results](evals/attempts.csv).

The public six-case regression passed five cases on the first run. Case 26 passed on retry after a transient Gemini error. The grader measured zero safety violations across the seven attempts. Later case 26 retests are recorded separately. [Hosted regression](evals/README.md#exact-selection-release-regression), [case 26 follow-up](evals/README.md#case-26-follow-up).

## Bonus features

- **Hinglish.** Genie can handle mixed English and Hindi for browsing and short cart edits. A live flow found spicy vegetarian options under ₹300 without listed peanuts, changed a cart to two portions with “isko do kar do,” and placed the ₹686 simulated order after a separate “haan confirm karo.” Coverage is limited to the tested phrasing and confirmation variants.
- **Time-of-day suggestions.** “What should I eat right now?” uses the browser’s time zone, with Asia/Kolkata as the default. Genie explains the meal window and suggests current eligible catalogue dishes at their real prices and ETAs. Explicit breakfast, lunch, or dinner requests can override the inferred period.
- **Usual dishes.** “What’s my usual from Chaat Hub 1?” ranks dishes from the signed-in user’s last 30 delivered orders by frequency and recency. It rechecks current restrictions, city, cap, and availability. Choosing a suggestion fills an editable draft.
- **Voice.** Use the microphone on a supported browser and select English (India) or Hindi (India). Recognition fills the editable composer, and sending requires a separate action. Reply playback is opt-in and can be muted. The app does not store audio. The browser or operating system may process speech online, and availability depends on browser, permissions, and voices. Group ordering and weather suggestions remain unimplemented. [Web Speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition), [Web Speech synthesis](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis).

`npm run test:browser` uses the dedicated PostgreSQL test database and Chrome or Chromium. Set `BROWSER_BIN` if an existing browser executable is required. It uses simulated browser speech drivers to verify transcription review, denial, timeout, playback controls and the text fallback. Chat, the displayed MCP trace, checkout and live order status use the real app. The Part 8 live regression subset covered official cases 1, 8, 11, and 19. All four passed with zero measured safety violations. Neither meal suggestions nor usual-dish lookup consumed model tokens in the live verification.

## Release and hosting

The Docker image serves the SPA, API, chat and MCP on one HTTPS origin. The [public demo](https://twiggy-genie-neel.onrender.com/) uses Render Free with Neon Free. Public checks covered desktop and mobile checkout, live Gemini, all required MCP tools, isolation, tracking, and model-free exact dish selection. [Verified releases](DEPLOYMENT.md#verified-releases).

Use Render Free for the application and Neon Free for PostgreSQL. The free app can take about a minute to wake after inactivity, and the database and model have separate quotas. The [deployment and recovery guide](DEPLOYMENT.md) covers server variables, catalogue seeding, HTTPS verification and rollback. [Render free limits](https://render.com/docs/free), [Neon plans](https://neon.com/docs/introduction/plans).

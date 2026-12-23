# Twiggy Genie

Twiggy Genie is an India AI Open Round 2 project for simulated food ordering through a web assistant and a remote MCP server.

## Build status

| Feature                                                  | Status                               |
| -------------------------------------------------------- | ------------------------------------ |
| Express API, React workspace, health, fixture validation | Part 1 verified locally              |
| M1 Auth, profiles, isolated evaluator users              | API verified locally with PostgreSQL |
| M2 Commerce and order simulator, M5 server guardrails    | Planned for Part 3                   |
| M3 Remote MCP                                            | Planned for Part 4                   |
| M4 Agent and web app, G1 streaming and G3 tracking       | Planned for Parts 5–6                |
| M6 End-to-end evaluations                                | Planned for Part 7                   |
| G2 Preference memory and bonus features                  | Planned for Part 8                   |
| Public application deployment                            | Planned for Part 9                   |

The API supports local signup with a test-only email and password. The browser account flow and measured intent evaluations are scheduled for later parts. See [build status](BUILD_STATUS.md), [architecture](ARCHITECTURE.md), and [AI usage](AI_USAGE.md).

## Local setup

Use Node.js 24.18.0, npm 11.16.0 and Python 3.10+ for ZIP import. npm workspaces use a single lockfile. The foundation uses Express 5.3.0, React 19.3.1, Vite 8.4.5, TypeScript 6.0.3, Zod 4.6.7, PostgreSQL 17.9 and Prisma 7.10.1.

```sh
npm ci
cp .env.example .env
# Replace CHANGE_ME in .env with a local-only URL-safe password.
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
APP_ORIGINS=https://genie.example.test npm start
```

With the production build running, Express serves the SPA and HTTP routes at the same origin. Set `APP_ORIGINS` to the actual HTTPS browser origin on a deployed host. The dataset tests require the imported ZIP, which stays local. See [dataset provenance and integrity report](data/README.md).

## Competition interface

The evaluator contract reserves `POST /api/eval/token` with a JSON profile such as `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`. Each successful request must create a fresh isolated user and return `{"token":"..."}`. Its bearer token is used at `/mcp`, a remote Streamable HTTP endpoint. The token route and reusable bearer verifier work. The MCP endpoint is reserved for the Part 4 transport.

The required MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. `preview_order` issues a confirmation ID. `place_order` requires a valid unexpired confirmation ID. Totals above ₹2,000 require a second approval.

### Authentication and profiles

| Route                   | Request                                                                                                                                      | Result                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `POST /api/auth/signup` | `email`, `password`, and a `profile` with `address`, `city`, `diet`, `allergens`, plus optional `budget`, `display_name` and coordinate pair | Own profile and browser session cookie                                 |
| `POST /api/auth/login`  | `email` and `password`                                                                                                                       | Own profile and a fresh browser session cookie                         |
| `POST /api/auth/logout` | Browser cookie and trusted `Origin`                                                                                                          | Revokes the session, returns 204                                       |
| `GET /api/profile`      | Browser cookie or evaluator bearer token                                                                                                     | Own profile and effective delivery coordinates                         |
| `PATCH /api/profile`    | Same credentials, JSON fields to change                                                                                                      | Updated profile. Authenticated browser writes require trusted `Origin` |

Send `Content-Type: application/json` for signup, login, profile updates, and evaluator provisioning. Browser signup, login and logout require the SPA's exact `Origin`. Cookies expire after seven days. Passwords for signup require at least 12 characters and accept up to 128 UTF-8 bytes. Signup and login share a limit of 16 requests per source IP per minute. The evaluator endpoint allows 120 per source IP per minute. Limits apply per server process.

Obtain a local evaluator token with this request. The response token expires after two hours. Until the MCP transport is implemented, verify it using `Authorization: Bearer <token>` on `GET /api/profile`.

```sh
curl --fail-with-body --json '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  http://127.0.0.1:3000/api/eval/token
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

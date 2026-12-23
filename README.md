# Twiggy Genie

Twiggy Genie is an India AI Open Round 2 project for simulated food ordering through a web assistant and a remote MCP server.

## Build status

| Feature                                                  | Status                  |
| -------------------------------------------------------- | ----------------------- |
| Express API, React workspace, health, fixture validation | Part 1 verified locally |
| M1 Auth, profiles, isolated evaluator users              | Planned for Part 2      |
| M2 Commerce and order simulator, M5 server guardrails    | Planned for Part 3      |
| M3 Remote MCP                                            | Planned for Part 4      |
| M4 Agent and web app, G1 streaming and G3 tracking       | Planned for Parts 5–6   |
| M6 End-to-end evaluations                                | Planned for Part 7      |
| G2 Preference memory and bonus features                  | Planned for Part 8      |
| Public application deployment                            | Planned for Part 9      |

Test login credentials and evaluation metrics will be documented when those features are implemented. See [build status](BUILD_STATUS.md), [architecture](ARCHITECTURE.md), and [AI usage](AI_USAGE.md).

## Local setup

Use Node.js 24.18.0, npm 11.16.0 and Python 3.10+ for ZIP import. npm workspaces use a single lockfile. The foundation uses Express 5.3.0, React 19.3.1, Vite 8.4.5, TypeScript 6.0.3, and Zod 4.6.7.

```sh
npm ci
npm run data:import -- /path/to/1797832421911-twiggy_genie_v1.zip
npm run data:verify
npm run dev
```

The Vite site runs at `http://127.0.0.1:5173` and forwards API and MCP paths to Express. `GET /health` and `GET /api/health` report HTTP process health. Copy `.env.example` to `.env` if you need to set `HOST` or `PORT`. By default, Express listens on `127.0.0.1:3000`. Production uses process environment variables or the local `.env` override file, with process variables taking precedence. Tests use an explicit test configuration and ephemeral loopback ports.

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
npm start
```

With the production build running, Express serves the SPA and HTTP routes at the same origin. The dataset tests require the imported ZIP, which stays local. See [dataset provenance and integrity report](data/README.md).

## Competition interface

The evaluator contract reserves `POST /api/eval/token` with a JSON profile such as `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`. Each successful request must create a fresh isolated user and return `{"token":"..."}`. Its bearer token is used at `/mcp`, a remote Streamable HTTP endpoint. Both routes currently return JSON 404 responses.

The required MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. `preview_order` issues a confirmation ID. `place_order` requires a valid unexpired confirmation ID. Totals above ₹2,000 require a second approval.

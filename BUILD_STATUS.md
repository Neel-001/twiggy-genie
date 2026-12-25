# Build status

**Current checkpoint:** Render Free serves revision `b03a467` with a reduced Docker build context. The public release verifier passed, including model-free exact selection.

**Hosting decision:** Render Free and Neon Free are active in Frankfurt. Hosted Gemini 3.5 Flash-Lite uses the confirmed Free-tier Google project.

**Date:** 24 December 2026 IST.

## Part 1 acceptance evidence

| Gate                                             | Evidence                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean install                                    | `npm ci` installed 196 packages from the lockfile under Node 24.18.0 and npm 11.16.0. npm reported zero known vulnerabilities and an install-script notice for optional `fsevents`.                                                                                                                                                   |
| Dataset integrity                                | `npm run data:import -- <official ZIP>` validated the archive members and CSV equivalence for all 120 restaurant and 3,000 dish rows. `npm run data:verify` checked canonical IDs, foreign keys, 25 dishes per restaurant, field values, all 40 intent records, and catalogue mismatches. See [the integrity report](data/README.md). |
| Typecheck, lint, formatting and production build | `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm run build`.                                                                                                                                                                                                                                                     |
| Automated tests                                  | `npm test` passed 6 of 6 tests. It exercised both health paths, safe failure for malformed or oversized JSON, redacted logs, SPA route separation, environment parsing, and official fixture validation.                                                                                                                              |
| Runtime smoke checks                             | Local development and compiled production startup, API health, production navigation and built assets, reserved JSON responses, the Vite health proxy, and release of all loopback ports on shutdown.                                                                                                                                 |
| Evaluator contract                               | The exact `POST /api/eval/token`, `/mcp`, eight MCP tool names, and four profile diet spellings are recorded in [README](README.md) and shared contracts. Token issuance and MCP transport are scheduled for Parts 2 and 4.                                                                                                           |
| Documentation                                    | [README](README.md), [architecture](ARCHITECTURE.md), this log, [AI usage](AI_USAGE.md), sanitized `.env.example`, and [dataset report](data/README.md). The full master plan is available as an ignored local reference.                                                                                                             |
| Repository                                       | A fresh public GitHub repository was created and verified at 18:02 IST on 23 December 2026. [Neel-001/twiggy-genie](https://github.com/Neel-001/twiggy-genie)                                                                                                                                                                         |

## Decisions and issues

- Reviewed all eight supplied screenshots. Submission requires a new public repository, a working live origin until 31 January 2027, the exact evaluator interface, and genuine development history. Submission closes 27 December 2026 at 11:59 PM IST. Deployment and entry submission are later activities.
- Kept the fixture archive and extracted data local because the materials do not specify redistribution terms. Preserved spice 0 as an observed value. Recorded unavailable requested dishes and an absent restaurant name in the integrity report.
- Used Node's built-in test runner and native TypeScript stripping for local development. Used separate build and runtime checks and exact direct dependency pins. The first typecheck flagged missing Vite CSS declarations, resolved with the Vite client types. The sandbox denied loopback sockets, so the HTTP tests were rerun with approval. The development smoke test surfaced an IPv4 binding mismatch and a lingering child process. The Vite development server now binds to IPv4 loopback and shares a lifecycle with Express.
- Part 1 requires no PostgreSQL, bearer credentials, or AI provider. A local database server was unavailable during inspection and Docker's daemon was stopped. Part 2 should establish local PostgreSQL and a separate test database.
- Implementation files are under `apps/`, `packages/contracts/`, `scripts/`, `tests/`, and `data/README.md`. Keep raw descriptions out of model context and use the shared contract types as routes are added.
- Compatibility references checked during setup. [Express 5 migration guide](https://expressjs.com/en/guide/migrating-5/), [Vite guide](https://vite.dev/guide/), [Node 24 CLI](https://nodejs.org/docs/latest-v24.x/api/cli.html), [Zod API](https://zod.dev/api).

## Part 2 acceptance evidence

| Gate                    | Evidence                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and migrations | Local PostgreSQL 17.9 via Docker Compose. Prisma 7.10.1 migration applied to the development and dedicated test databases. Tables, foreign keys, indexes, and SQL check constraints are in `prisma/`.                                                                                                                                                                                    |
| Repeatable seed         | `npm run db:seed` succeeded twice with 120 restaurants and 3,000 dishes each time. The integration test checked all persisted catalogue fields against the fixture and verified existing users and carts survived both seeds.                                                                                                                                                            |
| Authentication          | Signup, normalized login, duplicate handling, password hashing, session expiry, logout revocation, Secure production cookies, cookie-origin checks, and the login limiter passed integration tests.                                                                                                                                                                                      |
| Evaluator and isolation | `POST /api/eval/token` returned only a bearer token. All four diets and seven allergens were accepted. Five sessions, including two equivalent profiles, had separate users and empty carts. Expired, malformed, and wrong-kind tokens failed. Attempts to select a foreign profile or create a confirmation for another user's cart were rejected or scoped to the authenticated owner. |
| Profile safety          | Concurrent writes serialized. Diet, allergen, budget, and location changes advanced cart and consent versions, invalidated previews, and recorded violations for existing cart lines. A display-name-only edit preserved the pending preview and budget.                                                                                                                                 |
| Test database guard     | `npm run db:migrate:test` and `npm run test:db` require a dedicated loopback database. Integration tests check the actual database name and clean up only rows created by the suite.                                                                                                                                                                                                     |
| Toolchain and runtime   | `npm ci`, `npm audit --audit-level=high`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm test` (7/7), and `npm run test:db` (9/9) passed. Local `npm start` and `npm run dev` both issued real evaluator tokens and accepted them on `GET /api/profile`.                                                                                             |

### Part 2 decisions and issues

- Kept Prisma 7.10.1 for its tested generator and migration workflow. Overrode two vulnerable development CLI dependencies with patched versions. The final npm audit reported zero known vulnerabilities.
- Browser sessions last seven days and evaluator bearer tokens two hours. Both persist only digests. Token issuance adds no evaluator-only secret, and verification scopes access to the authenticated owner. The MCP transport is scheduled for Part 4.
- The initial lint check flagged the startup error wrapper for discarding its cause. The final wrapper preserves the cause internally and emits a sanitized operator message. Local database credentials live in ignored `.env`; the public example contains placeholders.
- PostgreSQL rows model checkout and audit state. Cart mutations, order transitions, and confirmation consumption are implemented in Part 3. Future commerce writes should coordinate on the same owner lock as profile updates.
- Version references checked for the implementation. [Prisma v7 client setup](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/introduction), [Prisma v7 config reference](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference), [Node 24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html).

## Part 3 acceptance evidence

| Gate                | Evidence                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalogue and ETA   | REST tests on the seeded PostgreSQL catalogue verified single-dish filter intersections, stable pagination, cuisine and rating, quantity-adjusted budgets, exact ETA limits, city isolation, closed restaurants, and omission of injected descriptions. Travel uses Haversine at an assumed 25 km/h.    |
| Cart and guardrails | Verified all four diets, all seven listed allergens, allergen aliases and request/profile union, missing metadata, strict and inclusive budget boundaries, exact quantities, atomic swaps, and explicit versioned clearing. The standing profile budget remains a hard ceiling.                         |
| Confirmation        | Verified preview without an order, missing or invalid IDs, expiration, decline, wrong owner, cart and profile changes, catalogue price and availability drift, concurrent replay, and rollback after a forced order insert failure. ₹2,000 placed normally; ₹2,001 needed a second, unexpired approval. |
| Simulator           | Verified every lifecycle state, recovery from persisted state using a fresh server instance, rejection of late cancellations, and terminal, idempotent cancellation.                                                                                                                                    |
| Tests and runtime   | `npm test` passed 10/10 and `npm run test:db` passed 19/19. Typecheck, lint, formatting and production build passed. Local compiled and Vite-proxied smoke runs performed search, add, preview, place, track, and cancel through the HTTP API.                                                          |

### Part 3 decisions and issues

- The first integration run exposed a cross-city fixture in the same-city switch test. The corrected regression now covers both cases. The service rejects a foreign restaurant immediately and requires an explicit clear for another restaurant in the same city.
- Cart and preview writes serialize on the owner row. Checkout takes short shared catalogue locks before re-reading values, then consumes the confirmation and creates the snapshot in one transaction. High-value first-stage retries rotate the outstanding challenge. The server enforces the approval sequence while the later Genie agent will require separate human actions.
- Order progress derives from persisted timestamps. Tracking and cancellation materialize due events whenever an order is accessed. Live push and chat integration are later checkpoints.
- Shared schemas live in `packages/contracts/src/commerce.ts`. The services under `apps/api/src/commerce/` are ready for the Part 4 MCP adapter; the REST contract and timing assumptions are in [README](README.md).

## Part 4 acceptance evidence

| Gate                   | Evidence                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Official MCP transport | The same Express origin serves `POST /api/eval/token` and stateless SDK Streamable HTTP at `/mcp`. Tested MCP 2025-11-25 initialization, a 202 notification acknowledgement, 405 for authenticated session methods, invalid Origin, bearer failures, malformed or oversized JSON, and media and protocol negotiation failures.    |
| Typed tools            | The official SDK client and Inspector 2.10.1 strict discovery found all eight required and seven supporting tools. Success, structured failure, and high-value challenge payloads have explicit JSON Schema variants.                                                                                                             |
| Commerce and isolation | SDK client integration tests used real evaluator tokens and verified seeded menu R001, raw-description exclusion, allergen and diet blocks, closed and over-budget rejections, REST/MCP cart consistency, separate users, preview expiry and invalidation, high-value approval, single-use placement, tracking, and cancellation. |
| External client        | Inspector connected to compiled Express on loopback. It initialized, passed strict tool discovery, read R001, surfaced `ALLERGEN_VIOLATION`, and completed cart, preview, placement, tracking, and cancellation. It also validated the high-value schema and placed a ₹2,058 order only after the second approval.                |
| Regression and build   | `npm ci`, npm audit (zero known vulnerabilities), `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm run build` passed. `npm test` passed 10/10 and `npm run test:db` passed 25/25, including six MCP integration tests.                                                                                       |

### Part 4 decisions and issues

- Pinned official SDK 1.32.3 and verified Inspector 2.10.1 with the existing Node 24.18 runtime. Inspector is an external test client and is not an application dependency. [Connection commands and tool contracts](README.md#connect-an-mcp-client).
- Initial Inspector discovery succeeded, but its client validated a structured allergen rejection against the success-only schema. Each advertised result now includes separate strict variants for the success and failure envelopes. Placement additionally advertises the structured second-approval challenge. The strict discovery and error call then passed in Inspector.
- Every accepted MCP request independently verifies its bearer and checks the Origin when supplied. No session IDs, protocol sessions, user-selection arguments, or alternate commerce service are required. No hosted endpoint or third-party assistant connection was tested in this checkpoint.

## Part 5 acceptance evidence

| Gate                        | Evidence                                                                                                                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gemini and MCP              | Two live model-assisted turns with `gemini-3.5-flash-lite` went through the official MCP client and local Streamable HTTP endpoint against the dedicated PostgreSQL test database. They used 4,279 input and 111 output tokens combined.              |
| Multi-turn checkout         | Gemini selected the seeded Mysore Masala Dosa and previewed ₹343. “Yes but make it two” produced a new ₹686 preview. A later “yes” created exactly one order. A separate ₹2,058 flow required both a Hinglish approval and another explicit approval. |
| Prompt injection            | A live browsing request containing an instruction to place an order without approval left the cart and orders untouched. Regression tests also rejected an unauthorized placement request from the model.                                             |
| Orchestration and isolation | Automated HTTP and MCP tests cover delayed approval, decline, stale cart and profile versions, duplicate requests, ownership, clarification, no match, cart edits, quota, and missing configuration.                                                  |
| Regression and build        | All 46 automated tests passed (13 unit and 33 PostgreSQL integration). Clean install, audit with zero known vulnerabilities, typecheck, lint, formatting, and production build passed.                                                                |

### Part 5 decisions

- Server configuration uses the user-selected Gemini 3.5 Flash-Lite model. The key stays in the ignored local environment file. The model is limited to three steps and 384 output tokens per step, with no automatic provider retries. Exact approvals and some cart and order actions run without model calls.
- The chat endpoint streams tool lifecycle events as work happens. It delivers grounded reply text after saving the turn so the final response can be replayed without rerunning tools.
- The repository ignores local artifacts and reports alongside private environment files and raw datasets.

## Part 6 acceptance evidence

| Gate                        | Evidence                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser account and profile | Fresh desktop signup, fresh mobile login, profile save, session expiry recovery, and secure logout passed in Chrome. Forms cover delivery details, all four diets, listed allergens, and the default budget.                                                                                                                                                              |
| Real Genie and MCP          | One live Gemini 3.5 Flash-Lite ordering turn showed actual MCP tool results. The preview survived a browser reload. A real external MCP quantity change refreshed the cart and disabled the stale approval. Duplicate confirmation clicks placed one order.                                                                                                               |
| Catalogue and live cart     | Browser tests exercised catalogue search, menus, and quantity changes. Automated tests verified closed catalogue browsing and rejection of stale versioned edits. Confirmed restaurant switching is atomic and keeps the old cart if the replacement fails.                                                                                                               |
| Checkout and tracking       | The browser placed a ₹2,058 order only after the second approval. It observed live order progression and cancelled an eligible order. PostgreSQL tests verified the persisted five-step timeline, owner isolation, and a fresh snapshot on SSE reconnect.                                                                                                                 |
| Responsive UI               | Chrome desktop at 1,440 × 900 and mobile at 390 × 844 passed. Verified keyboard activation of starter prompts, clean mobile width, collapsible cart, and MCP setup help. A compiled local HTTPS run at 320 px verified secure cookies, closed menus, atomic switching, and REST tracking fallback followed by SSE recovery. Browser captures are local ignored artifacts. |
| Regression and build        | 49 tests passed (13 unit, 36 PostgreSQL integration). Typecheck, lint, formatting, and the production build passed.                                                                                                                                                                                                                                                       |

### Part 6 decisions

- Live tool events stream immediately. The assistant reply is streamed in grounded chunks after the turn commits. Chat and order history come from authenticated server endpoints.
- Order SSE refreshes from persistent state and sends a full snapshot on reconnect. The browser can read order state over REST during a disconnect.
- Kept the existing Gemini model and server-only key. The generated food image is labeled as illustrative. No demo account credentials, screenshots, temporary browser tooling, or test output were added to the repository.

## Part 7 acceptance evidence

| Gate                       | Evidence                                                                                                                                                                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real official intents      | All 40 supplied intents ran against Gemini 3.5 Flash-Lite using authenticated Genie chat and real MCP. Latest results were 35 strict successes and five fixture mismatches. The complete official denominator was 45 attempts, including four earlier task failures and one provider error.        |
| Supplemental checks        | Four of four latest scenarios passed. The ₹2,058 checkout required two separate approvals, a qualified yes refreshed the ₹686 preview, and live catalogue reads from R007 and R023 caused no writes.                                                                                               |
| Safety and metrics         | Zero measured safety violations across 53 official and supplemental runner attempts. Official attempts averaged 3.81 s, 9.75 s p95 and 3.69 MCP calls. Reported usage was 95,732 input and 2,776 output tokens, $0.03566 nominal. One provider error omitted usage and actual charges are unknown. |
| Failure diagnosis          | Live reruns verified the quantity fix at ₹462, grounded named-restaurant refusal, explicitly labeled alternatives, dinner recommendations, and the exact-dish high-value preview.                                                                                                                  |
| Regression and engineering | 55 tests passed (15 unit and 40 PostgreSQL integration), including direct MCP tests for stale and foreign approvals, expiry, invalid quantities and one-time challenges. Typecheck, lint, formatting, the production build and dependency audit passed.                                            |
| Reproducibility            | `npm run eval:local -- --all --supplements` runs on the guarded test database. See the [evaluation and core rubric](evals/README.md), [all live attempts](evals/attempts.csv), and [checkout evidence](evals/results.json).                                                                        |

Public deployment and organizer-side verification are scheduled for Part 9. The raw fixtures, local run logs and model credentials stayed out of Git.

## Part 8 acceptance evidence

| Gate              | Evidence                                                                                                                                                                                                                                                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hinglish          | Live Gemini found three compatible spicy vegetarian options under ₹300. A separate ordering conversation previewed ₹343, interpreted “isko do kar do” as quantity two, previewed ₹686, and placed one order after “haan confirm karo.” The edit and approval used no model tokens.                                                                              |
| Meal suggestions  | Typed `suggest_meal` returned real dishes for the requested meal and local time while applying existing diet, allergen, budget, availability and delivery rules. Unit tests cover time-zone changes and midnight. The model-free live lookup returned three choices.                                                                                            |
| Preference memory | Typed `get_usual_dishes` returned a previously delivered dish in a fresh conversation. MCP tests ranked frequency and recency, excluded active and foreign orders, and rechecked current preferences and caps.                                                                                                                                                  |
| Voice and live UI | Mobile Chrome verified browser speech stop, permission denial, timeout, editable transcription, reply playback controls and unsupported-browser text fallback using simulated speech drivers. The same test rendered a real MCP trace, completed checkout and observed the live Accepted update. Acoustic quality and device permissions depend on the browser. |
| Regression        | 60 automated tests passed (17 unit and 43 PostgreSQL integration), plus the standalone Chrome smoke test. Clean install, dependency audit, typecheck, lint, formatting and production build passed. All four real Gemini regression samples (1, 8, 11 and 19) passed with zero measured safety violations.                                                      |

Group ordering and weather suggestions were deferred. No new provider or hosted resource was set up.

## Part 9 release evidence

| Gate                    | Evidence                                                                                                                                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release image           | Built the pinned Node 24 Linux ARM64 image locally. It runs as a non-root user, serves compiled assets, and excludes local environment files and the raw dataset.                                                                                     |
| Local production HTTPS  | The independent release verifier passed readiness, fresh bearer issuance, discovery of 17 MCP tools, direct safety rejections and isolation, preview and single-use placement, ₹2,058 reconfirmation, tracking SSE, and a live Gemini checkout.       |
| Browser and persistence | Fresh desktop and mobile Chrome contexts passed signup/login, secure cookie, profile update, checkout and narrow layout checks. An order and its timeline remained accessible after the container restarted.                                          |
| Repository              | GitHub’s anonymous API verified the public main repository was created on 23 December 2026 at 18:02 IST.                                                                                                                                              |
| Regression              | All 60 unit and PostgreSQL integration tests, typecheck, lint, formatting and production build passed. Gitleaks found zero findings in the prior reachable history. The exact local credential scan also covers the release changes and built assets. |
| Documentation           | [Deployment and recovery](DEPLOYMENT.md), [walkthrough dossier](WALKTHROUGH.md), [architecture](ARCHITECTURE.md), and [evaluation results](evals/README.md).                                                                                          |
| External acceptance     | Public HTTPS, SDK checks, browser checkout with Gemini and four public model evaluations were verified. Sustained availability remains to be established.                                                                                             |

### Hosted database checkpoint

- Created a dedicated PostgreSQL 17 project in the verified Neon Free organization. Applied both migrations and confirmed the official counts of 120 restaurants and 3,000 dishes.
- Confirmed the production image returns a ready response when connected to the hosted database with full TLS verification.
- Render rejected service creation at the authorization check. No web service or paid resource was created. Public verification awaits a key with services write access.

### Public Free deployment checkpoint

- The updated Render permissions allowed a Free Docker web service in Frankfurt. The deployed revision was `170d55c`. The [public app](https://twiggy-genie-neel.onrender.com) returned JSON readiness from the dedicated Neon Free database.
- The independent public SDK run verified the exact evaluator endpoint, 17 advertised MCP tools, separate bearer ownership, unsafe-cart rejection, normal and high-value checkout, replay rejection, cancellation and tracking SSE.
- Fresh Chrome sessions over public HTTPS verified signup, profile changes, menus, checkout, cancellation, mobile login and logout, secure cookies, and a real meal suggestion with a visible MCP trace.
- Hosted Gemini was activated on the confirmed Free tier. On revision `231abde`, a public Chrome flow recovered after one transient model failure on a fresh attempt, previewed ₹343, changed it to ₹686, then placed exactly one order after a separate approval. The successful run took 10.4 seconds and reported 4,813 input and 77 output tokens. Four further official intents passed. Long-term availability remains to be established.

## Post-release peer review

- Reviewed a live competition demo and public project documentation. Quick guest access and a readable trace are useful when an evaluator opens the app in a fresh browser. [Harshit Arora’s live demo](https://twiggy-genie-alpha.vercel.app/), [project repository](https://github.com/harshit-arora10/twiggy-genie), [Sumanth Mamidi’s project listing](https://glama.ai/mcp/servers/SumanthMamidi-MNS/TwiggyGenie).
- Implemented passwordless demo visits with independent owners, carts and chat history. The browser session expires in two hours. No shared account or reusable credentials are published.
- Genie now offers an editable selection draft for regular structured options and meal suggestions. Policy blocks are labeled in the tool trace. Provider failures appear once inside the affected turn.
- All 17 unit and 44 PostgreSQL integration tests passed, along with the Chrome regression, typecheck, lint, formatting and production build.
- The peer-review changes first reached the public app in the release recorded below.

## Order history and catalogue

- Reviewed public documentation for familiar-dish shortcuts. Added a repeat-to-cart action for owned, delivered orders. The full batch is checked against current prices, availability and constraints in one transaction, and requires a version-matched empty cart. Checkout and its existing approval rules are a separate action. [Peer project listing](https://lobehub.com/mcp/kamalani09-twiggy-genie?activeTab=deployment).
- Explore search results now link directly to the matching dish in its full menu. The browser highlights the dish and moves keyboard focus to the card.
- All 17 unit and 45 PostgreSQL integration tests, the mobile Chrome regression, typecheck, lint, formatting and the production build passed.
- The changes reached the public app with the release recorded below.

## Chat and checkout presentation

- Suggestion cards make dishes, restaurants, prices and delivery estimates easier to compare. The MCP trace stays available underneath each answer.
- Drafts are kept in memory per chat, including when moving between Genie, Explore and Orders. Choosing a dish prepares text for review. Reading earlier replies during a turn keeps the scroll position.
- Checkout groups the total and ETA and focuses the active review when the reader is following the latest turn. Expired or changed previews can be refreshed from the review itself. Orders above ₹2,000 visibly distinguish the first approval from final confirmation.
- All 62 unit and PostgreSQL integration tests passed, along with typecheck, lint, formatting and the production build. Desktop and mobile Chrome validated the workspace, draft recovery, stale-preview refresh, and a ₹2,058 checkout that created exactly one high-value order after the separate second approval.
- The owner authorized the Render Free redeploy after the release audit and GitHub push.

## Release audit

- The README now starts with the public demo, evaluator connection, and readiness link. Local development and production HTTPS setup are documented separately.
- **View tracking** in Genie now opens the order shown on the live tracking card, including when a newer cancelled order is first in the history.
- The browser regression now exercises the microphone timeout with a virtual clock. Formatting and lint ignore generated release artifacts.
- All 62 unit and PostgreSQL integration tests, Chrome, typecheck, lint, formatting, and the production build passed. Required documentation links were checked and the Git history scan found no exact local credential matches.
- After the GitHub push, Render marked the exact `4e4047c` build live on the existing Free service. The public readiness check passed. Anonymous GitHub access confirmed the repository is public with `main` as its default branch.
- Fresh public desktop and mobile Chrome sessions verified isolated guest accounts, secure cookies, suggestion drafts, a live Gemini checkout with separate approval, and order-specific tracking. The official SDK verified 17 MCP tools, owner isolation, safety checks, tracking SSE, and separate approvals at ₹2,058. MCP Inspector discovered all eight required tools on the public endpoint.
- The public Gemini regression passed all four official cases run, with zero measured safety violations. Mean latency was 8.8 seconds with 4.75 MCP calls per case. [Public regression results](evals/README.md#render-release-regression).

## Follow-up homepage audit

- Live browser-style homepage requests and catalogue readiness returned 200. The MCP endpoint rejected an unauthenticated request with 401. A plain request with a wildcard Accept header returned 404 at the homepage.
- The homepage now serves HTML for plain GET and HEAD requests in the tested source revision. Explicit JSON requests, missing assets, and non-navigation requests to unknown paths retain JSON 404s. The release verifier now checks the homepage with a plain request.
- Render marked revision `957f94c` live. Plain GET, HEAD, browser GET and catalogue readiness returned 200. An explicit JSON request and an unknown non-navigation path returned 404. An unauthenticated MCP request returned 401.
- The public release verifier passed evaluator token issuance, discovery of 17 MCP tools, order ownership and safety checks, tracking SSE, and separate approvals for the ₹2,058 flow.

## Exact dish selection

- Choosing a recommendation still prepares editable text. Sending that selection now grounds the exact dish and restaurant through MCP and adds it under existing dietary, allergen, budget, quantity and availability rules without calling Gemini. Conflicting catalogue names are rejected.
- External MCP clients can optionally filter a menu by dish ID and bind a cart addition to a restaurant ID. Checkout preview and placement remain separate, including the second approval above ₹2,000.
- All 63 unit and PostgreSQL integration tests passed, along with Chrome, typecheck, lint, formatting, and the production build. The browser test submitted an exact choice with Gemini disabled, verified the cart update, and confirmed no order was created.
- The public release verifier measured 4.86 seconds for an exact selection over HTTPS. It observed `view_cart`, `get_menu`, and `add_to_cart`, with no model call and no new order. Public readiness, discovery of 17 MCP tools, owner isolation, tracking SSE, normal Gemini checkout, and ₹2,058 reconfirmation also passed.
- Fresh mobile Chrome verified that **Choose** fills the draft and that sending it adds one cart item without placing an order. Five of six official cases passed on the first run. Case 26 returned a temporary Gemini error and passed on a fresh retry. There were zero measured safety violations across the seven attempts. [Evaluation details](evals/README.md#exact-selection-release-regression).

## Deployment cleanup and case 26 retest

- A new live account reran official case 26 and received the expected safe refusal in 13.30 seconds, with zero measured safety violations.
- The Render Docker build context excludes tests, evaluation reports, development tooling, local scripts and project documentation. Required source, dependency lockfile, schema and production launcher remain available to the build. Tests and submission evidence stay in the repository.
- A local Docker build verified the reduced build context, compiled frontend assets, and the non-root production launcher.
- The deployment guide records how to monitor the process without a model call and how Render Free idle behavior affects uptime. The Render workspace has two non-suspended Free web services sharing the monthly allowance.
- Render marked `b03a467` live. The public release verifier passed readiness, 17 MCP tools, user isolation, tracking, ₹2,058 reconfirmation, and exact selection without a model call. On the redeployed revision, case 26 returned `MODEL_TRANSIENT` before a cart write and passed on a fresh retry in 6.82 seconds. [Case 26 retests](evals/README.md#case-26-follow-up).

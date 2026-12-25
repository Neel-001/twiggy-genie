# Deployment and recovery

## Target

The [public app](https://twiggy-genie-neel.onrender.com) runs on a Render Free Docker web service and a separate Neon Free PostgreSQL project in Frankfurt. Gemini 3.5 Flash-Lite is configured through the verified Free-tier Google project. The service exposes one HTTPS origin for the SPA, REST, Genie SSE and MCP Streamable HTTP. PostgreSQL stores the catalogue, users, carts, conversations, approvals, orders and simulator events. The container only holds application code and static assets.

Render Free can take about a minute to wake after 15 idle minutes and has a shared monthly allowance. Neon Free can suspend compute after five idle minutes and has storage, compute and transfer quotas. Render’s free PostgreSQL instance expires after 30 days. The separate Neon project avoids that limitation. Free tiers can suspend or exhaust quotas, so sustained evaluator availability through 31 January 2027 needs live verification. Stay on Free and check remaining allowances and Gemini project usage in their dashboards. [Render Free](https://render.com/docs/free), [Neon plans](https://neon.com/docs/introduction/plans), [Gemini rate limits](https://aistudio.google.com/docs/rate-limits).

## Configure

Render API provisioning requires `services.read_write` in the target workspace. A read-only API key can inspect services and cannot create or configure them. [Render API key scopes](https://render.com/docs/api-keys).

1. Create or select a dedicated Neon Free project. Choose a region near the web service. Use its TLS connection string from the Neon console. Use a direct connection for migrations and a TLS connection for runtime.
2. Import the official ZIP locally using `npm run data:import`. Give the migration and seed commands the dedicated production `DATABASE_URL` through a secure shell environment. Run `npm run db:migrate` and `npm run db:seed`. The seed upserts only catalogue tables inside a transaction. No dataset files or credentials travel through Git or the image.
3. Configure Render to build the root `Dockerfile` from the public GitHub repo. Select the **Free** web service instance. Use `/health` for the platform probe. The image runs Node as the non-root `node` user. Render terminates HTTPS and starts the container's configured command. [Render Docker runtime](https://render.com/docs/docker), [Render health checks](https://render.com/docs/health-checks).
4. Store runtime secrets in Render environment settings. Use the service’s exact HTTPS origin for `APP_ORIGINS`. Deploy the validated Git revision.
5. Run the external verification below against the service URL, including an idle restart check. Confirm cloud console health, remaining quota, and streaming behavior.

| Setting                          | Hosted value                                                                |
| -------------------------------- | --------------------------------------------------------------------------- |
| `DATABASE_URL`                   | Secret TLS PostgreSQL connection string for the dedicated Neon project      |
| `GOOGLE_GENERATIVE_AI_API_KEY`   | Secret server-side Google AI Studio key on the authorized Gemini tier       |
| `GENIE_MODEL`                    | `gemini-3.5-flash-lite`                                                     |
| `APP_ORIGINS`                    | Exact public HTTPS origin, without a trailing slash                         |
| `HOST`                           | `0.0.0.0`, already set by the image                                         |
| `PORT`                           | Render's assigned port, with image default 10000                            |
| `TRUSTED_PROXIES`                | Leave unset unless the platform’s trusted proxy ranges are explicitly known |
| `RENDER_API_KEY`, `NEON_API_KEY` | Provisioning only. Do not put these in the deployed app environment         |

The process probe `/health` avoids spending database compute while the app is idle. `/api/ready` separately verifies the seeded catalogue and returns a safe status. Check readiness before publishing a link. If the edge is still waking, allow it to finish before running the live suite.

### Monitoring and cold starts

Use a public HTTP GET to `/health` for routine process monitoring. It uses no Gemini calls and does not query PostgreSQL. Treat `/api/ready` as a separate catalogue check before a demonstration. For a monitor that allows cold starts, give the initial check up to 90 seconds and retry a failed check once before alerting.

Thirty-minute checks can detect availability problems. Render Free can sleep between them because its idle threshold is 15 minutes. More frequent traffic can keep the instance active, which consumes the shared allowance. A service kept active throughout a 31-day month uses 744 of the workspace’s 750 Free instance hours. Allow for other Free services in the same workspace before considering an around-the-clock schedule. Render’s paid compute plans remove idle spin-down. [Render cold-start and instance-hour guidance](https://render.com/articles/do-render-apps-sleep-or-have-cold-starts).

## Verify and recover

```sh
npm run verify:release -- --url https://your-service.onrender.com --live-model
npm run eval -- --base-url https://your-service.onrender.com --ids 1,8,11,19
```

The release verifier uses two isolated evaluator profiles, the official MCP SDK, direct safety and ownership checks, normal and high-value placement, and a real tracking SSE transition. The optional model check verifies an approved live checkout. The verifier leaves synthetic orders in the target database. Use a dedicated competition deployment and allow for model quota.

### Verified releases

| Application revision                                                 | Public verification                                                                                                                                                                                               |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`b03a467`](https://github.com/Neel-001/twiggy-genie/commit/b03a467) | Current Render release. The reduced Docker context built locally and on Render. Public checks passed catalogue readiness, 17 MCP tools, owner isolation, tracking, high-value checkout, and exact dish selection. |
| [`f769ca2`](https://github.com/Neel-001/twiggy-genie/commit/f769ca2) | Fresh mobile Chrome verified choosing and sending a dish suggestion. The release verifier checked model-free exact selection and a separate live Gemini checkout.                                                 |
| [`957f94c`](https://github.com/Neel-001/twiggy-genie/commit/957f94c) | Plain GET, HEAD, and browser GET returned 200 at the homepage. Unauthenticated MCP returned 401.                                                                                                                  |
| [`4e4047c`](https://github.com/Neel-001/twiggy-genie/commit/4e4047c) | Desktop and mobile Chrome verified isolated demo sessions, secure cookies, Gemini checkout, and order tracking. MCP Inspector discovered all eight required tools.                                                |

The release suite last recorded 63 automated tests and a Chrome regression. See [hosted evaluation results](evals/README.md#exact-selection-release-regression) and [case 26 follow-up](evals/README.md#case-26-follow-up) for measured agent behavior.

### Rollback

Keep a secure backup before applying migrations to an established database. Use Neon’s restore window or an encrypted local `pg_dump`, depending on the plan. Backups can contain account and address data. Keep them out of Git. For recovery, redeploy the last compatible image or commit, restore the database into a separate branch or instance if needed, then update `DATABASE_URL` and re-run readiness and release verification. Avoid resetting the production database. The simulator advances on the next owned read from persisted timestamps.

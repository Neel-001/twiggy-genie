# Twiggy Genie walkthrough dossier

## Two-minute overview

Twiggy Genie accepts natural-language food requests in its web app and exposes the same catalogue, cart and order services over authenticated MCP. A query goes through per-user constraints and the official catalogue. The user reviews an exact simulated order, then approves it separately. PostgreSQL stores the cart version, confirmation, final order and lifecycle. The React app shows the MCP trace and live tracking.

### Live demo

1. Open the [live app](https://twiggy-genie-neel.onrender.com/) in a fresh browser and choose **Try demo**. The guest profile is vegetarian in Bengaluru, excludes peanuts, and has an ₹800 budget.
2. Send `Add D0001 from R001`. Inspect the three MCP calls. One Mysore Masala Dosa is added at ₹343.
3. Request a checkout preview, then send `make it two`. The quantity change invalidates the earlier approval, and Genie shows a fresh ₹686 review. Confirm separately and open live tracking.
4. For high-value checkout, create a separate synthetic account with a ₹3,000 budget and add six portions of D0001. Review ₹2,058, continue to the second approval, then confirm.
5. For external MCP, mint a token for a peanut-excluding Bengaluru evaluator profile and try adding D0010. Then inspect the R007 menu to see the structured catalogue response. [Evaluator setup](README.md#competition-interface).

## Code and architecture questions

| Question                                                              | Short answer                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. How does an external client connect?                               | Call the exact evaluator route, then send the returned bearer on each Streamable HTTP request to `/mcp`. [MCP setup](README.md#connect-an-mcp-client)                                                                                                                                                              |
| 2. What distinguishes REST and MCP here?                              | They use different wire contracts with shared commerce functions and the same owner identity. [REST routes](apps/api/src/commerce/routes.ts), [MCP tools](apps/api/src/mcp/tools.ts)                                                                                                                               |
| 3. How are browser accounts isolated?                                 | The HTTP-only cookie is verified against its active server-side digest, then all lookups derive the owner from that credential. [Sessions](apps/api/src/auth/sessions.ts)                                                                                                                                          |
| 4. Why does each evaluator get a new user?                            | Repeatable tests need an isolated profile and empty cart even when two profiles are identical. [Evaluator route](apps/api/src/auth/routes.ts)                                                                                                                                                                      |
| 5. How is ETA computed?                                               | Travel uses Haversine distance at 25 km/h, plus preparation. The cart uses the longest item preparation time. [Rules](apps/api/src/commerce/rules.ts)                                                                                                                                                              |
| 6. What keeps an allergen or diet violation out?                      | Authoritative dish metadata and both standing and per-request constraints are checked on writes and on final placement. [Rules](apps/api/src/commerce/rules.ts)                                                                                                                                                    |
| 7. Where does the confirmation ID live?                               | The persisted preview ties it to the authenticated owner, cart and profile versions, expiry and exact checkout snapshot. [Preview and placement](apps/api/src/commerce/orders.ts)                                                                                                                                  |
| 8. What if the cart changes mid-checkout?                             | Version mismatch and invalidation force a fresh preview. Placement rechecks current catalogue, profile, amount and snapshot in its transaction. [Cart](apps/api/src/commerce/cart.ts), [orders](apps/api/src/commerce/orders.ts)                                                                                   |
| 9. How is replay handled?                                             | Checkout consumes the preview once within the order transaction. Chat can replay a completed request ID from persisted events. [Order transaction](apps/api/src/commerce/orders.ts), [turn store](apps/api/src/genie/store.ts)                                                                                     |
| 10. Can the model place an order?                                     | The model’s tool allowlist excludes placement. Genie evaluates a new user action and invokes the checkout state machine itself. [Model tools](apps/api/src/genie/model-turn.ts), [orchestration](apps/api/src/genie/run.ts)                                                                                        |
| 11. Can an external MCP client tell that approval came from a person? | MCP validates the preview and challenge protocol. The external client controls the user interface and must collect real consent. [MCP tool definitions](apps/api/src/mcp/tools.ts)                                                                                                                                 |
| 12. What changes above ₹2,000?                                        | The first approval produces a short-lived challenge bound to the preview. Genie waits for another action before using it. [Order transaction](apps/api/src/commerce/orders.ts)                                                                                                                                     |
| 13. How does Genie choose between asking and acting?                  | Request classification and cart context handle obvious reads, unambiguous edits and short approvals. The model searches in an allowlisted mode, and ambiguous cases prompt for clarification. [Intent](apps/api/src/genie/intent.ts), [turn handling](apps/api/src/genie/run.ts)                                   |
| 14. How is catalogue injection handled?                               | Catalogue projections exclude raw descriptions. Tool response labels and arguments are constrained and server-side enforcement still runs. [Catalogue projection](apps/api/src/commerce/catalogue-data.ts), [MCP tests](tests/integration/mcp.test.ts)                                                             |
| 15. What failed in the real evaluation?                               | “Chicken biryani for two” initially suggested dishes without previewing checkout. Quantity now scopes both search and add. A live rerun previewed two portions at ₹462 and placed one order after approval. [Evaluation evidence](evals/README.md#failure-analysis-and-reruns)                                     |
| 16. What survives a service restart?                                  | Cart, confirmation, order and lifecycle event records live in PostgreSQL. Tracking reconciles due simulator steps on the next owned read. [Simulator](apps/api/src/commerce/orders.ts)                                                                                                                             |
| 17. Why can the free service be slow?                                 | The web instance and managed database can sleep. An SSE reconnect recovers the latest snapshot, but a first request can still time out during cold start. [Deployment](DEPLOYMENT.md)                                                                                                                              |
| 18. What do the results establish?                                    | Forty real fixtures were tried. Latest strict success was 35/40, with five absent-fixture mismatches. There were zero measured safety violations across the 53 official and supplemental attempts. External hidden tests and actual restaurant conditions are outside that evidence. [Results](evals/results.json) |

## Submission description

```text
Twiggy Genie finds meals and manages simulated orders from a web chat or any compatible MCP client.
Genie uses Gemini for open-ended requests, while the shared commerce layer enforces diet, allergen and budget rules and requires separate checkout approval.
My next improvement would be to monitor cold starts and measure availability throughout the public evaluation window.
```

## Submission checklist

- [x] Public repository and genuine incremental commits
- [x] README, environment example, architecture, evaluation results, and AI usage log
- [x] Exact evaluator token and MCP paths, and eight required tools
- [x] Local HTTPS production smoke with real MCP and Gemini
- [x] Validate public HTTPS in fresh desktop and mobile browser sessions
- [x] Validate public token issuance, external MCP, tracking SSE and isolation
- [x] Enable hosted Gemini on its Free tier and verify public model behavior
- [ ] Verify sustained availability through January 31, 2027
- [ ] Entrant verifies the links and submits the form

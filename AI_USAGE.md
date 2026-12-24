# AI usage log

| Date (IST)  | Tool         | Assistance and verification                                                                                                                                                                                                                        |
| ----------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 23 Dec 2026 | OpenAI Codex | Read the supplied plan and challenge screenshots, inspected the catalogue, wrote the Part 1 scaffold and documentation, and ran the fixture, HTTP, and build checks. Used official framework docs and npm metadata to check version compatibility. |

This log records Codex work and automated checks. Entrant review has not been recorded. No model-provider calls or competition intent runs were performed in Part 1.

## Part 2 · 23 December 2026 IST

OpenAI Codex implemented and tested the PostgreSQL migration, fixture seed, authentication, profiles, evaluator token issuance, and documentation. Codex used Prisma and Node documentation and exercised the HTTP and persistence flows on a dedicated local PostgreSQL database. No model-provider calls or competition intent evaluations occurred in this part.

## Part 3 · 23 December 2026 IST

OpenAI Codex implemented the commerce REST API, shared catalogue and cart guardrails, transactional checkout, and timestamp-driven order simulator. Codex verified the implementation using the official fixtures against the dedicated local PostgreSQL database. No LLM calls or competition intent evaluations occurred in this part.

## Part 4 · 23 December 2026 IST

OpenAI Codex implemented the authenticated stateless MCP adapter and typed tool registry on the official TypeScript SDK. Codex verified the local endpoint with the SDK client, HTTP protocol checks, and MCP Inspector against the dedicated PostgreSQL test database. No LLM calls or competition intent evaluations occurred in this part.

## Part 5 · 23 December 2026 IST

OpenAI Codex implemented and tested Genie chat, authenticated MCP orchestration, conversation persistence, and the explicit approval flow. Gemini 3.5 Flash-Lite handled two live model-assisted smoke turns using the official catalogue and MCP endpoint. Automated regressions used a deterministic model double with real HTTP, MCP, and PostgreSQL. The competition intent suite is scheduled for Part 7.

## Part 6 · 23 December 2026 IST

OpenAI Codex implemented the responsive Genie workspace, account and profile flows, catalogue, cart, checkout UI, and authenticated order tracking. Codex verified the flows in real desktop and fresh mobile Chrome contexts. Gemini 3.5 Flash-Lite handled the live ordering turn through MCP. OpenAI image generation produced the labeled illustrative dosa photograph used in the web interface. No competition intent evaluations were performed in this part.

## Part 7 · 23 December 2026 IST

OpenAI Codex built and tested the evaluation runner and independent catalogue checks, diagnosed failures against the live service, and added targeted agent and MCP regressions. The evaluation used the existing Gemini 3.5 Flash-Lite configuration for 40 official intents and four supplemental scenarios. Repeat attempts and provider errors are recorded. Deterministic tests use model doubles in a separate suite and are excluded from the live metrics.

## Part 8 · 24 December 2026 IST

OpenAI Codex implemented and tested Hinglish cart handling, time-zone-aware catalogue suggestions, delivered-order preference memory, and browser voice controls. Four official regression intents and the live Hinglish ordering flow used the existing Gemini 3.5 Flash-Lite model. Local Chrome tests simulated browser speech drivers and verified that real chat, MCP traces, checkout and live order updates still worked. Voice uses browser facilities and adds no model provider key.

## Part 9 · 24 December 2026 IST

OpenAI Codex prepared the production image, release verifier, deployment guide and walkthrough dossier. Local HTTPS verification used Chrome, the official MCP client, the real Gemini 3.5 Flash-Lite provider and the dedicated PostgreSQL test database. No entrant review is recorded. Hosted verification used the same model on the confirmed Free tier with the public Chrome and external SDK checks.

## Post-release peer review

OpenAI Codex compared public competition examples, audited the app’s sign-in and chat behavior, and implemented guest onboarding and chat feedback fixes. Browser regression tests use real Twiggy routes with a model-options stream fixture for the selection interface.

OpenAI Codex also reviewed public ordering workflows and implemented a repeat-to-cart action and focused navigation from search results to menu dishes. Those paths run through the existing commerce API without model calls.

OpenAI Codex refined the mobile and desktop chat layout, added in-memory drafts per chat, and tested recovery from a stale checkout preview and the two-step high-value confirmation in Chrome.

OpenAI Codex added model-free handling for explicit dish selections through authenticated MCP. Tests use real catalogue, cart and checkout services. Open-ended discovery and ordinary language requests still use Gemini.

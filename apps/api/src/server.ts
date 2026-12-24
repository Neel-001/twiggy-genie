import { once } from "node:events";
import type { LanguageModel } from "ai";
import { MCP_PATH } from "@twiggy/contracts";
import { Router } from "express";
import { createApp } from "./app.ts";
import { identityRouter } from "./auth/routes.ts";
import { commerceRouter } from "./commerce/routes.ts";
import { loadRuntimeConfig } from "./config.ts";
import { createDatabase } from "./db.ts";
import { loadGenieModel } from "./genie/model.ts";
import { genieRouter } from "./genie/routes.ts";
import { mcpHttpHandler } from "./mcp/http.ts";

class StartupError extends Error {}

export async function startServer(
  env: NodeJS.ProcessEnv = process.env,
  { genieModel }: { genieModel?: LanguageModel } = {},
) {
  let model: LanguageModel | undefined;
  let config: ReturnType<typeof loadRuntimeConfig>;
  try {
    config = loadRuntimeConfig(env);
    model = genieModel ?? loadGenieModel(env);
  } catch (error) {
    // Runtime config errors name the invalid setting without exposing its value.
    throw new StartupError(
      error instanceof Error ? error.message : "Invalid server configuration",
      { cause: error },
    );
  }

  const db = createDatabase(config.databaseUrl);
  try {
    const mcpUrl = () => {
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Twiggy listener is unavailable");
      const ip =
        address.address === "0.0.0.0"
          ? "127.0.0.1"
          : address.address === "::"
            ? "::1"
            : address.address;
      const host = ip.includes(":") ? `[${ip}]` : ip;
      return new URL(`http://${host}:${address.port}${MCP_PATH}`);
    };
    const listener = createApp(config.app, {
      apiRoutes: Router()
        .get("/ready", async (_request, response) => {
          response.setHeader("Cache-Control", "no-store");
          try {
            const catalogue = await db.$transaction([
              db.restaurant.count(),
              db.dish.count(),
            ]);
            const ready = catalogue[0] === 120 && catalogue[1] === 3000;
            response.status(ready ? 200 : 503).json({
              status: ready ? "ready" : "not_ready",
            });
          } catch {
            response.status(503).json({ status: "not_ready" });
          }
        })
        .use(
          identityRouter(db, config),
          commerceRouter(db, config),
          genieRouter(db, { ...config, model, mcpUrl }),
        ),
      trustedProxies: config.trustedProxies,
      mcpHandler: mcpHttpHandler(db, config.origins),
    });
    await db.$queryRaw`SELECT 1`;
    const server = listener.listen(config.app.port, config.app.host);
    await once(server, "listening");
    server.once("close", () => {
      db.$disconnect().catch(() => {
        console.error(JSON.stringify({ event: "database_disconnect_failed" }));
        process.exitCode = 1;
      });
    });
    const address = server.address();
    console.log(
      JSON.stringify({
        event: "server_listening",
        mode: config.app.mode,
        port: typeof address === "object" ? address?.port : config.app.port,
      }),
    );
    return server;
  } catch (error) {
    await db.$disconnect().catch(() => {});
    const code = (error as { code?: string }).code;
    throw new StartupError(
      code === "EADDRINUSE"
        ? "The HTTP port is already in use"
        : "Server startup failed. Check the local database and listener settings.",
      { cause: error },
    );
  }
}

export function reportStartupFailure(error: unknown) {
  const message =
    error instanceof StartupError ? error.message : "Server startup failed";
  console.error(JSON.stringify({ event: "startup_failed", message }));
  process.exitCode = 1;
}

export async function runServer(env = process.env) {
  try {
    const server = await startServer(env);
    process.once("SIGINT", () => server.close());
    process.once("SIGTERM", () => server.close());
  } catch (error) {
    reportStartupFailure(error);
  }
}

if (import.meta.main) await runServer();

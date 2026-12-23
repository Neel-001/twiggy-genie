import { once } from "node:events";
import { Router } from "express";
import { createApp } from "./app.ts";
import { identityRouter } from "./auth/routes.ts";
import { commerceRouter } from "./commerce/routes.ts";
import { loadRuntimeConfig } from "./config.ts";
import { createDatabase } from "./db.ts";
import { mcpHttpHandler } from "./mcp/http.ts";

class StartupError extends Error {}

export async function startServer(env: NodeJS.ProcessEnv = process.env) {
  let config: ReturnType<typeof loadRuntimeConfig>;
  try {
    config = loadRuntimeConfig(env);
  } catch (error) {
    // Runtime config errors name the invalid setting without exposing its value.
    throw new StartupError(
      error instanceof Error ? error.message : "Invalid server configuration",
      { cause: error },
    );
  }

  const db = createDatabase(config.databaseUrl);
  try {
    const listener = createApp(config.app, {
      apiRoutes: Router().use(
        identityRouter(db, config),
        commerceRouter(db, config),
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

import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";

export function startServer(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  const server = createApp(config).listen(config.port, config.host);
  server.once("listening", () => {
    const address = server.address();
    console.log(
      JSON.stringify({
        event: "server_listening",
        mode: config.mode,
        port: typeof address === "object" ? address?.port : config.port,
      }),
    );
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(JSON.stringify({ event: "server_error", code: error.code }));
    process.exitCode = 1;
  });
  return server;
}

if (import.meta.main) startServer();

import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { reportStartupFailure, startServer } from "../apps/api/src/server.ts";

async function runDevelopment() {
  const api = await startServer({ ...process.env, NODE_ENV: "development" });
  let web: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    web = await createServer({
      root: fileURLToPath(new URL("../apps/web/", import.meta.url)),
    });
    await web.listen();
    web.printUrls();
  } catch (error) {
    await web?.close();
    api.close();
    throw error;
  }

  async function stop() {
    api.close();
    await web?.close();
  }

  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}

await runDevelopment().catch(reportStartupFailure);

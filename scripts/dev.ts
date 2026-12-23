import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { startServer } from "../apps/api/src/server.ts";

const api = startServer({ ...process.env, NODE_ENV: "development" });
await once(api, "listening");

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

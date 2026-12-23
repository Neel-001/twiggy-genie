import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createDatabase } from "../apps/api/src/db.ts";
import { startServer } from "../apps/api/src/server.ts";
import { seedDatabase } from "../prisma/seed.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl(process.env);
const db = createDatabase(databaseUrl);
try {
  await seedDatabase(db);
} finally {
  await db.$disconnect();
}
const server = await startServer({
  ...process.env,
  DATABASE_URL: databaseUrl,
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0",
});
try {
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Local evaluator could not bind a port");
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("eval.ts", import.meta.url)),
      ...process.argv.slice(2),
      "--base-url",
      `http://127.0.0.1:${address.port}`,
    ],
    {
      env: { GENIE_MODEL: process.env.GENIE_MODEL },
      stdio: "inherit",
    },
  );
  const [status] = await once(child, "exit");
  process.exitCode = status ?? 1;
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

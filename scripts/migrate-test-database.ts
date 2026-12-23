import { spawnSync } from "node:child_process";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl(process.env);
const migrated = spawnSync("npm", ["run", "db:migrate"], {
  env: { ...process.env, DATABASE_URL: databaseUrl },
  stdio: "inherit",
});
if (migrated.error) throw migrated.error;
process.exitCode = migrated.status ?? 1;

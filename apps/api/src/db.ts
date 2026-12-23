import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.ts";

export function createDatabase(connectionString: string) {
  const adapter = new PrismaPg({
    connectionString,
    connectionTimeoutMillis: 5000,
    max: 10,
  });
  return new PrismaClient({ adapter });
}

export type Database = ReturnType<typeof createDatabase>;

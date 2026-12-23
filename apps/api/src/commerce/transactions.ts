import type { Database } from "../db.ts";
import type { Prisma } from "../generated/prisma/client.ts";

export async function lockOwner(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
}

export async function withOwner<T>(
  db: Database,
  userId: string,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    return action(tx);
  });
}

export async function invalidatePreviews(
  tx: Prisma.TransactionClient,
  userId: string,
  at = new Date(),
) {
  await tx.confirmation.updateMany({
    where: {
      userId,
      invalidatedAt: null,
      consumedAt: null,
      expiresAt: { gt: at },
    },
    data: { invalidatedAt: at },
  });
}

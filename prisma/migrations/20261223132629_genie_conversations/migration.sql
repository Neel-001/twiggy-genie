-- CreateEnum
CREATE TYPE "GenieState" AS ENUM ('BROWSING', 'CART_READY', 'AWAITING_CONFIRMATION', 'AWAITING_HIGH_VALUE_CONFIRMATION', 'AWAITING_CART_CHANGE', 'AWAITING_CANCELLATION', 'ORDERED');

-- CreateEnum
CREATE TYPE "GenieTurnStatus" AS ENUM ('RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "GenieConversation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "state" "GenieState" NOT NULL DEFAULT 'BROWSING',
    "pending" JSONB,
    "constraints" JSONB NOT NULL DEFAULT '{}',
    "lastOrderId" UUID,
    "activeRequestId" UUID,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GenieConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenieTurn" (
    "userId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,
    "userText" TEXT NOT NULL,
    "assistantText" TEXT,
    "events" JSONB NOT NULL DEFAULT '[]',
    "status" "GenieTurnStatus" NOT NULL DEFAULT 'RUNNING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "GenieTurn_pkey" PRIMARY KEY ("userId","requestId")
);

-- CreateIndex
CREATE INDEX "GenieConversation_userId_leaseUntil_idx" ON "GenieConversation"("userId", "leaseUntil");

-- CreateIndex
CREATE INDEX "GenieConversation_userId_updatedAt_idx" ON "GenieConversation"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "GenieConversation_id_userId_key" ON "GenieConversation"("id", "userId");

-- CreateIndex
CREATE INDEX "GenieTurn_conversationId_createdAt_idx" ON "GenieTurn"("conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "GenieConversation" ADD CONSTRAINT "GenieConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenieTurn" ADD CONSTRAINT "GenieTurn_conversationId_userId_fkey" FOREIGN KEY ("conversationId", "userId") REFERENCES "GenieConversation"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;


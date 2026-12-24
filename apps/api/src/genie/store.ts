import { createHash } from "node:crypto";
import type { Constraints } from "@twiggy/contracts/commerce";
import {
  pendingGenieAction,
  type GenieTurnInput,
  type PendingGenieAction,
} from "@twiggy/contracts/genie";
import { withOwner } from "../commerce/transactions.ts";
import type { Database } from "../db.ts";
import { Prisma, type GenieConversation } from "../generated/prisma/client.ts";
import type { GenieState } from "../generated/prisma/enums.ts";
import { HttpError } from "../http-error.ts";

const leaseDuration = 90_000;
export const turnTimeout = 60_000;

export type GenieEvent = Prisma.InputJsonObject & { type: string };
export type Transition = {
  state: GenieState;
  pending: PendingGenieAction | null;
  constraints: Constraints;
  lastOrderId: string | null;
};

function turnFingerprint(input: GenieTurnInput) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        input.message,
        input.decision,
        input.approval_id,
        ...(input.time_zone ? [input.time_zone] : []),
      ]),
    )
    .digest("hex");
}

export function beginTurn(
  db: Database,
  userId: string,
  input: GenieTurnInput,
  userText: string,
) {
  return withOwner(db, userId, async (tx) => {
    const fingerprint = turnFingerprint(input);
    const existing = await tx.genieTurn.findUnique({
      where: { userId_requestId: { userId, requestId: input.request_id } },
      include: {
        conversation: { select: { leaseUntil: true, activeRequestId: true } },
      },
    });
    const now = new Date();
    if (existing) {
      if (
        existing.requestFingerprint !== fingerprint ||
        (input.conversation_id &&
          input.conversation_id !== existing.conversationId)
      ) {
        throw new HttpError(
          409,
          "REQUEST_ID_REUSED",
          "Use a new request ID for a different turn",
        );
      }
      if (
        existing.status !== "RUNNING" &&
        Array.isArray(existing.events) &&
        existing.events.length
      ) {
        return { replay: existing.events as GenieEvent[] };
      }
      if (
        existing.status === "RUNNING" &&
        existing.conversation.activeRequestId === input.request_id &&
        existing.conversation.leaseUntil &&
        existing.conversation.leaseUntil > now
      ) {
        throw new HttpError(
          409,
          "TURN_IN_PROGRESS",
          "This Genie turn is still running",
        );
      }
      throw new HttpError(
        409,
        "TURN_INTERRUPTED",
        "The previous turn was interrupted. Check the cart before continuing",
      );
    }

    const conversation = input.conversation_id
      ? await tx.genieConversation.findUnique({
          where: { id: input.conversation_id, userId },
        })
      : await tx.genieConversation.create({ data: { userId } });
    if (!conversation)
      throw new HttpError(404, "NOT_FOUND", "Conversation not found");
    const busy = await tx.genieConversation.findFirst({
      where: { userId, leaseUntil: { gt: now } },
      select: { id: true },
    });
    if (busy)
      throw new HttpError(
        409,
        "TURN_IN_PROGRESS",
        "Wait for your current Genie turn to finish",
      );

    await tx.genieTurn.updateMany({
      where: { userId, status: "RUNNING" },
      data: { status: "FAILED", completedAt: now },
    });
    await tx.genieConversation.updateMany({
      where: { userId, activeRequestId: { not: null } },
      data: { activeRequestId: null, leaseUntil: null },
    });
    await tx.genieConversation.update({
      where: { id: conversation.id, userId },
      data: {
        activeRequestId: input.request_id,
        leaseUntil: new Date(now.getTime() + leaseDuration),
      },
    });
    await tx.genieTurn.create({
      data: {
        userId,
        requestId: input.request_id,
        conversationId: conversation.id,
        requestFingerprint: fingerprint,
        userText,
      },
    });
    const history = await tx.genieTurn.findMany({
      where: { userId, conversationId: conversation.id, status: "DONE" },
      orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
      take: 6,
      select: { userText: true, assistantText: true },
    });
    return { conversation, history: history.reverse() };
  });
}

export async function finishTurn(
  db: Database,
  conversation: GenieConversation,
  requestId: string,
  transition: Transition,
  events: GenieEvent[],
  assistantText: string,
  failed: boolean,
) {
  await withOwner(db, conversation.userId, async (tx) => {
    const now = new Date();
    const affected = await tx.genieConversation.updateMany({
      where: {
        id: conversation.id,
        userId: conversation.userId,
        activeRequestId: requestId,
      },
      data: {
        ...transition,
        pending: transition.pending ?? Prisma.DbNull,
        activeRequestId: null,
        leaseUntil: null,
      },
    });
    if (!affected.count)
      throw new HttpError(
        409,
        "TURN_INTERRUPTED",
        "This turn no longer owns the conversation",
      );
    await tx.genieTurn.update({
      where: { userId_requestId: { userId: conversation.userId, requestId } },
      data: {
        status: failed ? "FAILED" : "DONE",
        events,
        assistantText,
        completedAt: now,
      },
    });
  });
}

export async function readConversation(
  db: Database,
  userId: string,
  conversationId: string,
) {
  const conversation = await db.genieConversation.findUnique({
    where: { id: conversationId, userId },
    select: {
      id: true,
      state: true,
      pending: true,
      turns: {
        orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
        take: 20,
        select: {
          requestId: true,
          status: true,
          userText: true,
          events: true,
          createdAt: true,
        },
      },
    },
  });
  if (!conversation)
    throw new HttpError(404, "NOT_FOUND", "Conversation not found");
  const parsed = pendingGenieAction.safeParse(conversation.pending);
  return {
    conversation_id: conversation.id,
    state: conversation.state,
    approval: parsed.success ? publicApproval(parsed.data) : null,
    turns: conversation.turns
      .reverse()
      .map(({ requestId, status, userText, events, createdAt }) => ({
        request_id: requestId,
        status,
        user_text: userText,
        events,
        created_at: createdAt.toISOString(),
      })),
  };
}

export function publicApproval(pending: PendingGenieAction) {
  return {
    approval_id: pending.approvalId,
    action: pending.kind,
    expires_at: pending.expiresAt,
    ...("cartVersion" in pending ? { cart_version: pending.cartVersion } : {}),
    ...("total" in pending ? { total: pending.total } : {}),
  };
}

export async function listConversations(db: Database, userId: string) {
  const entries = await db.genieConversation.findMany({
    where: { userId },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 30,
    select: {
      id: true,
      turns: {
        orderBy: [{ createdAt: "asc" }, { requestId: "asc" }],
        take: 1,
        select: { userText: true },
      },
    },
  });
  return {
    conversations: entries.map(({ id, turns }) => ({
      id,
      title: turns[0]?.userText.slice(0, 75) ?? "New chat",
    })),
  };
}

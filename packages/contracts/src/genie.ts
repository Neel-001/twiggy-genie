import { z } from "zod";
import { constraintsSchema, timeZoneSchema } from "./commerce.ts";

export const genieTurnInput = z
  .strictObject({
    request_id: z.uuid(),
    conversation_id: z.uuid().optional(),
    message: z.string().trim().min(1).max(1600).optional(),
    decision: z.enum(["approve", "decline"]).optional(),
    approval_id: z.uuid().optional(),
    time_zone: timeZoneSchema.optional(),
  })
  .refine(
    ({ message, decision, approval_id, conversation_id }) =>
      message !== undefined
        ? decision === undefined && approval_id === undefined
        : !!(decision && approval_id && conversation_id),
    "Send a message or an approval decision tied to a conversation and approval ID",
  );

export type GenieTurnInput = z.infer<typeof genieTurnInput>;

const common = { approvalId: z.uuid(), expiresAt: z.iso.datetime() };
const preview = {
  ...common,
  confirmationId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  cartVersion: z.number().int().positive(),
  total: z.number().nonnegative(),
};
export const pendingGenieAction = z.discriminatedUnion("kind", [
  z.strictObject({ ...preview, kind: z.literal("place") }),
  z.strictObject({
    ...preview,
    kind: z.literal("high_value"),
    challengeId: preview.confirmationId,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("clear"),
    cartVersion: preview.cartVersion,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("constraints"),
    cartVersion: preview.cartVersion,
    constraints: constraintsSchema,
  }),
  z.strictObject({ ...common, kind: z.literal("cancel"), orderId: z.uuid() }),
]);
export type PendingGenieAction = z.infer<typeof pendingGenieAction>;

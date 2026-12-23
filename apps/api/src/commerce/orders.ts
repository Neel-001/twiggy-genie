import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Database } from "../db.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import type { OrderStatus } from "../generated/prisma/enums.ts";
import { HttpError } from "../http-error.ts";
import { cartDraft, cartView, type CartDraft } from "./cart.ts";
import { assertEligible, deliveryLocation } from "./rules.ts";
import { invalidatePreviews, withOwner } from "./transactions.ts";

const previewLifetime = 5 * 60_000;
const challengeLifetime = 2 * 60_000;
const highValuePaise = 200_000;

function newApproval() {
  return randomBytes(32).toString("base64url");
}

function hashApproval(approval: string) {
  return createHash("sha256").update(approval).digest("hex");
}

function requireCheckout(draft: CartDraft) {
  const { assessment, restaurantId } = draft;
  if (!restaurantId || assessment.etaMinutes === null)
    throw new HttpError(409, "CART_EMPTY", "Add items before checkout");
  assertEligible(assessment);
  return { restaurantId, etaMinutes: assessment.etaMinutes };
}

function snapshot(draft: CartDraft): Prisma.InputJsonObject {
  // JSONB may reorder keys. Serialize only data values used at checkout.
  const { profile } = draft;
  return JSON.parse(
    JSON.stringify({
      cart: cartView(draft),
      profile_version: profile.consentVersion,
      address: profile.address,
      delivery_location: deliveryLocation(profile),
    }),
  ) as Prisma.InputJsonObject;
}

export function previewOrder(db: Database, userId: string) {
  return withOwner(db, userId, async (tx) => {
    const draft = await cartDraft(tx, userId, true);
    requireCheckout(draft);
    const id = newApproval();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + previewLifetime);
    await invalidatePreviews(tx, userId, now);
    await tx.confirmation.create({
      data: {
        id,
        userId,
        cartId: draft.cart.id,
        cartVersion: draft.cart.version,
        profileVersion: draft.profile.consentVersion,
        totalPaise: draft.assessment.totalPaise,
        snapshot: snapshot(draft),
        createdAt: now,
        expiresAt,
      },
    });
    return {
      ...cartView(draft),
      confirmation_id: id,
      expires_at: expiresAt.toISOString(),
      requires_additional_confirmation:
        draft.assessment.totalPaise > highValuePaise,
    };
  });
}

export function declinePreview(
  db: Database,
  userId: string,
  confirmationId: string,
) {
  return withOwner(db, userId, async (tx) => {
    const result = await tx.confirmation.updateMany({
      where: {
        id: confirmationId,
        userId,
        invalidatedAt: null,
        consumedAt: null,
      },
      data: { invalidatedAt: new Date() },
    });
    if (!result.count)
      throw new HttpError(
        404,
        "NOT_FOUND",
        "Active checkout preview not found",
      );
  });
}

export function placeOrder(
  db: Database,
  userId: string,
  confirmationId: string,
  additionalId?: string,
) {
  return withOwner(db, userId, async (tx) => {
    const confirmation = await tx.confirmation.findUnique({
      where: { id_userId: { id: confirmationId, userId } },
    });
    if (!confirmation)
      throw new HttpError(
        409,
        "CONFIRMATION_REQUIRED",
        "Provide a valid confirmation ID from checkout preview",
      );
    if (confirmation.consumedAt)
      throw new HttpError(
        409,
        "CONFIRMATION_USED",
        "This confirmation has already placed an order",
      );
    if (confirmation.invalidatedAt)
      throw new HttpError(
        409,
        "CART_CHANGED",
        "Generate a fresh preview before ordering",
      );
    if (confirmation.expiresAt <= new Date())
      throw new HttpError(
        409,
        "CONFIRMATION_EXPIRED",
        "The checkout preview expired",
      );

    const draft = await cartDraft(tx, userId, true);
    const { restaurantId, etaMinutes } = requireCheckout(draft);
    const now = new Date();
    if (confirmation.expiresAt <= now)
      throw new HttpError(
        409,
        "CONFIRMATION_EXPIRED",
        "The checkout preview expired",
      );
    if (
      confirmation.cartId !== draft.cart.id ||
      confirmation.cartVersion !== draft.cart.version ||
      confirmation.profileVersion !== draft.profile.consentVersion ||
      confirmation.totalPaise !== draft.assessment.totalPaise ||
      !isDeepStrictEqual(confirmation.snapshot, snapshot(draft))
    ) {
      throw new HttpError(
        409,
        "CART_CHANGED",
        "Cart, profile, or catalogue changed. Generate a fresh preview",
      );
    }

    if (confirmation.totalPaise > highValuePaise) {
      if (!additionalId) {
        const challenge = newApproval();
        const expiresAt = new Date(
          Math.min(
            now.getTime() + challengeLifetime,
            confirmation.expiresAt.getTime(),
          ),
        );
        await tx.confirmation.update({
          where: { id: confirmationId },
          data: {
            highValueDigest: hashApproval(challenge),
            highValueExpiresAt: expiresAt,
          },
        });
        return {
          kind: "challenge" as const,
          high_value_confirmation_id: challenge,
          expires_at: expiresAt.toISOString(),
          total: confirmation.totalPaise / 100,
        };
      }
      if (
        !confirmation.highValueDigest ||
        !/^[a-f0-9]{64}$/.test(confirmation.highValueDigest) ||
        !confirmation.highValueExpiresAt ||
        confirmation.highValueExpiresAt <= now ||
        !timingSafeEqual(
          Buffer.from(confirmation.highValueDigest, "hex"),
          Buffer.from(hashApproval(additionalId), "hex"),
        )
      ) {
        throw new HttpError(
          409,
          "INVALID_ADDITIONAL_CONFIRMATION",
          "Request a current high-value challenge and confirm again",
        );
      }
    } else if (additionalId) {
      throw new HttpError(
        400,
        "UNEXPECTED_ADDITIONAL_CONFIRMATION",
        "This order requires only the preview confirmation",
      );
    }

    await tx.confirmation.update({
      where: { id: confirmationId },
      data: { consumedAt: now },
    });
    const order = await tx.order.create({
      data: {
        userId,
        restaurantId,
        confirmationId,
        etaMinutes,
        totalPaise: confirmation.totalPaise,
        createdAt: now,
        events: { create: { status: "PLACED", occurredAt: now } },
        items: {
          create: draft.lines.map(({ dish, quantity }) => ({
            dishId: dish.id,
            dishName: dish.name,
            unitPricePaise: dish.pricePaise,
            quantity,
            vegType: dish.vegType,
            jainFriendly: dish.jainFriendly,
            allergens: dish.allergens,
          })),
        },
      },
      include: orderDetails,
    });
    await tx.cartItem.deleteMany({ where: { cartId: draft.cart.id } });
    await tx.cart.update({
      where: { id: draft.cart.id },
      data: {
        version: { increment: 1 },
        restaurantId: null,
        constraints: {},
        validationIssues: [],
      },
    });
    await invalidatePreviews(tx, userId, now);
    return { kind: "placed" as const, order: orderView(order) };
  });
}

const schedule = [
  ["ACCEPTED", 5_000],
  ["PREPARING", 15_000],
  ["OUT_FOR_DELIVERY", 35_000],
  ["DELIVERED", 60_000],
] as const;

const orderDetails = {
  items: { orderBy: { dishId: "asc" } },
  events: { orderBy: [{ occurredAt: "asc" }, { status: "asc" }] },
} satisfies Prisma.OrderInclude;

type OrderDetail = Prisma.OrderGetPayload<{ include: typeof orderDetails }>;

function cancellable(status: OrderStatus) {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}

function orderView(order: OrderDetail) {
  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    status: order.status,
    total: order.totalPaise / 100,
    fees: 0 as const,
    eta_minutes: order.etaMinutes,
    simulated: true as const,
    can_cancel: cancellable(order.status),
    items: order.items.map((line) => ({
      dish_id: line.dishId,
      name: line.dishName,
      unit_price: line.unitPricePaise / 100,
      line_total: (line.unitPricePaise * line.quantity) / 100,
      quantity: line.quantity,
      veg_type: line.vegType,
      jain_friendly: line.jainFriendly,
      listed_allergens: line.allergens,
    })),
    timeline: order.events.map(({ status, occurredAt }) => ({
      status,
      occurred_at: occurredAt.toISOString(),
    })),
  };
}

async function advanceOrder(
  tx: Prisma.TransactionClient,
  userId: string,
  orderId: string,
  now: Date,
  loaded?: OrderDetail,
) {
  const order =
    loaded ??
    (await tx.order.findUnique({
      where: { id: orderId, userId },
      include: orderDetails,
    }));
  if (!order) throw new HttpError(404, "NOT_FOUND", "Order not found");
  if (order.status === "CANCELLED" || order.status === "DELIVERED")
    return order;

  const reached = new Set(order.events.map(({ status }) => status));
  const due = schedule
    .map(([status, delay]) => ({
      status,
      occurredAt: new Date(order.createdAt.getTime() + delay),
    }))
    .filter(
      ({ status, occurredAt }) => occurredAt <= now && !reached.has(status),
    );
  const latest = due.at(-1);
  if (!latest) return order;

  return tx.order.update({
    where: { id: orderId, userId },
    data: { status: latest.status, events: { createMany: { data: due } } },
    include: orderDetails,
  });
}

export function trackOrder(db: Database, userId: string, orderId: string) {
  return withOwner(db, userId, async (tx) =>
    orderView(await advanceOrder(tx, userId, orderId, new Date())),
  );
}

export async function cancelOrder(
  db: Database,
  userId: string,
  orderId: string,
) {
  const result = await withOwner(db, userId, async (tx) => {
    const now = new Date();
    const order = await advanceOrder(tx, userId, orderId, now);
    if (order.status === "CANCELLED") return order;
    if (!cancellable(order.status)) return undefined;
    return tx.order.update({
      where: { id: orderId, userId },
      data: {
        status: "CANCELLED",
        events: { create: { status: "CANCELLED", occurredAt: now } },
      },
      include: orderDetails,
    });
  });
  if (!result)
    throw new HttpError(
      409,
      "CANCELLATION_UNAVAILABLE",
      "The order is already out for delivery or delivered",
    );
  return orderView(result);
}

export function listOrders(db: Database, userId: string, page: number) {
  const limit = 15;
  return withOwner(db, userId, async (tx) => {
    const entries = await tx.order.findMany({
      where: { userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit + 1,
      include: orderDetails,
    });
    const now = new Date();
    const orders = [];
    for (const order of entries.slice(0, limit)) {
      orders.push(
        orderView(await advanceOrder(tx, userId, order.id, now, order)),
      );
    }
    return { orders, has_more: entries.length > limit };
  });
}

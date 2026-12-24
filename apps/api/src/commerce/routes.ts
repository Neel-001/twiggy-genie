import { once } from "node:events";
import {
  addItemSchema,
  cartVersionSchema,
  clearCartSchema,
  declineSchema,
  dishIdSchema,
  menuSchema,
  orderIdSchema,
  placeOrderSchema,
  replaceConstraintsSchema,
  restaurantIdSchema,
  searchSchema,
  setItemSchema,
  swapItemSchema,
} from "@twiggy/contracts/commerce";
import { Router, type Request, type RequestHandler } from "express";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { authenticateApiRequest } from "../auth/sessions.ts";
import type { Database } from "../db.ts";
import {
  jsonRequired,
  ownerRouteOrigin,
  parseInput,
  requireOrigin,
} from "../http-input.ts";
import { HttpError } from "../http-error.ts";
import { editCart, viewCart } from "./cart.ts";
import {
  cancelOrder,
  declinePreview,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "./orders.ts";
import { getMenu, searchRestaurants } from "./search.ts";

export function commerceRouter(
  db: Database,
  options: { origins: readonly string[]; secure: boolean },
) {
  const router = Router();
  const orderStreams = new Map<string, number>();
  type Action = (
    userId: string,
    request: Request,
    response: Parameters<RequestHandler>[1],
  ) => Promise<void>;

  function owned(action: Action): RequestHandler {
    return async (request, response) => {
      const { userId } = await authenticateApiRequest(
        db,
        request,
        options.secure,
      );
      response.setHeader("Cache-Control", "no-store");
      await action(userId, request, response);
    };
  }

  router.use(
    ["/restaurants", "/cart", "/orders"],
    ownerRouteOrigin(options.origins),
    (request, response, next) => {
      if (
        ["GET", "HEAD", "OPTIONS"].includes(request.method) ||
        request.get("authorization") !== undefined
      ) {
        next();
        return;
      }
      requireOrigin(request, response, next);
    },
  );

  router.post(
    "/restaurants/search",
    jsonRequired,
    owned(async (userId, request, response) => {
      const { include_closed, ...filters } = parseInput(
        searchSchema.safeExtend({ include_closed: z.boolean().default(false) }),
        request.body,
      );
      response.json(
        await searchRestaurants(db, userId, filters, include_closed),
      );
    }),
  );

  router.get(
    "/restaurants/:restaurant_id/menu",
    owned(async (userId, request, response) => {
      const restaurantId = parseInput(
        restaurantIdSchema,
        request.params.restaurant_id,
      );
      response.json(
        await getMenu(db, userId, restaurantId, parseInput(menuSchema, {})),
      );
    }),
  );

  router.post(
    "/restaurants/:restaurant_id/menu",
    jsonRequired,
    owned(async (userId, request, response) => {
      const restaurantId = parseInput(
        restaurantIdSchema,
        request.params.restaurant_id,
      );
      response.json(
        await getMenu(
          db,
          userId,
          restaurantId,
          parseInput(menuSchema, request.body),
        ),
      );
    }),
  );

  router.get(
    "/cart",
    owned(async (userId, _request, response) => {
      response.json(await viewCart(db, userId));
    }),
  );

  router.post(
    "/cart/items",
    jsonRequired,
    owned(async (userId, request, response) => {
      const item = parseInput(addItemSchema, request.body);
      response.json(
        await editCart(db, userId, {
          kind: "add",
          dishId: item.dish_id,
          restaurantId: item.restaurant_id,
          quantity: item.quantity,
          constraints: item.constraints,
        }),
      );
    }),
  );

  router.patch(
    "/cart/items/:dish_id",
    jsonRequired,
    owned(async (userId, request, response) => {
      const dishId = parseInput(dishIdSchema, request.params.dish_id);
      const { quantity, cart_version } = parseInput(
        setItemSchema.extend({ cart_version: cartVersionSchema.optional() }),
        request.body,
      );
      response.json(
        await editCart(db, userId, {
          kind: "set",
          dishId,
          quantity,
          version: cart_version,
        }),
      );
    }),
  );

  router.delete(
    "/cart/items/:dish_id",
    owned(async (userId, request, response) => {
      const dishId = parseInput(dishIdSchema, request.params.dish_id);
      const version = parseInput(
        z
          .string()
          .regex(/^\d{1,10}$/)
          .transform(Number)
          .pipe(cartVersionSchema)
          .optional(),
        request.query.cart_version,
      );
      response.json(
        await editCart(db, userId, { kind: "remove", dishId, version }),
      );
    }),
  );

  router.post(
    "/cart/switch",
    jsonRequired,
    owned(async (userId, request, response) => {
      const { dish_id, cart_version } = parseInput(
        clearCartSchema.extend({ dish_id: dishIdSchema }),
        request.body,
      );
      response.json(
        await editCart(db, userId, {
          kind: "switch",
          dishId: dish_id,
          version: cart_version,
        }),
      );
    }),
  );

  router.post(
    "/cart/swap",
    jsonRequired,
    owned(async (userId, request, response) => {
      const swap = parseInput(swapItemSchema, request.body);
      response.json(
        await editCart(db, userId, {
          kind: "swap",
          from: swap.from_dish_id,
          to: swap.to_dish_id,
        }),
      );
    }),
  );

  router.delete(
    "/cart",
    jsonRequired,
    owned(async (userId, request, response) => {
      const clear = parseInput(clearCartSchema, request.body);
      response.json(
        await editCart(db, userId, {
          kind: "clear",
          version: clear.cart_version,
        }),
      );
    }),
  );

  router.put(
    "/cart/constraints",
    jsonRequired,
    owned(async (userId, request, response) => {
      const change = parseInput(replaceConstraintsSchema, request.body);
      response.json(
        await editCart(db, userId, {
          kind: "constraints",
          version: change.cart_version,
          constraints: change.constraints,
        }),
      );
    }),
  );

  router.post(
    "/cart/preview",
    owned(async (userId, request, response) => {
      parseInput(z.strictObject({}), request.body ?? {});
      response.json(await previewOrder(db, userId));
    }),
  );

  router.post(
    "/cart/preview/decline",
    jsonRequired,
    owned(async (userId, request, response) => {
      const { confirmation_id } = parseInput(declineSchema, request.body);
      await declinePreview(db, userId, confirmation_id);
      response.status(204).end();
    }),
  );

  router.post(
    "/orders",
    jsonRequired,
    owned(async (userId, request, response) => {
      const { confirmation_id, high_value_confirmation_id } = parseInput(
        placeOrderSchema,
        request.body,
      );
      const result = await placeOrder(
        db,
        userId,
        confirmation_id,
        high_value_confirmation_id,
      );
      if (result.kind === "challenge") {
        const { high_value_confirmation_id, expires_at, total } = result;
        response.status(409).json({
          error: {
            code: "ADDITIONAL_CONFIRMATION_REQUIRED",
            message: "Confirm the order again because the total exceeds ₹2,000",
          },
          high_value_confirmation_id,
          expires_at,
          total,
        });
        return;
      }
      response.status(201).json(result.order);
    }),
  );

  router.get(
    "/orders",
    owned(async (userId, request, response) => {
      const page =
        parseInput(
          z
            .string()
            .regex(/^\d{1,3}$/)
            .transform(Number)
            .pipe(z.number().int().min(1).max(999))
            .optional(),
          request.query.page,
        ) ?? 1;
      response.json(await listOrders(db, userId, page));
    }),
  );

  router.get(
    "/orders/events",
    owned(async (userId, request, response) => {
      // Bound the number and lifetime of owner-scoped streams. A reconnect receives a complete snapshot.
      const count = orderStreams.get(userId) ?? 0;
      if (count >= 4)
        throw new HttpError(
          429,
          "TOO_MANY_STREAMS",
          "Close another order tracking tab and retry",
        );
      orderStreams.set(userId, count + 1);
      const abort = new AbortController();
      const onClose = () => abort.abort();
      response.once("close", onClose);
      if (response.destroyed) abort.abort();
      try {
        response.set({
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        });
        response.flushHeaders();
        response.write("retry: 2500\n\n");
        let previous = "";
        const deadline = Date.now() + 30_000;
        while (!abort.signal.aborted && Date.now() < deadline) {
          await authenticateApiRequest(db, request, options.secure);
          const snapshot = JSON.stringify(await listOrders(db, userId, 1));
          if (abort.signal.aborted) break;
          const frame =
            snapshot === previous
              ? ": heartbeat\n\n"
              : `event: orders\ndata: ${snapshot}\n\n`;
          if (!response.write(frame)) {
            await once(response, "drain", {
              signal: AbortSignal.any([
                abort.signal,
                AbortSignal.timeout(5000),
              ]),
            });
          }
          previous = snapshot;
          await delay(2_500, undefined, { signal: abort.signal });
        }
      } catch (error) {
        if (!abort.signal.aborted && !response.destroyed) {
          const code =
            error instanceof HttpError && error.status === 401
              ? "UNAUTHENTICATED"
              : "TRACKING_UNAVAILABLE";
          response.write(
            `event: tracking_error\ndata: ${JSON.stringify({ code })}\n\n`,
          );
        }
      } finally {
        response.removeListener("close", onClose);
        const remaining = (orderStreams.get(userId) ?? 1) - 1;
        if (remaining > 0) orderStreams.set(userId, remaining);
        else orderStreams.delete(userId);
        if (!response.destroyed) response.end();
      }
    }),
  );

  router.get(
    "/orders/:order_id",
    owned(async (userId, request, response) => {
      response.json(
        await trackOrder(
          db,
          userId,
          parseInput(orderIdSchema, request.params.order_id),
        ),
      );
    }),
  );

  router.post(
    "/orders/:order_id/repeat",
    jsonRequired,
    owned(async (userId, request, response) => {
      const orderId = parseInput(orderIdSchema, request.params.order_id);
      const { cart_version } = parseInput(
        z.strictObject({ cart_version: cartVersionSchema }),
        request.body,
      );
      response.json(
        await editCart(db, userId, {
          kind: "repeat",
          orderId,
          version: cart_version,
        }),
      );
    }),
  );

  router.post(
    "/orders/:order_id/cancel",
    owned(async (userId, request, response) => {
      parseInput(z.strictObject({}), request.body ?? {});
      response.json(
        await cancelOrder(
          db,
          userId,
          parseInput(orderIdSchema, request.params.order_id),
        ),
      );
    }),
  );
  return router;
}

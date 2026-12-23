import {
  addItemSchema,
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
import { z } from "zod";
import { authenticateApiRequest } from "../auth/sessions.ts";
import type { Database } from "../db.ts";
import {
  jsonRequired,
  ownerRouteOrigin,
  parseInput,
  requireOrigin,
} from "../http-input.ts";
import { editCart, viewCart } from "./cart.ts";
import {
  cancelOrder,
  declinePreview,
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
      response.json(
        await searchRestaurants(
          db,
          userId,
          parseInput(searchSchema, request.body),
        ),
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
      const { quantity } = parseInput(setItemSchema, request.body);
      response.json(
        await editCart(db, userId, { kind: "set", dishId, quantity }),
      );
    }),
  );

  router.delete(
    "/cart/items/:dish_id",
    owned(async (userId, request, response) => {
      const dishId = parseInput(dishIdSchema, request.params.dish_id);
      response.json(await editCart(db, userId, { kind: "remove", dishId }));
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

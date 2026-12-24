import type { Constraints } from "@twiggy/contracts/commerce";
import type { Database } from "../db.ts";
import { Prisma, type Profile } from "../generated/prisma/client.ts";
import { HttpError } from "../http-error.ts";
import { dishSelect, restaurantView } from "./catalogue-data.ts";
import {
  assessCart,
  assertEligible,
  combineConstraints,
  decodeConstraints,
  evaluateDish,
  toPaise,
  type CartLine,
} from "./rules.ts";
import { invalidatePreviews, withOwner } from "./transactions.ts";

const cartSelect = {
  id: true,
  restaurantId: true,
  version: true,
  constraints: true,
  items: {
    orderBy: { dishId: "asc" },
    select: { dishId: true, quantity: true },
  },
} satisfies Prisma.CartSelect;

type CartRecord = Prisma.CartGetPayload<{ select: typeof cartSelect }>;
export type CartDraft = {
  profile: Profile;
  cart: CartRecord;
  restaurantId: string | null;
  constraints: Constraints;
  lines: CartLine[];
  assessment: ReturnType<typeof assessCart>;
};

type Edit =
  | {
      kind: "add";
      dishId: string;
      restaurantId?: string;
      quantity: number;
      constraints?: Constraints;
    }
  | { kind: "set"; dishId: string; quantity: number; version?: number }
  | { kind: "remove"; dishId: string; version?: number }
  | { kind: "swap"; from: string; to: string }
  | { kind: "switch"; dishId: string; version: number }
  | { kind: "repeat"; orderId: string; version: number }
  | { kind: "clear"; version: number }
  | { kind: "constraints"; version: number; constraints: Constraints };

async function ownerCart(tx: Prisma.TransactionClient, userId: string) {
  return tx.cart.findUniqueOrThrow({ where: { userId }, select: cartSelect });
}

async function loadLines(
  tx: Prisma.TransactionClient,
  restaurantId: string | null,
  quantities: Map<string, number>,
  lock: boolean,
) {
  if (quantities.size === 0) return [];
  const ids = [...quantities.keys()].sort();
  if (lock) {
    // Seed and checkout take locks in restaurant-then-dish order.
    if (restaurantId)
      await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${restaurantId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "Dish" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`;
  }
  const dishes = await tx.dish.findMany({
    where: { id: { in: ids } },
    orderBy: { id: "asc" },
    select: dishSelect,
  });
  if (dishes.length !== quantities.size)
    throw new HttpError(404, "NOT_FOUND", "Dish not found");
  return dishes.map((dish) => ({ dish, quantity: quantities.get(dish.id)! }));
}

function lineQuantities(cart: CartRecord) {
  return new Map(cart.items.map(({ dishId, quantity }) => [dishId, quantity]));
}

async function buildDraft(
  tx: Prisma.TransactionClient,
  profile: Profile,
  cart: CartRecord,
  restaurantId: string | null,
  constraints: Constraints,
  quantities: Map<string, number>,
  lock: boolean,
): Promise<CartDraft> {
  const lines = await loadLines(tx, restaurantId, quantities, lock);
  return {
    profile,
    cart,
    restaurantId,
    constraints,
    lines,
    assessment: assessCart(profile, lines, restaurantId, constraints),
  };
}

export async function cartDraft(
  tx: Prisma.TransactionClient,
  userId: string,
  lockCatalogue: boolean,
) {
  const cart = await ownerCart(tx, userId);
  const profile = await tx.profile.findUniqueOrThrow({ where: { userId } });
  return buildDraft(
    tx,
    profile,
    cart,
    cart.restaurantId,
    decodeConstraints(cart.constraints),
    lineQuantities(cart),
    lockCatalogue,
  );
}

export function cartView(draft: CartDraft, version = draft.cart.version) {
  const { profile, lines, constraints, assessment } = draft;
  const restaurant = lines[0]?.dish.restaurant;
  const requestCap =
    constraints.max_total === undefined
      ? profile.budgetPaise
      : toPaise(constraints.max_total) -
        Number(constraints.max_total_exclusive === true);
  const budgetLimit = Math.min(profile.budgetPaise, requestCap);
  return {
    cart_id: draft.cart.id,
    cart_version: version,
    restaurant: restaurant ? restaurantView(restaurant) : null,
    constraints,
    items: lines.map(({ dish, quantity }) => {
      const { eta, allergens } = evaluateDish(
        dish,
        profile,
        constraints,
        draft.restaurantId,
      );
      return {
        dish_id: dish.id,
        name: dish.name,
        quantity,
        unit_price: dish.pricePaise / 100,
        line_total: (dish.pricePaise * quantity) / 100,
        listed_allergens: allergens,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        prep_minutes: dish.prepMinutes,
        eta_minutes: eta,
      };
    }),
    subtotal: assessment.totalPaise / 100,
    fees: 0 as const,
    total: assessment.totalPaise / 100,
    profile_budget: profile.budgetPaise / 100,
    remaining_budget: Math.max(0, budgetLimit - assessment.totalPaise) / 100,
    eta_minutes: assessment.etaMinutes,
    validation_issues: assessment.issues,
  };
}

export function viewCart(db: Database, userId: string) {
  return withOwner(db, userId, async (tx) =>
    cartView(await cartDraft(tx, userId, false)),
  );
}

async function findDishRestaurant(
  tx: Prisma.TransactionClient,
  dishId: string,
  city: Profile["city"],
) {
  const dish = await tx.dish.findUnique({
    where: { id: dishId },
    select: {
      restaurantId: true,
      restaurant: { select: { city: true, isOpen: true } },
    },
  });
  if (!dish) throw new HttpError(404, "NOT_FOUND", "Dish not found");
  if (dish.restaurant.city !== city) {
    throw new HttpError(
      409,
      "RESTAURANT_UNAVAILABLE",
      "The restaurant is unavailable in the delivery city",
    );
  }
  if (!dish.restaurant.isOpen)
    throw new HttpError(409, "RESTAURANT_CLOSED", "The restaurant is closed");
  return dish.restaurantId;
}

function requireCurrentCart(cart: CartRecord, version: number) {
  if (cart.version !== version)
    throw new HttpError(
      409,
      "CART_CHANGED",
      "Refresh the cart before applying this change",
    );
}

function requireLine(quantities: Map<string, number>, dishId: string) {
  const quantity = quantities.get(dishId);
  if (quantity === undefined)
    throw new HttpError(404, "NOT_FOUND", "Dish is not in your cart");
  return quantity;
}

function assertQuantity(quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw new HttpError(
      400,
      "INVALID_QUANTITY",
      "Quantity must be an integer from 1 to 99",
    );
  }
}
function setQuantity(
  quantities: Map<string, number>,
  dishId: string,
  quantity: number,
) {
  assertQuantity(quantity);
  quantities.set(dishId, quantity);
}

function validateRestaurant(current: string | null, requested: string) {
  if (current && current !== requested) {
    throw new HttpError(
      409,
      "RESTAURANT_SWITCH_REQUIRED",
      "Review and clear the current cart before switching restaurants",
    );
  }
}

export function editCart(db: Database, userId: string, edit: Edit) {
  return withOwner(db, userId, async (tx) => {
    const cart = await ownerCart(tx, userId);
    const profile = await tx.profile.findUniqueOrThrow({ where: { userId } });
    const quantities = lineQuantities(cart);
    let restaurantId = cart.restaurantId;
    let constraints =
      edit.kind === "clear" || edit.kind === "switch"
        ? {}
        : decodeConstraints(cart.constraints);

    switch (edit.kind) {
      case "clear":
        requireCurrentCart(cart, edit.version);
        quantities.clear();
        break;
      case "constraints":
        requireCurrentCart(cart, edit.version);
        constraints = combineConstraints(constraints, edit.constraints, true);
        break;
      case "add": {
        assertQuantity(edit.quantity);
        const nextRestaurant = await findDishRestaurant(
          tx,
          edit.dishId,
          profile.city,
        );
        if (edit.restaurantId && nextRestaurant !== edit.restaurantId)
          throw new HttpError(
            409,
            "RESTAURANT_UNAVAILABLE",
            "This dish is unavailable from the specified restaurant",
          );
        validateRestaurant(restaurantId, nextRestaurant);
        restaurantId = nextRestaurant;
        setQuantity(
          quantities,
          edit.dishId,
          (quantities.get(edit.dishId) ?? 0) + edit.quantity,
        );
        constraints = combineConstraints(constraints, edit.constraints ?? {});
        break;
      }
      case "switch":
        requireCurrentCart(cart, edit.version);
        restaurantId = await findDishRestaurant(tx, edit.dishId, profile.city);
        quantities.clear();
        setQuantity(quantities, edit.dishId, 1);
        break;
      case "repeat": {
        requireCurrentCart(cart, edit.version);
        if (quantities.size)
          throw new HttpError(
            409,
            "CART_NOT_EMPTY",
            "Empty your current cart before repeating an order",
          );
        const order = await tx.order.findUnique({
          where: { id: edit.orderId, userId, status: "DELIVERED" },
          select: {
            restaurantId: true,
            items: { select: { dishId: true, quantity: true } },
          },
        });
        if (!order?.items.length)
          throw new HttpError(404, "NOT_FOUND", "Delivered order not found");
        restaurantId = order.restaurantId;
        for (const { dishId, quantity } of order.items) {
          setQuantity(quantities, dishId, quantity);
        }
        break;
      }
      case "set":
        if (edit.version !== undefined) requireCurrentCart(cart, edit.version);
        requireLine(quantities, edit.dishId);
        setQuantity(quantities, edit.dishId, edit.quantity);
        break;
      case "remove":
        if (edit.version !== undefined) requireCurrentCart(cart, edit.version);
        requireLine(quantities, edit.dishId);
        quantities.delete(edit.dishId);
        break;
      case "swap": {
        const original = requireLine(quantities, edit.from);
        if (edit.from === edit.to)
          throw new HttpError(
            400,
            "INVALID_INPUT",
            "Choose a different replacement dish",
          );
        validateRestaurant(
          restaurantId,
          await findDishRestaurant(tx, edit.to, profile.city),
        );
        quantities.delete(edit.from);
        setQuantity(
          quantities,
          edit.to,
          original + (quantities.get(edit.to) ?? 0),
        );
        break;
      }
    }
    if (!quantities.size) restaurantId = null;
    const draft = await buildDraft(
      tx,
      profile,
      cart,
      restaurantId,
      constraints,
      quantities,
      true,
    );
    // Removing an item can help repair a cart that became invalid after a profile or catalogue change.
    if (edit.kind !== "remove") assertEligible(draft.assessment);

    const previous = lineQuantities(cart);
    const removed = [...previous.keys()].filter((id) => !quantities.has(id));
    if (removed.length)
      await tx.cartItem.deleteMany({
        where: { cartId: cart.id, dishId: { in: removed } },
      });
    for (const [dishId, quantity] of quantities) {
      if (previous.get(dishId) === quantity) continue;
      await tx.cartItem.upsert({
        where: { cartId_dishId: { cartId: cart.id, dishId } },
        create: { cartId: cart.id, dishId, quantity },
        update: { quantity },
      });
    }
    const updated = await tx.cart.update({
      where: { id: cart.id },
      data: {
        restaurantId,
        constraints,
        validationIssues: draft.assessment.issues,
        version: { increment: 1 },
      },
      select: { version: true },
    });
    await invalidatePreviews(tx, userId);
    return cartView(draft, updated.version);
  });
}

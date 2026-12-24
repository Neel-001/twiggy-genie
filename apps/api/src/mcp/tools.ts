import { REQUIRED_MCP_TOOLS } from "@twiggy/contracts";
import {
  addItemSchema,
  clearCartSchema,
  declineSchema,
  dishIdSchema,
  mcpMenuInputSchema,
  mealSuggestionsInputSchema,
  usualDishesInputSchema,
  orderIdSchema,
  placeOrderSchema,
  replaceConstraintsSchema,
  searchSchema,
  setItemSchema,
  swapItemSchema,
} from "@twiggy/contracts/commerce";
import {
  cartOutputSchema,
  challengeErrorSchema,
  declineOutputSchema,
  menuOutputSchema,
  mealSuggestionsOutputSchema,
  usualDishesOutputSchema,
  orderOutputSchema,
  previewOutputSchema,
  profileOutputSchema,
  searchOutputSchema,
  toolErrorSchema,
} from "@twiggy/contracts/mcp";
import {
  ToolSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { editCart, viewCart } from "../commerce/cart.ts";
import {
  cancelOrder,
  declinePreview,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../commerce/orders.ts";
import {
  getMenu,
  searchRestaurants,
  suggestMeal,
  usualDishes,
} from "../commerce/search.ts";
import type { Database } from "../db.ts";
import { HttpError } from "../http-error.ts";
import { getProfile } from "../profiles/service.ts";

type OwnerContext = { db: Database; userId: string };
type SuccessObject = Record<string, unknown>;
type ToolDefinition = Pick<Tool, "title" | "description" | "annotations">;
type ToolEntry = {
  definition: Omit<Tool, "name">;
  invoke: (owner: OwnerContext, input: unknown) => Promise<CallToolResult>;
};

class ToolFailure {
  readonly payload:
    z.output<typeof toolErrorSchema> | z.output<typeof challengeErrorSchema>;

  constructor(payload: ToolFailure["payload"]) {
    this.payload = payload;
  }
}

function response(payload: SuccessObject, isError = false): CallToolResult {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function failed(code: string, message: string) {
  return response(toolErrorSchema.parse({ error: { code, message } }), true);
}

function asObjectSchema(
  schema: z.ZodType,
  io: "input" | "output",
): Tool["inputSchema"] {
  const result = z.toJSONSchema(schema, { io });
  if (result.type !== "object")
    throw new Error("MCP tools require object schemas");
  return ToolSchema.shape.inputSchema.parse(result);
}

function resultBranch(schema: z.ZodType) {
  const result = asObjectSchema(schema, "output");
  delete result.$schema;
  return result;
}

function tool<Input extends z.ZodType, Output extends z.ZodType<SuccessObject>>(
  info: ToolDefinition,
  input: Input,
  output: Output,
  execute: (
    owner: OwnerContext,
    args: z.output<Input>,
  ) => Promise<z.input<Output> | ToolFailure>,
  additionalResult?: z.ZodType,
): ToolEntry {
  return {
    definition: {
      ...info,
      inputSchema: asObjectSchema(input, "input"),
      outputSchema: {
        type: "object",
        $schema: "https://json-schema.org/draft/2020-12/schema",
        oneOf: [
          resultBranch(output),
          resultBranch(toolErrorSchema),
          ...(additionalResult ? [resultBranch(additionalResult)] : []),
        ],
      },
    },
    async invoke(owner, args) {
      const parsed = input.safeParse(args ?? {});
      if (!parsed.success)
        return failed(
          "INVALID_INPUT",
          "Tool arguments do not match the published input schema",
        );
      try {
        const result = await execute(owner, parsed.data);
        if (result instanceof ToolFailure)
          return response(result.payload, true);
        return response(output.parse(result));
      } catch (error) {
        if (error instanceof HttpError)
          return failed(error.code, error.message);
        return failed(
          "INTERNAL_ERROR",
          "Twiggy could not complete the tool request",
        );
      }
    },
  };
}

const empty = z.strictObject({});
const orderIdInput = z.strictObject({ order_id: orderIdSchema });
const dishIdInput = z.strictObject({ dish_id: dishIdSchema });
const read = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const mutate = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
const destructive = { ...mutate, destructiveHint: true };

const required = {
  search_restaurants: tool(
    {
      description:
        "Find open restaurants with dishes that pass the authenticated delivery profile and supplied filters. Each candidate satisfies the complete filter combination. Prices are rupees, ETA is minutes, and allergens are catalogue labels.",
      annotations: read,
    },
    searchSchema,
    searchOutputSchema,
    ({ db, userId }, args) => searchRestaurants(db, userId, args),
  ),

  get_menu: tool(
    {
      description:
        "Get a restaurant's menu by its R-prefixed ID. An optional dish ID filters to one dish. Returns eligible dishes by default. Set include_ineligible to see annotated dish exclusions without adding anything.",
      annotations: read,
    },
    mcpMenuInputSchema,
    menuOutputSchema,
    ({ db, userId }, { restaurant_id, ...filters }) =>
      getMenu(db, userId, restaurant_id, filters),
  ),

  add_to_cart: tool(
    {
      description:
        "Add a dish by D-prefixed ID and increment its quantity (default 1). An optional restaurant ID requires the dish to belong to that restaurant. Optional constraints are retained for this cart and may only narrow active restrictions. This does not place an order.",
      annotations: mutate,
    },
    addItemSchema,
    cartOutputSchema,
    ({ db, userId }, args) =>
      editCart(db, userId, {
        kind: "add",
        dishId: args.dish_id,
        restaurantId: args.restaurant_id,
        quantity: args.quantity,
        constraints: args.constraints,
      }),
  ),

  view_cart: tool(
    {
      description:
        "Read your current cart, exact quantities, total, ETA, cart version, constraints, and safety issues.",
      annotations: read,
    },
    empty,
    cartOutputSchema,
    ({ db, userId }) => viewCart(db, userId),
  ),

  preview_order: tool(
    {
      description:
        "Validate your cart and issue a short-lived confirmation ID. Show the exact items, total, and ETA to the user and wait for explicit approval before calling place_order.",
      annotations: mutate,
    },
    empty,
    previewOutputSchema,
    ({ db, userId }) => previewOrder(db, userId),
  ),

  place_order: tool(
    {
      description:
        "Place a simulated order only after the user explicitly approves the shown preview. Supply its confirmation_id. If ADDITIONAL_CONFIRMATION_REQUIRED is returned, show the total, wait for a second distinct approval, then supply the high_value_confirmation_id with the same preview ID.",
      annotations: destructive,
    },
    placeOrderSchema,
    orderOutputSchema,
    async ({ db, userId }, args) => {
      const placed = await placeOrder(
        db,
        userId,
        args.confirmation_id,
        args.high_value_confirmation_id,
      );
      if (placed.kind === "placed") return placed.order;
      return new ToolFailure(
        challengeErrorSchema.parse({
          error: {
            code: "ADDITIONAL_CONFIRMATION_REQUIRED",
            message: "Confirm the order again because the total exceeds ₹2,000",
          },
          high_value_confirmation_id: placed.high_value_confirmation_id,
          expires_at: placed.expires_at,
          total: placed.total,
        }),
      );
    },
    challengeErrorSchema,
  ),

  track_order: tool(
    {
      description:
        "Get the timeline, items, delivery estimate, and current status of your simulated order by order ID.",
      annotations: read,
    },
    orderIdInput,
    orderOutputSchema,
    ({ db, userId }, args) => trackOrder(db, userId, args.order_id),
  ),

  cancel_order: tool(
    {
      description:
        "Cancel your simulated order before it goes out for delivery. Call only at the user's request.",
      annotations: { ...destructive, idempotentHint: true },
    },
    orderIdInput,
    orderOutputSchema,
    ({ db, userId }, args) => cancelOrder(db, userId, args.order_id),
  ),
} satisfies Record<(typeof REQUIRED_MCP_TOOLS)[number], ToolEntry>;

export const commerceTools = {
  ...required,
  update_cart_item: tool(
    {
      description:
        "Set the exact positive quantity of an existing cart item. Use remove_from_cart to remove it.",
      annotations: mutate,
    },
    setItemSchema.extend(dishIdInput.shape),
    cartOutputSchema,
    ({ db, userId }, args) =>
      editCart(db, userId, {
        kind: "set",
        dishId: args.dish_id,
        quantity: args.quantity,
      }),
  ),

  remove_from_cart: tool(
    {
      description:
        "Remove the specified dish from your cart. This invalidates its current checkout preview.",
      annotations: destructive,
    },
    dishIdInput,
    cartOutputSchema,
    ({ db, userId }, args) =>
      editCart(db, userId, { kind: "remove", dishId: args.dish_id }),
  ),

  swap_cart_item: tool(
    {
      description:
        "Atomically replace one cart dish with another from the same restaurant, preserving its quantity and active constraints.",
      annotations: destructive,
    },
    swapItemSchema,
    cartOutputSchema,
    ({ db, userId }, args) =>
      editCart(db, userId, {
        kind: "swap",
        from: args.from_dish_id,
        to: args.to_dish_id,
      }),
  ),

  clear_cart: tool(
    {
      description:
        "Clear your cart to start over or switch restaurants. Ask the user first, then send the current cart_version and confirm_clear true.",
      annotations: destructive,
    },
    clearCartSchema,
    cartOutputSchema,
    ({ db, userId }, args) =>
      editCart(db, userId, { kind: "clear", version: args.cart_version }),
  ),

  update_cart_constraints: tool(
    {
      description:
        "Replace ordinary cart limits after explicit user agreement, with the current cart_version and confirm_change true. Include ordinary limits the user wishes to keep. The stored profile budget and active diet and allergen restrictions still apply.",
      annotations: mutate,
    },
    replaceConstraintsSchema,
    cartOutputSchema,
    ({ db, userId }, args) =>
      editCart(db, userId, {
        kind: "constraints",
        version: args.cart_version,
        constraints: args.constraints,
      }),
  ),

  decline_order_preview: tool(
    {
      description:
        "Invalidate your checkout preview and its additional challenge when the user declines. The cart remains available to edit.",
      annotations: mutate,
    },
    declineSchema,
    declineOutputSchema,
    async ({ db, userId }, args) => {
      await declinePreview(db, userId, args.confirmation_id);
      return { declined: true as const };
    },
  ),

  suggest_meal: tool(
    {
      description:
        "Suggest up to three catalogue dishes suited to the current or specified meal, with profile and current cart constraints. Defaults to Asia/Kolkata.",
      annotations: read,
    },
    mealSuggestionsInputSchema,
    mealSuggestionsOutputSchema,
    ({ db, userId }, args) => suggestMeal(db, userId, args),
  ),

  get_usual_dishes: tool(
    {
      description:
        "Read compatible favourites from your last 30 delivered orders. Rank by frequency and recency, optionally scoped to a restaurant. No cart changes.",
      annotations: read,
    },
    usualDishesInputSchema,
    usualDishesOutputSchema,
    ({ db, userId }, args) => usualDishes(db, userId, args),
  ),

  get_profile: tool(
    {
      description:
        "Read the active delivery city, diet, allergens, and budget for the authenticated user.",
      annotations: read,
    },
    empty,
    profileOutputSchema,
    async ({ db, userId }) => {
      const profile = await getProfile(db, userId);
      return {
        city: profile.city,
        diet: profile.diet,
        allergens: profile.allergens,
        budget: profile.budgetPaise / 100,
      };
    },
  ),
} satisfies Record<string, ToolEntry>;

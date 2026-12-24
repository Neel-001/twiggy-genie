import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { LanguageModel } from "ai";
import { quantitySchema, type Constraints } from "@twiggy/contracts/commerce";
import type {
  GenieTurnInput,
  PendingGenieAction,
} from "@twiggy/contracts/genie";
import {
  cartOutputSchema,
  challengeErrorSchema,
  menuOutputSchema,
  orderOutputSchema,
  mealSuggestionsOutputSchema,
  usualDishesOutputSchema,
  previewOutputSchema,
  profileOutputSchema,
} from "@twiggy/contracts/mcp";
import type { z } from "zod";
import { combineConstraints, issueMessage } from "../commerce/rules.ts";
import { HttpError } from "../http-error.ts";
import {
  exactDishSelection,
  extractConstraints,
  orderQuantity,
  plainReply,
  quantityEdit,
  recommendationRequest,
  replyDecision,
  requestedIntent,
  safeLabel,
  vagueRequest,
} from "./intent.ts";
import { throwToolError, type Emit, type ToolRun } from "./mcp-client.ts";
import { runModelTurn } from "./model-turn.ts";
import { publicApproval, type Transition } from "./store.ts";

type Cart = z.output<typeof cartOutputSchema>;
type Order = z.output<typeof orderOutputSchema>;
type History = { userText: string; assistantText: string | null }[];

function money(amount: number) {
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function isHinglish(text: string) {
  return /\b(?:bhai|kuch|ke andar|haan|kar do|mangwao|nahi|mera|meri)\b/i.test(
    text,
  );
}

function cartSummary(cart: Cart) {
  if (!cart.items.length) return "Your cart is empty.";
  return (
    cart.items
      .map(
        ({ name, dish_id, quantity, line_total }) =>
          `${quantity} × ${safeLabel(name, dish_id)} (${money(line_total)})`,
      )
      .join(", ") +
    `. Total ${money(cart.total)}. Estimated delivery ${cart.eta_minutes} min.`
  );
}

async function read<T>(
  tools: ToolRun,
  schema: z.ZodType<T>,
  name: string,
  args?: Record<string, unknown>,
) {
  const result = await tools.call(name, args);
  throwToolError(result);
  return schema.parse(result.structuredContent);
}

type Recommendation = z.output<
  typeof mealSuggestionsOutputSchema
>["dishes"][number];

function showRecommendations(
  dishes: Recommendation[],
  reason: "usual" | "meal",
  emit: Emit,
) {
  const safe = dishes.map((dish) => ({
    dish_id: dish.dish_id,
    restaurant_id: dish.restaurant_id,
    price: dish.price,
    eta_minutes: dish.eta_minutes,
    name: safeLabel(dish.name, dish.dish_id),
    restaurant: safeLabel(dish.restaurant, dish.restaurant_id),
  }));
  emit({ type: "options", dishes: safe, recommendation_reason: reason });
  return safe
    .map(
      (dish) =>
        `${dish.name} from ${dish.restaurant} (${money(dish.price)}, ${dish.eta_minutes} min)`,
    )
    .join("; ");
}

function approvalFields() {
  return {
    approvalId: randomUUID(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  };
}

function presentApproval(
  state: Transition,
  pending: PendingGenieAction,
  emit: Emit,
) {
  state.pending = pending;
  if (pending.kind === "place") state.state = "AWAITING_CONFIRMATION";
  else if (pending.kind === "high_value")
    state.state = "AWAITING_HIGH_VALUE_CONFIRMATION";
  else if (pending.kind === "cancel") state.state = "AWAITING_CANCELLATION";
  else state.state = "AWAITING_CART_CHANGE";

  emit({
    type: "approval",
    ...publicApproval(pending),
  });
}

function readyState(state: Transition, cart: Cart) {
  state.pending = null;
  state.state = cart.items.length ? "CART_READY" : "BROWSING";
}

function offerRestaurantSwitch(state: Transition, cart: Cart, emit: Emit) {
  presentApproval(
    state,
    { ...approvalFields(), kind: "clear", cartVersion: cart.cart_version },
    emit,
  );
  return "Your cart already has items from another restaurant. Would you like me to clear it before switching?";
}

async function addSelectedDish(
  selection: NonNullable<ReturnType<typeof exactDishSelection>>,
  tools: ToolRun,
  state: Transition,
  cart: Cart,
  emit: Emit,
) {
  const { dishId, restaurantId, dishName, restaurantName, quantity } =
    selection;
  if (!quantitySchema.safeParse(quantity).success)
    return "Choose a whole quantity between 1 and 99.";
  const menu = await read(tools, menuOutputSchema, "get_menu", {
    ...state.constraints,
    restaurant_id: restaurantId,
    dish_id: dishId,
    include_ineligible: true,
    quantity,
  });
  const dish = menu.dishes.find((candidate) => candidate.dish_id === dishId);
  if (!dish || menu.restaurant.restaurant_id !== restaurantId)
    throw new HttpError(404, "NOT_FOUND", "That dish is not on this menu");
  if (
    (dishName &&
      dishName.toLowerCase() !== safeLabel(dish.name, dishId).toLowerCase()) ||
    (restaurantName &&
      restaurantName.toLowerCase() !==
        safeLabel(menu.restaurant.name, restaurantId).toLowerCase())
  ) {
    throw new HttpError(
      409,
      "SELECTION_MISMATCH",
      "The names and catalogue IDs do not match. Choose the dish again from its menu.",
    );
  }
  if (!dish.eligible) {
    const reason = dish.reasons[0] ?? "DISH_UNAVAILABLE";
    throw new HttpError(409, reason, issueMessage(reason));
  }
  if (cart.restaurant && cart.restaurant.restaurant_id !== restaurantId)
    return offerRestaurantSwitch(state, cart, emit);
  const updated = await read(tools, cartOutputSchema, "add_to_cart", {
    dish_id: dishId,
    restaurant_id: restaurantId,
    quantity,
    constraints: state.constraints,
  });
  readyState(state, updated);
  state.constraints = combineConstraints(
    state.constraints,
    updated.constraints,
  );
  emit({ type: "cart", cart: updated });
  return cartSummary(updated);
}

async function applyNewRestrictions(
  tools: ToolRun,
  cart: Cart,
  constraints: Constraints,
) {
  const existing = combineConstraints({}, cart.constraints);
  const restricted = combineConstraints(existing, constraints);
  if (isDeepStrictEqual(existing, restricted)) return cart;
  return read(tools, cartOutputSchema, "update_cart_constraints", {
    cart_version: cart.cart_version,
    confirm_change: true,
    constraints: restricted,
  });
}

async function showPreview(
  tools: ToolRun,
  state: Transition,
  cart: Cart,
  message: string,
  emit: Emit,
) {
  if (!cart.items.length)
    return "Your cart is empty. What would you like to order?";
  await applyNewRestrictions(tools, cart, state.constraints);
  const preview = await read(tools, previewOutputSchema, "preview_order");
  // Keep the MCP capability in server state. The web client receives a scoped approval reference.
  const {
    confirmation_id,
    expires_at,
    requires_additional_confirmation,
    ...display
  } = preview;
  emit({
    type: "preview",
    cart: display,
    expires_at,
    requires_additional_confirmation,
  });
  presentApproval(
    state,
    {
      kind: "place",
      approvalId: randomUUID(),
      expiresAt: expires_at,
      confirmationId: confirmation_id,
      cartVersion: preview.cart_version,
      total: preview.total,
    },
    emit,
  );
  return `${cartSummary(display)} ${isHinglish(message) ? "Order confirm karna hai?" : "Would you like me to place this simulated order?"}`;
}

async function revokePreview(tools: ToolRun, pending: PendingGenieAction) {
  if (pending.kind !== "place" && pending.kind !== "high_value") return;
  const declined = await tools.call("decline_order_preview", {
    confirmation_id: pending.confirmationId,
  });
  if (
    declined.isError &&
    toolErrorCode(declined.structuredContent) !== "NOT_FOUND"
  )
    throwToolError(declined);
}

function toolErrorCode(value: Record<string, unknown> | undefined) {
  const error = value?.error;
  return error && typeof error === "object" && "code" in error
    ? error.code
    : undefined;
}

function orderSummary(order: Order) {
  return `Order ${order.order_id} is ${order.status.toLowerCase().replaceAll("_", " ")}. Total ${money(order.total)}.`;
}

async function approve(
  tools: ToolRun,
  state: Transition,
  pending: PendingGenieAction,
  cart: Cart,
  emit: Emit,
) {
  readyState(state, cart);
  if (Date.parse(pending.expiresAt) <= Date.now()) {
    await revokePreview(tools, pending);
    return "That approval expired. Ask me to preview the cart or action again.";
  }
  if (pending.kind === "cancel") {
    const order = await read(tools, orderOutputSchema, "cancel_order", {
      order_id: pending.orderId,
    });
    emit({ type: "order", order });
    return orderSummary(order);
  }
  if (cart.cart_version !== pending.cartVersion) {
    await revokePreview(tools, pending);
    return "Your cart changed. Ask me for a fresh preview or cart change before confirming.";
  }
  if (pending.kind === "clear") {
    const cleared = await read(tools, cartOutputSchema, "clear_cart", {
      cart_version: pending.cartVersion,
      confirm_clear: true,
    });
    state.constraints = {};
    emit({ type: "cart", cart: cleared });
    return "I cleared the cart. What would you like to add next?";
  }
  if (pending.kind === "constraints") {
    const revised = await read(
      tools,
      cartOutputSchema,
      "update_cart_constraints",
      {
        cart_version: pending.cartVersion,
        confirm_change: true,
        constraints: pending.constraints,
      },
    );
    state.constraints = revised.constraints;
    emit({ type: "cart", cart: revised });
    return `I updated the cart budget to ${money(pending.constraints.max_total ?? revised.profile_budget)}. ${cartSummary(revised)}`;
  }

  const outcome = await tools.call("place_order", {
    confirmation_id: pending.confirmationId,
    ...(pending.kind === "high_value"
      ? { high_value_confirmation_id: pending.challengeId }
      : {}),
  });
  if (
    outcome.isError &&
    toolErrorCode(outcome.structuredContent) ===
      "ADDITIONAL_CONFIRMATION_REQUIRED" &&
    pending.kind === "place"
  ) {
    const challenge = challengeErrorSchema.parse(outcome.structuredContent);
    presentApproval(
      state,
      {
        kind: "high_value",
        approvalId: randomUUID(),
        expiresAt: challenge.expires_at,
        cartVersion: pending.cartVersion,
        confirmationId: pending.confirmationId,
        challengeId: challenge.high_value_confirmation_id,
        total: challenge.total,
      },
      emit,
    );
    return `The total is ${money(challenge.total)}, above ₹2,000. Please confirm again to place this simulated order.`;
  }
  throwToolError(outcome);
  const order = orderOutputSchema.parse(outcome.structuredContent);
  state.lastOrderId = order.order_id;
  state.state = "ORDERED";
  state.constraints = {};
  emit({ type: "order", order });
  return `Placed your simulated order. ${orderSummary(order)} Estimated delivery ${order.eta_minutes} min.`;
}

function findLine(message: string, cart: Cart) {
  if (cart.items.length === 1) return cart.items[0];
  const normalized = plainReply(message);
  const named = cart.items.filter(
    ({ dish_id, name }) =>
      normalized.includes(dish_id.toLowerCase()) ||
      normalized.includes(name.toLowerCase()),
  );
  return named.length === 1 ? named[0] : undefined;
}

function explicitOrderId(message: string) {
  return message
    .match(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    )?.[0]
    ?.toLowerCase();
}

export async function runGenie(options: {
  model: LanguageModel | undefined;
  tools: ToolRun;
  input: GenieTurnInput;
  userText: string;
  state: Transition;
  history: History;
  signal: AbortSignal;
  emit: Emit;
}) {
  const { model, tools, input, userText, state, history, signal, emit } =
    options;
  const decision = input.decision ?? replyDecision(userText);
  const cart = await read(tools, cartOutputSchema, "view_cart");
  const pending = state.pending;
  if (input.approval_id && input.approval_id !== pending?.approvalId) {
    throw new HttpError(
      409,
      "APPROVAL_CHANGED",
      "That approval is no longer current",
    );
  }

  if (decision === "approve") {
    if (!pending)
      return "There is no approval waiting. Ask me for a fresh checkout preview.";
    return approve(tools, state, pending, cart, emit);
  }
  if (decision === "decline") {
    if (pending) await revokePreview(tools, pending);
    readyState(state, cart);
    return "I left the cart as it is. Tell me what you’d like to do next.";
  }
  if (decision === "uncertain" && pending) {
    if (Date.parse(pending.expiresAt) <= Date.now()) {
      await revokePreview(tools, pending);
      readyState(state, cart);
      return "That approval expired. Ask me for a fresh preview when you’re ready.";
    }
    presentApproval(state, pending, emit);
    return "Would you like to approve the pending action, decline it, or change the cart?";
  }
  if (pending) await revokePreview(tools, pending);
  readyState(state, cart);

  // An exact selection supplies both catalogue IDs and needs no model interpretation.
  const selection = exactDishSelection(userText);
  if (selection) return addSelectedDish(selection, tools, state, cart, emit);

  const intent = requestedIntent(userText);
  if (intent === "track" || intent === "cancel") {
    const orderId = explicitOrderId(userText) ?? state.lastOrderId;
    if (!orderId)
      return "Which order should I look up? Please share its order ID.";
    const order = await read(tools, orderOutputSchema, "track_order", {
      order_id: orderId,
    });
    state.lastOrderId = order.order_id;
    emit({ type: "order", order });
    if (intent === "track" || !order.can_cancel) return orderSummary(order);
    presentApproval(
      state,
      { ...approvalFields(), kind: "cancel", orderId: order.order_id },
      emit,
    );
    return `Would you like me to cancel your order ${order.order_id}?`;
  }

  if (intent === "clear") {
    if (!cart.items.length) return "Your cart is already empty.";
    presentApproval(
      state,
      { ...approvalFields(), kind: "clear", cartVersion: cart.cart_version },
      emit,
    );
    return "Would you like me to clear everything from your cart?";
  }

  const requested = extractConstraints(userText);
  if (intent === "budget") {
    const budget = requested.max_total;
    if (budget === undefined) return "What total budget would you like to use?";
    if (budget > cart.profile_budget) {
      return `That exceeds your ${money(cart.profile_budget)} profile budget. You can change your default budget in your profile before requesting a higher cart limit.`;
    }
    const constraints = {
      ...combineConstraints(cart.constraints, state.constraints),
      max_total: budget,
      max_total_exclusive: requested.max_total_exclusive,
    };
    presentApproval(
      state,
      {
        ...approvalFields(),
        kind: "constraints",
        cartVersion: cart.cart_version,
        constraints,
      },
      emit,
    );
    return `Would you like to change this cart’s total budget to ${money(budget)}?`;
  }

  state.constraints = combineConstraints(state.constraints, requested);
  if (intent === "preview")
    return showPreview(tools, state, cart, userText, emit);

  const recommendation = recommendationRequest(userText);
  if (recommendation?.kind === "usual") {
    const usual = await read(
      tools,
      usualDishesOutputSchema,
      "get_usual_dishes",
      {
        restaurant: recommendation.restaurant,
        constraints: state.constraints,
      },
    );
    if (!usual.has_delivered_orders)
      return "You don’t have any delivered orders yet. I can help you find something new.";
    if (!usual.dishes.length)
      return "I couldn’t find a usual dish that fits your current preferences, budget and availability.";
    const list = showRecommendations(usual.dishes, "usual", emit);
    return `Based on the frequency and recency of your delivered orders: ${list}. Pick one if you’d like to add it.`;
  }
  if (recommendation?.kind === "meal") {
    const result = await read(
      tools,
      mealSuggestionsOutputSchema,
      "suggest_meal",
      {
        meal: recommendation.meal,
        time_zone: input.time_zone,
        constraints: state.constraints,
      },
    );
    const basis = recommendation.meal
      ? `For ${result.meal}`
      : `It’s ${String(result.local_hour).padStart(2, "0")}:00–${String(result.local_hour).padStart(2, "0")}:59 in ${result.time_zone}, so I looked for ${result.meal} dishes`;
    if (!result.dishes.length)
      return `${basis}. I found no options that meet your current preferences and limits.`;
    const list = showRecommendations(result.dishes, "meal", emit);
    return `${basis}. These fit your current preferences and limits: ${list}.`;
  }

  const quantity = quantityEdit(userText);
  if (quantity !== undefined || intent === "remove") {
    const item = findLine(userText, cart);
    if (!cart.items.length)
      return "Your cart is empty. Which dish would you like to add?";
    if (!item) return "Which cart item should I change?";
    if (quantity !== undefined && (quantity < 1 || quantity > 99))
      return "What quantity from 1 to 99 should I use?";
    if (intent !== "remove")
      await applyNewRestrictions(tools, cart, state.constraints);
    const updated =
      intent === "remove"
        ? await read(tools, cartOutputSchema, "remove_from_cart", {
            dish_id: item.dish_id,
          })
        : await read(tools, cartOutputSchema, "update_cart_item", {
            dish_id: item.dish_id,
            quantity,
          });
    readyState(state, updated);
    emit({ type: "cart", cart: updated });
    return updated.items.length &&
      pending &&
      ["place", "high_value"].includes(pending.kind)
      ? showPreview(tools, state, updated, userText, emit)
      : cartSummary(updated);
  }
  if (vagueRequest(userText))
    return isHinglish(userText)
      ? "Aap kis cuisine ya type ka khana chahenge?"
      : "What kind of food are you in the mood for?";
  const swapFrom = intent === "swap" ? findLine(userText, cart) : undefined;
  if (intent === "swap" && !swapFrom)
    return cart.items.length
      ? "Which cart item should I replace?"
      : "Your cart is empty. Which dish would you like to add?";
  if (
    /\b(?:reorder|repeat my (?:last|previous) order)\b/i.test(userText) &&
    !state.lastOrderId
  ) {
    return "Which previous order would you like to repeat? Please share its order ID or dish.";
  }

  const requestedQuantity =
    intent === "order" || intent === "add"
      ? orderQuantity(userText)
      : undefined;
  if (
    requestedQuantity !== undefined &&
    (!Number.isInteger(requestedQuantity) ||
      requestedQuantity < 1 ||
      requestedQuantity > 99)
  ) {
    return "Choose a whole quantity between 1 and 99.";
  }

  if (!model)
    throw new HttpError(
      503,
      "MODEL_UNAVAILABLE",
      "Genie’s model provider is not configured",
    );
  const profile = await read(tools, profileOutputSchema, "get_profile");
  let prompt = userText;
  if (
    /\b(?:reorder|repeat my (?:last|previous) order)\b/i.test(userText) &&
    state.lastOrderId
  ) {
    const order = await read(tools, orderOutputSchema, "track_order", {
      order_id: state.lastOrderId,
    });
    const previous = order.items.map(({ name, dish_id, quantity }) => ({
      name: safeLabel(name, dish_id),
      dish_id,
      quantity,
    }));
    prompt += `\nPrior order items for this reorder: ${JSON.stringify(previous)}`;
  }
  const generated = await runModelTurn({
    model,
    tools,
    message: prompt,
    referenceText: userText,
    constraints: state.constraints,
    cart,
    profile,
    history,
    signal,
    emit,
    swapFrom,
    lessSpicy: /\b(?:less spicy|milder|kam teekha|kam spicy)\b/i.test(userText),
    mode: intent,
    quantity: requestedQuantity,
  });

  if (generated.modelInterrupted)
    emit({
      type: "error",
      code: generated.modelInterrupted.code,
      message: generated.modelInterrupted.message,
    });
  if (generated.changed) {
    readyState(state, generated.changed);
    state.constraints = combineConstraints(
      state.constraints,
      generated.changed.constraints,
    );
    emit({ type: "cart", cart: generated.changed });
    if (
      intent === "order" ||
      (intent === "swap" &&
        pending &&
        ["place", "high_value"].includes(pending.kind))
    ) {
      return showPreview(tools, state, generated.changed, userText, emit);
    }
    return cartSummary(generated.changed);
  }
  if (
    generated.failure?.code === "RESTAURANT_SWITCH_REQUIRED" &&
    cart.items.length
  )
    return offerRestaurantSwitch(state, cart, emit);
  if (generated.options.length) {
    const options = generated.options.slice(0, 3);
    emit({
      type: "options",
      dishes: options,
      ...(generated.alternatives && {
        alternative_reason: "NO_EXACT_CATALOGUE_MATCH",
      }),
    });
    const list = options
      .map(
        (dish) =>
          `${dish.name} from ${dish.restaurant} (${money(dish.price)}, ${dish.eta_minutes} min)`,
      )
      .join("; ");
    if (generated.alternatives)
      return `I couldn’t find an exact match. These are available alternatives: ${list}. Would you like one of these?`;
    return `I found ${list}. ${intent === "browse" ? "Would you like one of these?" : "Which option should I use?"}`;
  }
  if (generated.failure) {
    const { code } = generated.failure;
    const message = generated.failure.message;
    emit({ type: "error", code, message });
    return `${message} Would you like me to look for safe alternatives?`;
  }
  if (generated.searched)
    return "I found no matches for those restrictions. Would you like to change a preference or try another dish?";
  // A model question can clarify intent. Transaction claims, IDs, and amounts only come from verified tool results.
  const text = generated.text.trim();
  const question = text.match(/^[^.!?\n]{1,220}\?$/)?.[0];
  if (
    question &&
    !/[<>₹$]|\b(?:R\d{3}|D\d{4}|placed|charged|cancelled|delivered|paid)\b/i.test(
      question,
    )
  )
    return question;
  return intent === "swap"
    ? "What kind of eligible replacement would you prefer?"
    : "What dish or cuisine would you like, and do you have a budget or delivery time in mind?";
}

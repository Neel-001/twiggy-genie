import { z } from "zod";
import {
  allergenSchema,
  allergensSchema,
  citySchema,
  dietSchema,
} from "./index.ts";
import {
  confirmationIdSchema,
  constraintsSchema,
  dishIdSchema,
  mealSchema,
  orderIdSchema,
  quantitySchema,
  restaurantIdSchema,
} from "./commerce.ts";

const money = z.number().nonnegative();
const minutes = z.number().int().nonnegative();
const rating = z.number().min(0).max(5);
const spice = z.number().int().min(0).max(5);
const vegType = z.enum(["veg", "egg", "nonveg"]);
const statuses = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
const reason = z.string().regex(/^[A-Z_]+$/);
const timestamp = z.iso.datetime();

const restaurant = z.strictObject({
  restaurant_id: restaurantIdSchema,
  name: z.string(),
  city: citySchema,
  cuisine: z.string(),
  rating,
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dish = z.strictObject({
  dish_id: dishIdSchema,
  name: z.string(),
  veg_type: vegType,
  jain_friendly: z.boolean(),
  spice_level: spice,
  listed_allergens: z.array(allergenSchema).nullable(),
  price: money,
  prep_minutes: minutes,
  eta_minutes: minutes,
  rating,
  eligible: z.boolean(),
  reasons: z.array(reason),
});

const pagination = z.strictObject({
  page: z.number().int().positive(),
  limit: z.number().int().min(1).max(25),
  total: z.number().int().nonnegative(),
  has_more: z.boolean(),
});

export const searchOutputSchema = z.strictObject({
  restaurants: z
    .array(
      restaurant.extend({
        matching_dishes: z.array(dish).max(3),
        matching_count: z.number().int().positive(),
      }),
    )
    .max(25),
  pagination,
});

export const menuOutputSchema = z.strictObject({
  restaurant,
  dishes: z.array(dish).max(25),
  pagination,
});

const pricedLine = z.strictObject({
  dish_id: dishIdSchema,
  name: z.string(),
  quantity: quantitySchema,
  unit_price: money,
  line_total: money,
  veg_type: vegType,
  jain_friendly: z.boolean(),
  listed_allergens: allergensSchema,
});

const cartLine = pricedLine.extend({
  listed_allergens: pricedLine.shape.listed_allergens.nullable(),
  spice_level: spice,
  prep_minutes: minutes,
  eta_minutes: minutes,
});

export const cartOutputSchema = z.strictObject({
  cart_id: z.uuid(),
  cart_version: z.number().int().positive(),
  restaurant: restaurant.nullable(),
  constraints: constraintsSchema.safeExtend({
    exclude_allergens: allergensSchema.optional(),
  }),
  items: z.array(cartLine),
  subtotal: money,
  fees: z.literal(0),
  total: money,
  profile_budget: money,
  remaining_budget: money,
  eta_minutes: minutes.nullable(),
  validation_issues: z.array(
    z.strictObject({ code: reason, dish_id: dishIdSchema.optional() }),
  ),
});

export const previewOutputSchema = cartOutputSchema.extend({
  confirmation_id: confirmationIdSchema,
  expires_at: timestamp,
  requires_additional_confirmation: z.boolean(),
});

export const orderOutputSchema = z.strictObject({
  order_id: orderIdSchema,
  restaurant_id: restaurantIdSchema,
  status: statuses,
  total: money,
  fees: z.literal(0),
  eta_minutes: minutes,
  simulated: z.literal(true),
  can_cancel: z.boolean(),
  items: z.array(pricedLine),
  timeline: z.array(
    z.strictObject({ status: statuses, occurred_at: timestamp }),
  ),
});

export const profileOutputSchema = z.strictObject({
  city: citySchema,
  diet: dietSchema,
  allergens: allergensSchema,
  budget: money,
});

export const declineOutputSchema = z.strictObject({
  declined: z.literal(true),
});
export const toolErrorSchema = z.strictObject({
  error: z.strictObject({ code: reason, message: z.string() }),
});
export const challengeErrorSchema = toolErrorSchema.extend({
  error: toolErrorSchema.shape.error.extend({
    code: z.literal("ADDITIONAL_CONFIRMATION_REQUIRED"),
  }),
  high_value_confirmation_id: confirmationIdSchema,
  expires_at: timestamp,
  total: money,
});

const recommendation = dish
  .pick({
    dish_id: true,
    name: true,
    price: true,
    eta_minutes: true,
  })
  .extend({ restaurant_id: restaurantIdSchema, restaurant: z.string() });

export const mealSuggestionsOutputSchema = z.strictObject({
  meal: mealSchema,
  time_zone: z.string(),
  local_hour: z.number().int().min(0).max(23),
  dishes: z.array(recommendation).max(3),
});

export const usualDishesOutputSchema = z.strictObject({
  has_delivered_orders: z.boolean(),
  dishes: z
    .array(
      recommendation.extend({ delivered_count: z.number().int().positive() }),
    )
    .max(3),
});

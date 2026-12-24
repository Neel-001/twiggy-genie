import { z } from "zod";
import {
  dietSchema,
  evalProfileSchema,
  normalizedAllergensSchema,
  normalizedCitySchema,
} from "./index.ts";

export const restaurantIdSchema = z.string().regex(/^R[0-9]{3}$/);
export const dishIdSchema = z.string().regex(/^D[0-9]{4}$/);
export const orderIdSchema = z.uuid();
export const confirmationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const quantitySchema = z.number().int().min(1).max(99);
const rupees = evalProfileSchema.shape.budget;
const spice = z.number().int().min(0).max(5);
const rating = z.number().min(0).max(5);

const constraintFields = {
  diet: dietSchema.optional(),
  exclude_allergens: normalizedAllergensSchema.optional(),
  max_total: rupees.optional(),
  max_total_exclusive: z.boolean().optional(),
  max_price: rupees.optional(),
  max_eta_minutes: z.number().int().min(0).max(1440).optional(),
  spice_min: spice.optional(),
  spice_max: spice.optional(),
};

function validateConstraintRange(value: {
  spice_min?: number;
  spice_max?: number;
  max_total?: number;
  max_total_exclusive?: boolean;
}) {
  return (
    (value.spice_min ?? 0) <= (value.spice_max ?? 5) &&
    (!value.max_total_exclusive || value.max_total !== undefined)
  );
}

export const constraintsSchema = z
  .strictObject(constraintFields)
  .refine(validateConstraintRange, {
    message: "Invalid spice range or exclusive budget without max_total",
  });

export const pageSchema = z.strictObject({
  limit: z.number().int().min(1).max(25).default(10),
  page: z.number().int().min(1).max(100).default(1),
});

export const catalogueFiltersSchema = pageSchema.extend({
  ...constraintFields,
  city: normalizedCitySchema.optional(),
  query: z.string().trim().min(1).max(120).optional(),
  cuisine: z.string().trim().min(1).max(50).optional(),
  min_rating: rating.optional(),
  min_dish_rating: rating.optional(),
  quantity: quantitySchema.default(1),
});

export const searchSchema = catalogueFiltersSchema.refine(
  validateConstraintRange,
);
export const menuSchema = catalogueFiltersSchema
  .extend({
    include_ineligible: z.boolean().default(false),
  })
  .refine(validateConstraintRange);

export const mcpMenuInputSchema = menuSchema.safeExtend({
  restaurant_id: restaurantIdSchema,
  dish_id: dishIdSchema.optional(),
});
export const addItemSchema = z.strictObject({
  dish_id: dishIdSchema,
  restaurant_id: restaurantIdSchema.optional(),
  quantity: quantitySchema.default(1),
  constraints: constraintsSchema.optional(),
});
export const setItemSchema = z.strictObject({ quantity: quantitySchema });
export const swapItemSchema = z
  .strictObject({
    from_dish_id: dishIdSchema,
    to_dish_id: dishIdSchema,
  })
  .refine((value) => value.from_dish_id !== value.to_dish_id);
export const cartVersionSchema = z.number().int().min(1).max(2147483647);
export const clearCartSchema = z.strictObject({
  confirm_clear: z.literal(true),
  cart_version: cartVersionSchema,
});
export const replaceConstraintsSchema = z.strictObject({
  confirm_change: z.literal(true),
  cart_version: cartVersionSchema,
  constraints: constraintsSchema,
});
export const declineSchema = z.strictObject({
  confirmation_id: confirmationIdSchema,
});
export const placeOrderSchema = declineSchema.extend({
  high_value_confirmation_id: confirmationIdSchema.optional(),
});

export type Constraints = z.infer<typeof constraintsSchema>;
export type SearchFilters = z.infer<typeof searchSchema>;
export type MenuFilters = z.infer<typeof menuSchema>;

export const mealSchema = z.enum(["breakfast", "lunch", "dinner"]);

export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_.+-]+)*$/)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en-IN", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, "Use an IANA time zone");

export const mealSuggestionsInputSchema = z.strictObject({
  time_zone: timeZoneSchema.default("Asia/Kolkata"),
  meal: mealSchema.optional(),
  constraints: constraintsSchema.optional(),
});

export const usualDishesInputSchema = z.strictObject({
  restaurant: z.string().trim().min(1).max(100).optional(),
  constraints: constraintsSchema.optional(),
});

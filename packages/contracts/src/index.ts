import { z } from "zod";

export const dietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export const allergenSchema = z.enum([
  "peanut",
  "dairy",
  "gluten",
  "soy",
  "tree_nut",
  "egg",
  "shellfish",
]);
export const citySchema = z.enum([
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
]);

export type Diet = z.infer<typeof dietSchema>;
export type Allergen = z.infer<typeof allergenSchema>;
export type City = z.infer<typeof citySchema>;

export const EVAL_TOKEN_PATH = "/api/eval/token";
export const MCP_PATH = "/mcp";
export const REQUIRED_MCP_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export const allergensSchema = z
  .array(allergenSchema)
  .max(allergenSchema.options.length)
  .refine(
    (labels) => new Set(labels).size === labels.length,
    "Duplicate allergen",
  );

export const evalProfileSchema = z.strictObject({
  diet: dietSchema,
  allergens: allergensSchema,
  city: citySchema,
  budget: z.number().min(0).max(100_000).multipleOf(0.01),
});

export const evalTokenResponseSchema = z.strictObject({
  token: z.string().min(1),
});

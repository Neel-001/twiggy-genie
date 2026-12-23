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

const citiesByAlias = new Map<string, City>(
  citySchema.options.map((city) => [city.toLowerCase(), city]),
);
citiesByAlias.set("bangalore", "Bengaluru");

export const normalizedCitySchema = z
  .string()
  .max(32)
  .transform((value) => citiesByAlias.get(value.trim().toLowerCase()) ?? value)
  .pipe(citySchema);

const allergenAliases = new Map<string, Allergen>([
  ["peanuts", "peanut"],
  ["tree nuts", "tree_nut"],
  ["tree nut", "tree_nut"],
  ["tree_nuts", "tree_nut"],
  ["eggs", "egg"],
  ["soya", "soy"],
]);

export const normalizedAllergensSchema = z
  .array(
    z
      .string()
      .max(32)
      .transform((value) => {
        const key = value
          .trim()
          .toLowerCase()
          .replaceAll("-", " ")
          .replace(/\s+/g, " ");
        return allergenAliases.get(key) ?? key;
      })
      .pipe(allergenSchema),
  )
  .max(14)
  .transform((values) => [...new Set(values)].sort());

export const DEFAULT_BUDGET_RUPEES = 500;

export const evalTokenRequestSchema = evalProfileSchema.extend({
  city: normalizedCitySchema,
  allergens: normalizedAllergensSchema,
  budget: evalProfileSchema.shape.budget.default(DEFAULT_BUDGET_RUPEES),
});

const optionalDisplayName = z.string().trim().min(1).max(100).nullable();
const optionalAddress = z.string().trim().min(1).max(300).nullable();
const optionalLatitude = z.number().min(-90).max(90).nullable();
const optionalLongitude = z.number().min(-180).max(180).nullable();

const profileFields = evalTokenRequestSchema.extend({
  display_name: optionalDisplayName.optional(),
  address: optionalAddress.optional(),
  latitude: optionalLatitude.optional(),
  longitude: optionalLongitude.optional(),
});

function hasCoordinatePair(profile: {
  latitude?: number | null;
  longitude?: number | null;
}) {
  return (
    (profile.latitude === undefined && profile.longitude === undefined) ||
    (profile.latitude === null && profile.longitude === null) ||
    (typeof profile.latitude === "number" &&
      typeof profile.longitude === "number")
  );
}

export const signupProfileSchema = profileFields
  .extend({
    address: optionalAddress.unwrap(),
  })
  .refine(hasCoordinatePair, {
    message: "Provide both latitude and longitude",
    path: ["latitude"],
  });

export const profilePatchSchema = profileFields
  .extend({
    // PATCH must never supply an omitted budget through the creation default.
    budget: evalProfileSchema.shape.budget,
    address: optionalAddress.unwrap(),
  })
  .partial()
  .refine(hasCoordinatePair, {
    message: "Provide both latitude and longitude",
    path: ["latitude"],
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Profile patch must include a field",
  );

export type SignupProfile = z.infer<typeof signupProfileSchema>;
export type ProfilePatch = z.infer<typeof profilePatchSchema>;

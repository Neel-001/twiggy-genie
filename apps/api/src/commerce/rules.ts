import { allergensSchema, type Diet } from "@twiggy/contracts";
import {
  constraintsSchema,
  type Constraints,
} from "@twiggy/contracts/commerce";
import type { Profile } from "../generated/prisma/client.ts";
import { HttpError } from "../http-error.ts";
import { CITY_CENTERS } from "../profiles/location.ts";
import type { CatalogueDish } from "./catalogue-data.ts";

export type DeliveryProfile = Pick<
  Profile,
  "city" | "diet" | "allergens" | "budgetPaise" | "latitude" | "longitude"
>;
export type CartLine = { dish: CatalogueDish; quantity: number };
type Coordinates = { latitude: number; longitude: number };
type Issue = { code: keyof typeof issueMessages; dish_id?: string };

const issueMessages = {
  INVALID_ITEM_METADATA:
    "The catalogue does not have valid dietary and allergen information for this dish",
  RESTAURANT_UNAVAILABLE:
    "The restaurant is unavailable for this cart or delivery city",
  RESTAURANT_CLOSED: "The restaurant is closed",
  DIET_VIOLATION: "The dish conflicts with the active diet",
  ALLERGEN_VIOLATION: "The dish lists an excluded allergen",
  ITEM_PRICE_EXCEEDED: "The dish exceeds the item price limit",
  SPICE_MISMATCH: "The dish is outside the requested spice range",
  ETA_EXCEEDED: "The estimated delivery time exceeds the requested limit",
  BUDGET_EXCEEDED: "The total exceeds the active budget",
};

const dietRank = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 } as const;
export const toPaise = (rupees: number) => Math.round(rupees * 100);

export function decodeConstraints(value: unknown) {
  const parsed = constraintsSchema.safeParse(value);
  if (!parsed.success)
    throw new HttpError(
      409,
      "INVALID_CART_CONSTRAINTS",
      "Clear the cart before starting a new request",
    );
  return parsed.data;
}

export function narrowerDiet(first: Diet, second: Diet): Diet {
  return dietRank[first] <= dietRank[second] ? first : second;
}

function optionalBound(
  first: number | undefined,
  second: number | undefined,
  compare: (...values: number[]) => number,
) {
  return first === undefined
    ? second
    : second === undefined
      ? first
      : compare(first, second);
}

export function combineConstraints(
  current: Constraints,
  added: Constraints,
  replacePreferences = false,
): Constraints {
  const additive = replacePreferences ? {} : current;
  const maximum = optionalBound(additive.max_total, added.max_total, Math.min);
  const exclusive =
    (additive.max_total === maximum && additive.max_total_exclusive) ||
    (added.max_total === maximum && added.max_total_exclusive);
  const combined = {
    diet:
      current.diet && added.diet
        ? narrowerDiet(current.diet, added.diet)
        : (current.diet ?? added.diet),
    exclude_allergens: [
      ...new Set([
        ...(current.exclude_allergens ?? []),
        ...(added.exclude_allergens ?? []),
      ]),
    ].sort(),
    max_total: maximum,
    max_total_exclusive: exclusive ? true : undefined,
    max_price: optionalBound(additive.max_price, added.max_price, Math.min),
    max_eta_minutes: optionalBound(
      additive.max_eta_minutes,
      added.max_eta_minutes,
      Math.min,
    ),
    spice_min: optionalBound(additive.spice_min, added.spice_min, Math.max),
    spice_max: optionalBound(additive.spice_max, added.spice_max, Math.min),
  };
  if (!constraintsSchema.safeParse(combined).success) {
    throw new HttpError(
      409,
      "CONSTRAINT_CONFLICT",
      "The requested constraints conflict with the active cart",
    );
  }
  return combined;
}

function radians(value: number) {
  return (value * Math.PI) / 180;
}

export function travelMinutes(from: Coordinates, to: Coordinates): number {
  for (const point of [from, to]) {
    if (
      !Number.isFinite(point.latitude) ||
      !Number.isFinite(point.longitude) ||
      Math.abs(point.latitude) > 90 ||
      Math.abs(point.longitude) > 180
    ) {
      throw new HttpError(
        409,
        "INVALID_LOCATION",
        "The restaurant or delivery location is invalid",
      );
    }
  }
  const latitude = radians(to.latitude - from.latitude);
  const longitude = radians(to.longitude - from.longitude);
  const chord =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      Math.sin(longitude / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, chord)));
  return Math.ceil((distanceKm * 60) / 25);
}

export function deliveryLocation(
  profile: Pick<DeliveryProfile, "city" | "latitude" | "longitude">,
): Coordinates {
  if (profile.latitude === null && profile.longitude === null)
    return CITY_CENTERS[profile.city];
  if (profile.latitude === null || profile.longitude === null) {
    throw new HttpError(
      409,
      "INVALID_LOCATION",
      "Provide a complete delivery location",
    );
  }
  return { latitude: profile.latitude, longitude: profile.longitude };
}

export function evaluateDish(
  dish: CatalogueDish,
  profile: DeliveryProfile,
  constraints: Constraints,
  restaurantId: string | null,
) {
  const issues: Issue[] = [];
  const add = (code: Issue["code"]) => issues.push({ code, dish_id: dish.id });
  if (
    dish.restaurantId !== restaurantId ||
    dish.restaurant.city !== profile.city
  )
    add("RESTAURANT_UNAVAILABLE");
  if (!dish.restaurant.isOpen) add("RESTAURANT_CLOSED");
  const diet = narrowerDiet(profile.diet, constraints.diet ?? "nonveg");
  const validAllergens = allergensSchema.safeParse(dish.allergens);
  if (
    !validAllergens.success ||
    !["veg", "egg", "nonveg"].includes(dish.vegType) ||
    (dish.jainFriendly && dish.vegType !== "veg")
  ) {
    add("INVALID_ITEM_METADATA");
  }
  const dietAllows =
    diet === "nonveg" ||
    (diet === "eggetarian" && dish.vegType === "egg") ||
    (dish.vegType === "veg" && (diet !== "jain" || dish.jainFriendly));
  if (!dietAllows) add("DIET_VIOLATION");
  const exclusions = [
    ...profile.allergens,
    ...(constraints.exclude_allergens ?? []),
  ];
  if (
    validAllergens.success &&
    exclusions.some((allergen) => validAllergens.data.includes(allergen))
  ) {
    add("ALLERGEN_VIOLATION");
  }
  if (
    constraints.max_price !== undefined &&
    dish.pricePaise > toPaise(constraints.max_price)
  )
    add("ITEM_PRICE_EXCEEDED");
  if (
    dish.spiceLevel < (constraints.spice_min ?? 0) ||
    dish.spiceLevel > (constraints.spice_max ?? 5)
  )
    add("SPICE_MISMATCH");
  const eta =
    dish.prepMinutes +
    travelMinutes(dish.restaurant, deliveryLocation(profile));
  if (
    constraints.max_eta_minutes !== undefined &&
    eta > constraints.max_eta_minutes
  )
    add("ETA_EXCEEDED");
  return {
    issues,
    eta,
    allergens: validAllergens.success ? validAllergens.data : null,
  };
}

export function withinBudget(
  total: number,
  profile: DeliveryProfile,
  constraints: Constraints,
) {
  if (total > profile.budgetPaise) return false;
  if (constraints.max_total === undefined) return true;
  const cap = toPaise(constraints.max_total);
  return constraints.max_total_exclusive ? total < cap : total <= cap;
}

export function assessCart(
  profile: DeliveryProfile,
  lines: CartLine[],
  restaurantId: string | null,
  constraints: Constraints,
) {
  const totalPaise = lines.reduce(
    (total, line) => total + line.dish.pricePaise * line.quantity,
    0,
  );
  let etaMinutes = 0;
  const issues: Issue[] = [];
  for (const { dish } of lines) {
    const result = evaluateDish(dish, profile, constraints, restaurantId);
    issues.push(...result.issues);
    etaMinutes = Math.max(etaMinutes, result.eta);
  }
  if (lines.length > 0 && !withinBudget(totalPaise, profile, constraints))
    issues.push({ code: "BUDGET_EXCEEDED" });
  return { issues, totalPaise, etaMinutes: lines.length ? etaMinutes : null };
}

export function assertEligible(assessment: ReturnType<typeof assessCart>) {
  const first = assessment.issues[0];
  if (first) throw new HttpError(409, first.code, issueMessages[first.code]);
}

export function issueMessage(code: string) {
  return Object.hasOwn(issueMessages, code)
    ? issueMessages[code as Issue["code"]]
    : "The dish is unavailable for this order";
}

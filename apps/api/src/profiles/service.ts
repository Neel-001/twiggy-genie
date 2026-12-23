import type { ProfilePatch } from "@twiggy/contracts";
import type { Database } from "../db.ts";
import type { Profile } from "../generated/prisma/client.ts";
import { CITY_CENTERS } from "./location.ts";

export function profileView(profile: Profile) {
  const { latitude, longitude } = profile;
  const deliveryLocation =
    latitude === null || longitude === null
      ? { ...CITY_CENTERS[profile.city], source: "city_center" }
      : { latitude, longitude, source: "profile" };

  return {
    display_name: profile.displayName,
    city: profile.city,
    address: profile.address,
    latitude,
    longitude,
    diet: profile.diet,
    allergens: profile.allergens,
    budget: profile.budgetPaise / 100,
    delivery_location: deliveryLocation,
  };
}

export function getProfile(db: Database, userId: string) {
  return db.profile.findUniqueOrThrow({ where: { userId } });
}

type ProfileSafety = Pick<
  Profile,
  "city" | "diet" | "allergens" | "budgetPaise"
>;

interface CartLine {
  quantity: number;
  dish: {
    id: string;
    restaurantId: string;
    vegType: "veg" | "egg" | "nonveg";
    jainFriendly: boolean;
    allergens: readonly string[];
    pricePaise: number;
    restaurant: { isOpen: boolean; city: Profile["city"] };
  };
}

export function profileCartIssues(
  profile: ProfileSafety,
  lines: CartLine[],
  restaurantId: string | null,
) {
  const issues: { code: string; dish_id?: string }[] = [];
  let total = 0;
  for (const { dish, quantity } of lines) {
    total += dish.pricePaise * quantity;
    const add = (code: string) => issues.push({ code, dish_id: dish.id });
    if (
      dish.restaurantId !== restaurantId ||
      dish.restaurant.city !== profile.city
    ) {
      add("RESTAURANT_UNAVAILABLE");
    }
    if (!dish.restaurant.isOpen) add("RESTAURANT_CLOSED");
    const dietAllows =
      profile.diet === "nonveg" ||
      (profile.diet === "eggetarian" && dish.vegType !== "nonveg") ||
      (dish.vegType === "veg" &&
        (profile.diet !== "jain" || dish.jainFriendly));
    if (!dietAllows) add("DIET_VIOLATION");
    if (
      profile.allergens.some((allergen) => dish.allergens.includes(allergen))
    ) {
      add("ALLERGEN_VIOLATION");
    }
  }
  if (total > profile.budgetPaise) issues.push({ code: "BUDGET_EXCEEDED" });
  return issues;
}

export async function updateProfile(
  db: Database,
  userId: string,
  patch: ProfilePatch,
) {
  return db.$transaction(async (tx) => {
    // Serialize profile and cart-affecting writes on the owner's stable row.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const current = await tx.profile.findUniqueOrThrow({ where: { userId } });
    const city = patch.city ?? current.city;
    const address = patch.address ?? current.address;
    const locationChanged =
      city !== current.city || address !== current.address;
    const latitude =
      patch.latitude !== undefined
        ? patch.latitude
        : locationChanged
          ? null
          : current.latitude;
    const longitude =
      patch.longitude !== undefined
        ? patch.longitude
        : locationChanged
          ? null
          : current.longitude;
    const diet = patch.diet ?? current.diet;
    const allergens = patch.allergens ?? current.allergens;
    const budgetPaise =
      patch.budget === undefined
        ? current.budgetPaise
        : Math.round(patch.budget * 100);
    const safetyChanged =
      locationChanged ||
      latitude !== current.latitude ||
      longitude !== current.longitude ||
      diet !== current.diet ||
      budgetPaise !== current.budgetPaise ||
      allergens.length !== current.allergens.length ||
      allergens.some((value) => !current.allergens.includes(value));
    const updated = await tx.profile.update({
      where: { userId },
      data: {
        displayName:
          patch.display_name === undefined
            ? current.displayName
            : patch.display_name,
        city,
        address,
        latitude,
        longitude,
        diet,
        allergens,
        budgetPaise,
        consentVersion: safetyChanged ? { increment: 1 } : undefined,
      },
    });
    if (safetyChanged) {
      const cart = await tx.cart.findUniqueOrThrow({
        where: { userId },
        include: {
          items: {
            orderBy: { dishId: "asc" },
            include: { dish: { include: { restaurant: true } } },
          },
        },
      });
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          version: { increment: 1 },
          validationIssues: profileCartIssues(
            updated,
            cart.items,
            cart.restaurantId,
          ),
        },
      });
      await tx.confirmation.updateMany({
        where: {
          userId,
          invalidatedAt: null,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { invalidatedAt: new Date() },
      });
    }
    return updated;
  });
}

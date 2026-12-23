import type { ProfilePatch } from "@twiggy/contracts";
import type { Database } from "../db.ts";
import type { Profile } from "../generated/prisma/client.ts";
import { assessCart, decodeConstraints } from "../commerce/rules.ts";
import { dishSelect } from "../commerce/catalogue-data.ts";
import { invalidatePreviews, withOwner } from "../commerce/transactions.ts";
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

export async function updateProfile(
  db: Database,
  userId: string,
  patch: ProfilePatch,
) {
  return withOwner(db, userId, async (tx) => {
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
            include: { dish: { select: dishSelect } },
          },
        },
      });
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          version: { increment: 1 },
          validationIssues: assessCart(
            updated,
            cart.items,
            cart.restaurantId,
            decodeConstraints(cart.constraints),
          ).issues,
        },
      });
      await invalidatePreviews(tx, userId);
    }
    return updated;
  });
}

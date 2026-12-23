import type { Prisma } from "../generated/prisma/client.ts";

export const restaurantSelect = {
  id: true,
  name: true,
  city: true,
  cuisine: true,
  latitude: true,
  longitude: true,
  rating: true,
  openHours: true,
  isOpen: true,
  priceBand: true,
} satisfies Prisma.RestaurantSelect;

export const dishSelect = {
  id: true,
  name: true,
  restaurantId: true,
  vegType: true,
  jainFriendly: true,
  spiceLevel: true,
  allergens: true,
  pricePaise: true,
  prepMinutes: true,
  rating: true,
  restaurant: { select: restaurantSelect },
} satisfies Prisma.DishSelect;

export type CatalogueRestaurant = Prisma.RestaurantGetPayload<{
  select: typeof restaurantSelect;
}>;
export type CatalogueDish = Prisma.DishGetPayload<{
  select: typeof dishSelect;
}>;

export function restaurantView(restaurant: CatalogueRestaurant) {
  return {
    restaurant_id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    open_hours: restaurant.openHours,
    is_open: restaurant.isOpen,
    price_band: restaurant.priceBand,
  };
}

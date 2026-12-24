import {
  searchSchema,
  type mealSuggestionsInputSchema,
  type usualDishesInputSchema,
  type MenuFilters,
  type SearchFilters,
} from "@twiggy/contracts/commerce";
import type { z } from "zod";
import type { Database } from "../db.ts";
import { HttpError } from "../http-error.ts";
import {
  dishSelect,
  restaurantSelect,
  restaurantView,
  type CatalogueDish,
  type CatalogueRestaurant,
} from "./catalogue-data.ts";
import {
  combineConstraints,
  decodeConstraints,
  evaluateDish,
  withinBudget,
  type DeliveryProfile,
} from "./rules.ts";

async function searchContext(
  db: Database,
  userId: string,
  filters: SearchFilters,
) {
  const [profile, cart] = await db.$transaction(
    [
      db.profile.findUniqueOrThrow({ where: { userId } }),
      db.cart.findUniqueOrThrow({
        where: { userId },
        select: { constraints: true },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  if (filters.city && filters.city !== profile.city) {
    throw new HttpError(
      409,
      "CITY_MISMATCH",
      "Search city must match the delivery profile",
    );
  }
  const {
    diet,
    exclude_allergens,
    max_total,
    max_total_exclusive,
    max_price,
    max_eta_minutes,
    spice_min,
    spice_max,
  } = filters;
  const constraints = combineConstraints(decodeConstraints(cart.constraints), {
    diet,
    exclude_allergens,
    max_total,
    max_total_exclusive,
    max_price,
    max_eta_minutes,
    spice_min,
    spice_max,
  });
  return { profile, constraints };
}

function normalized(value: string) {
  return value.toLowerCase();
}

function matchQuality(dish: CatalogueDish, query: string) {
  if (!query) return 1;
  const name = normalized(dish.name);
  if (name === query) return 4;
  if (name.includes(query)) return 3;
  if (normalized(dish.restaurant.name).includes(query)) return 2;
  return Number(normalized(dish.restaurant.cuisine).includes(query));
}

function dishCandidate(
  dish: CatalogueDish,
  profile: DeliveryProfile,
  constraints: Awaited<ReturnType<typeof searchContext>>["constraints"],
  filters: SearchFilters,
) {
  const quality = matchQuality(dish, normalized(filters.query ?? ""));
  if (!quality || dish.rating < (filters.min_dish_rating ?? 0))
    return undefined;
  const evaluation = evaluateDish(
    dish,
    profile,
    constraints,
    dish.restaurantId,
  );
  const reasons = evaluation.issues.map(({ code }) => code as string);
  if (!withinBudget(dish.pricePaise * filters.quantity, profile, constraints))
    reasons.push("BUDGET_EXCEEDED");
  return {
    quality,
    dish_id: dish.id,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    listed_allergens: evaluation.allergens,
    price: dish.pricePaise / 100,
    prep_minutes: dish.prepMinutes,
    eta_minutes: evaluation.eta,
    rating: dish.rating,
    eligible: reasons.length === 0,
    reasons,
  };
}

type Candidate = NonNullable<ReturnType<typeof dishCandidate>>;

function compareCandidates(first: Candidate, second: Candidate) {
  return (
    second.quality - first.quality ||
    second.rating - first.rating ||
    first.eta_minutes - second.eta_minutes ||
    first.price - second.price ||
    first.dish_id.localeCompare(second.dish_id)
  );
}

function candidateView(candidate: Candidate) {
  const { quality, ...view } = candidate;
  void quality;
  return view;
}

function rankMenu(
  dishes: CatalogueDish[],
  profile: DeliveryProfile,
  constraints: Parameters<typeof dishCandidate>[2],
  filters: SearchFilters,
  includeIneligible: boolean,
) {
  return dishes
    .map((dish) => dishCandidate(dish, profile, constraints, filters))
    .filter(
      (candidate): candidate is Candidate =>
        candidate !== undefined && (candidate.eligible || includeIneligible),
    )
    .sort(compareCandidates);
}

function restaurantMatches(
  restaurant: CatalogueRestaurant,
  filters: SearchFilters,
) {
  return (
    restaurant.rating >= (filters.min_rating ?? 0) &&
    (!filters.cuisine ||
      normalized(restaurant.cuisine) === normalized(filters.cuisine))
  );
}

function pageOf<T>(rows: T[], { limit, page }: SearchFilters) {
  const offset = (page - 1) * limit;
  return {
    rows: rows.slice(offset, offset + limit),
    pagination: {
      page,
      limit,
      total: rows.length,
      has_more: offset + limit < rows.length,
    },
  };
}

export async function searchRestaurants(
  db: Database,
  userId: string,
  filters: SearchFilters,
  includeClosed = false,
) {
  const { profile, constraints } = await searchContext(db, userId, filters);
  const restaurants = await db.restaurant.findMany({
    where: {
      city: profile.city,
      ...(!includeClosed && { isOpen: true }),
      rating: { gte: filters.min_rating ?? 0 },
    },
    select: { ...restaurantSelect, dishes: { select: dishSelect } },
  });
  const matches = restaurants
    .filter((restaurant) => restaurantMatches(restaurant, filters))
    .flatMap((restaurant) => {
      const matching = rankMenu(
        restaurant.dishes,
        profile,
        constraints,
        filters,
        includeClosed && !restaurant.isOpen,
      ).filter(
        (candidate) =>
          candidate.eligible ||
          candidate.reasons.every((reason) => reason === "RESTAURANT_CLOSED"),
      );
      const best = matching[0];
      return best ? [{ restaurant, matching, best }] : [];
    });
  matches.sort(
    (first, second) =>
      Number(second.restaurant.isOpen) - Number(first.restaurant.isOpen) ||
      second.best.quality - first.best.quality ||
      second.restaurant.rating - first.restaurant.rating ||
      compareCandidates(first.best, second.best) ||
      first.restaurant.id.localeCompare(second.restaurant.id),
  );
  const { rows, pagination } = pageOf(matches, filters);
  return {
    restaurants: rows.map(({ restaurant, matching }) => ({
      ...restaurantView(restaurant),
      matching_dishes: matching.slice(0, 3).map(candidateView),
      matching_count: matching.length,
    })),
    pagination,
  };
}

export async function getMenu(
  db: Database,
  userId: string,
  restaurantId: string,
  filters: MenuFilters & { dish_id?: string },
) {
  const { profile, constraints } = await searchContext(db, userId, filters);
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId, city: profile.city },
    select: {
      ...restaurantSelect,
      dishes: {
        where: { id: filters.dish_id },
        select: dishSelect,
      },
    },
  });
  if (!restaurant)
    throw new HttpError(
      404,
      "NOT_FOUND",
      "Restaurant not found in the delivery city",
    );
  const matches = restaurantMatches(restaurant, filters)
    ? rankMenu(
        restaurant.dishes,
        profile,
        constraints,
        filters,
        filters.include_ineligible,
      )
    : [];
  const { rows, pagination } = pageOf(matches, filters);
  return {
    restaurant: restaurantView(restaurant),
    dishes: rows.map(candidateView),
    pagination,
  };
}

export function mealAt(timeZone: string, at: Date) {
  const localHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(at),
  );
  const meal: keyof typeof mealPatterns =
    localHour >= 5 && localHour < 11
      ? "breakfast"
      : localHour >= 11 && localHour < 17
        ? "lunch"
        : "dinner";
  return { localHour, meal };
}

function recommend(candidate: Candidate, restaurant: CatalogueRestaurant) {
  return {
    dish_id: candidate.dish_id,
    name: candidate.name,
    restaurant_id: restaurant.id,
    restaurant: restaurant.name,
    price: candidate.price,
    eta_minutes: candidate.eta_minutes,
  };
}

const breakfast = /\b(?:idli|dosa|upma|medu vada|aloo paratha)\b/i;
const lunch = /\b(?:rice|thali|biryani|bowl|salad|khichdi|paratha|bhature)\b/i;
const dinner =
  /\b(?:biryani|chicken|thali|paneer|masala|dal|noodles|rice|khichdi|curry|rogan josh)\b/i;
const mealPatterns = { breakfast, lunch, dinner };

export async function suggestMeal(
  db: Database,
  userId: string,
  input: z.output<typeof mealSuggestionsInputSchema>,
) {
  const { localHour, meal: inferred } = mealAt(input.time_zone, new Date());
  const meal = input.meal ?? inferred;
  const filters = searchSchema.parse(input.constraints ?? {});
  const { profile, constraints } = await searchContext(db, userId, filters);
  const available = await db.dish.findMany({
    where: {
      restaurant: {
        city: profile.city,
        isOpen: true,
        cuisine: { not: "Desserts" },
      },
    },
    select: dishSelect,
  });
  const ranked = available
    .flatMap((dish) => {
      if (!mealPatterns[meal].test(dish.name)) return [];
      const candidate = dishCandidate(dish, profile, constraints, filters);
      return candidate?.eligible
        ? [{ candidate, restaurant: dish.restaurant }]
        : [];
    })
    .sort((a, b) => compareCandidates(a.candidate, b.candidate));
  const shown = new Set<string>();
  const dishes = [];
  for (const { candidate, restaurant } of ranked) {
    const baseName = normalized(candidate.name).replace(/\s*\([^)]*\)$/, "");
    if (shown.has(baseName)) continue;
    dishes.push(recommend(candidate, restaurant));
    shown.add(baseName);
    if (dishes.length === 3) break;
  }
  return { meal, time_zone: input.time_zone, local_hour: localHour, dishes };
}

export async function usualDishes(
  db: Database,
  userId: string,
  input: z.output<typeof usualDishesInputSchema>,
) {
  const filters = searchSchema.parse(input.constraints ?? {});
  const { profile, constraints } = await searchContext(db, userId, filters);
  const recent = await db.order.findMany({
    where: { userId, status: "DELIVERED" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
    select: { createdAt: true, items: { select: { dishId: true } } },
  });
  const history = new Map<string, { count: number; recent: Date }>();
  for (const order of recent) {
    for (const { dishId } of order.items) {
      const entry = history.get(dishId);
      if (entry) entry.count++;
      else history.set(dishId, { count: 1, recent: order.createdAt });
    }
  }
  const available = history.size
    ? await db.dish.findMany({
        where: {
          id: { in: [...history.keys()] },
          restaurant: { city: profile.city, isOpen: true },
        },
        select: dishSelect,
      })
    : [];
  const restaurantKey = (name: string) =>
    normalized(name).replace(/[’']/g, "").replace(/\s+/g, " ").trim();
  const hint = input.restaurant ? restaurantKey(input.restaurant) : undefined;
  const ranked = available
    .flatMap((dish) => {
      if (
        hint &&
        !restaurantKey(dish.restaurant.name).includes(hint) &&
        normalized(dish.restaurant.id) !== hint
      )
        return [];
      const candidate = dishCandidate(dish, profile, constraints, filters);
      return candidate?.eligible
        ? [
            {
              candidate,
              restaurant: dish.restaurant,
              usage: history.get(dish.id)!,
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        b.usage.count - a.usage.count ||
        +b.usage.recent - +a.usage.recent ||
        compareCandidates(a.candidate, b.candidate),
    );
  return {
    has_delivered_orders: recent.length > 0,
    dishes: ranked.slice(0, 3).map(({ candidate, restaurant, usage }) => ({
      ...recommend(candidate, restaurant),
      delivered_count: usage.count,
    })),
  };
}

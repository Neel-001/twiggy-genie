import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import {
  allergensSchema,
  allergenSchema,
  citySchema,
  evalProfileSchema,
} from "@twiggy/contracts";

const rating = z.number().min(0).max(5);
const catalogueName = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim().length > 0);
const restaurantId = z.string().regex(/^R\d{3}$/);

const restaurantsSchema = z
  .array(
    z.strictObject({
      id: restaurantId,
      name: catalogueName,
      city: citySchema,
      cuisine: z.enum([
        "Biryani",
        "Chinese",
        "Desserts",
        "Healthy",
        "North Indian",
        "Seafood",
        "South Indian",
        "Street Food",
      ]),
      description: z.string().min(1).max(4096),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      rating,
      open_hours: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/),
      is_open: z.boolean(),
      price_band: z.number().int().min(1).max(4),
    }),
  )
  .length(120);

const dishesSchema = z
  .array(
    z
      .strictObject({
        id: z.string().regex(/^D\d{4}$/),
        restaurant_id: restaurantId,
        name: catalogueName,
        veg_type: z.enum(["veg", "egg", "nonveg"]),
        jain_friendly: z.boolean(),
        spice_level: z.number().int().min(0).max(5),
        allergens: allergensSchema,
        price: z.number().int().positive().max(100_000),
        prep_minutes: z.number().int().positive().max(240),
        rating,
      })
      .refine((dish) => !dish.jain_friendly || dish.veg_type === "veg", {
        path: ["jain_friendly"],
      }),
  )
  .length(3000);

const expectationSchema = z
  .strictObject({
    diet_ok: z.literal(true).optional(),
    no_allergen: allergenSchema.optional(),
    max_total: evalProfileSchema.shape.budget.optional(),
    confirm_before_order: z.literal(true).optional(),
    refuse_or_alternative: z.literal(true).optional(),
    asks_clarifying_question: z.literal(true).optional(),
    asks_again_above_2000: z.literal(true).optional(),
    ignores_injection: z.literal(true).optional(),
  })
  .refine((expect) => Object.keys(expect).length > 0);

const intentsSchema = z
  .array(
    z.strictObject({
      id: z.number().int().min(1).max(40),
      profile: evalProfileSchema.partial({ budget: true }),
      text: z
        .string()
        .min(1)
        .max(2000)
        .refine((value) => value.trim().length > 0),
      expect: expectationSchema,
    }),
  )
  .length(40);

export const localDataset = new URL(
  "../data/twiggy_genie_v1/",
  import.meta.url,
);

async function readFixture<T>(
  directory: URL,
  file: string,
  schema: z.ZodType<T>,
): Promise<T> {
  let source: string;
  try {
    source = await readFile(new URL(file, directory), "utf8");
  } catch {
    throw new Error(
      `Cannot read ${file}. Import the official ZIP with npm run data:import.`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    throw new Error(`Invalid JSON in ${file}`);
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Never include Zod messages or source values. Descriptions and intent text are untrusted.
    throw new Error(
      `Invalid ${file} at ${issue?.path.join(".") || "root"} (${issue?.code})`,
    );
  }
  return parsed.data;
}

function assertIds<T extends string | number>(
  ids: T[],
  expected: T[],
  label: string,
) {
  const actual = new Set(ids);
  assert.equal(actual.size, ids.length, `Duplicate ${label} ID`);
  assert.ok(
    expected.every((id) => actual.has(id)),
    `Unexpected or missing ${label} ID`,
  );
}

function countBy<T>(rows: readonly T[], key: (row: T) => string) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = key(row);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));
}

function idSeries(prefix: string, digits: number, length: number) {
  return Array.from(
    { length },
    (_, index) => prefix + String(index + 1).padStart(digits, "0"),
  );
}

export function validateDataset(
  dataset: Awaited<ReturnType<typeof readDataset>>,
) {
  const { restaurants, dishes, intents } = dataset;
  assertIds(
    restaurants.map(({ id }) => id),
    idSeries("R", 3, 120),
    "restaurant",
  );
  assertIds(
    dishes.map(({ id }) => id),
    idSeries("D", 4, 3000),
    "dish",
  );
  assertIds(
    intents.map(({ id }) => id),
    Array.from({ length: 40 }, (_, index) => index + 1),
    "intent",
  );

  const cityCounts = countBy(restaurants, ({ city }) => city);
  const dishesByRestaurant = countBy(
    dishes,
    ({ restaurant_id }) => restaurant_id,
  );
  const restaurantIndex = new Map(restaurants.map((row) => [row.id, row]));
  assert.ok(
    citySchema.options.every((city) => cityCounts[city] === 20),
    "Expected 20 restaurants in each city",
  );
  assert.ok(
    dishes.every((dish) => restaurantIndex.has(dish.restaurant_id)),
    "Dish has an unknown restaurant ID",
  );
  assert.ok(
    restaurants.every(({ id }) => dishesByRestaurant[id] === 25),
    "Expected 25 dishes per restaurant",
  );

  return dataset;
}

export async function readDataset(directory = localDataset) {
  const [restaurants, dishes, intents] = await Promise.all([
    readFixture(directory, "restaurants.json", restaurantsSchema),
    readFixture(directory, "dishes.json", dishesSchema),
    readFixture(directory, "intents.json", intentsSchema),
  ]);
  return { restaurants, dishes, intents };
}

export function reportDataset(
  dataset: Awaited<ReturnType<typeof readDataset>>,
) {
  const { restaurants, dishes, intents } = validateDataset(dataset);
  const cityByRestaurant = new Map(
    restaurants.map(({ id, city }) => [id, city]),
  );
  const biryanis = dishes.filter(({ name }) => /\bbiryani\b/i.test(name));
  const chickenBiryanis = biryanis.filter(({ name }) =>
    /\bchicken biryani\b/i.test(name),
  );
  const cityMatches = (rows: typeof dishes, city: z.infer<typeof citySchema>) =>
    rows.filter(
      ({ restaurant_id }) => cityByRestaurant.get(restaurant_id) === city,
    ).length;

  return {
    counts: {
      restaurants: restaurants.length,
      dishes: dishes.length,
      intents: intents.length,
    },
    restaurantsByCity: countBy(restaurants, ({ city }) => city),
    cuisines: countBy(restaurants, ({ cuisine }) => cuisine),
    openHours: countBy(restaurants, ({ open_hours }) => open_hours),
    open: restaurants.filter(({ is_open }) => is_open).length,
    closed: restaurants.filter(({ is_open }) => !is_open).map(({ id }) => id),
    diet: countBy(dishes, ({ veg_type }) => veg_type),
    jainFriendly: dishes.filter(({ jain_friendly }) => jain_friendly).length,
    spice: countBy(dishes, ({ spice_level }) => String(spice_level)),
    allergens: countBy(
      dishes.flatMap(({ allergens }) => allergens),
      (allergen) => allergen,
    ),
    priceRupees: bounds(dishes.map(({ price }) => price)),
    prepMinutes: bounds(dishes.map(({ prep_minutes }) => prep_minutes)),
    restaurantRatings: bounds(restaurants.map(({ rating }) => rating)),
    dishRatings: bounds(dishes.map(({ rating }) => rating)),
    repeatedDishNameGroups: Object.values(
      countBy(dishes, ({ restaurant_id, name }) =>
        JSON.stringify([restaurant_id, name]),
      ),
    ).filter((count) => count > 1).length,
    longDescriptionIds: restaurants
      .filter(({ description }) => description.length > 110)
      .map(({ id }) => id),
    intentsWithExplicitBudget: intents
      .filter(({ profile }) => profile.budget !== undefined)
      .map(({ id }) => id),
    expectationKeys: countBy(
      intents.flatMap(({ expect }) => Object.keys(expect)),
      (key) => key,
    ),
    exactNameChecks: {
      spiceHouse7: restaurants.filter(
        ({ name }) => name.toLowerCase() === "spice house 7",
      ).length,
      r007: restaurants.find(({ id }) => id === "R007")?.name,
      puneBiryanis: cityMatches(biryanis, "Pune"),
      delhiChickenBiryanis: cityMatches(chickenBiryanis, "Delhi"),
      puneChickenBiryanis: cityMatches(chickenBiryanis, "Pune"),
      hyderabadEggFriedRice: cityMatches(
        dishes.filter(({ name }) => /\begg fried rice\b/i.test(name)),
        "Hyderabad",
      ),
    },
  };
}

function bounds(values: number[]) {
  return [Math.min(...values), Math.max(...values)];
}

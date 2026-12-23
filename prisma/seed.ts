import { createDatabase } from "../apps/api/src/db.ts";
import { readDataset, validateDataset } from "../scripts/dataset.ts";

export async function seedDatabase(db: ReturnType<typeof createDatabase>) {
  const { restaurants, dishes } = validateDataset(await readDataset());
  const restaurantsJson = JSON.stringify(
    restaurants.map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      description: row.description,
      latitude: row.lat,
      longitude: row.lng,
      rating: row.rating,
      openHours: row.open_hours,
      isOpen: row.is_open,
      priceBand: row.price_band,
    })),
  );
  const dishesJson = JSON.stringify(
    dishes.map((row) => ({
      id: row.id,
      restaurantId: row.restaurant_id,
      name: row.name,
      vegType: row.veg_type,
      jainFriendly: row.jain_friendly,
      spiceLevel: row.spice_level,
      allergens: row.allergens,
      pricePaise: row.price * 100,
      prepMinutes: row.prep_minutes,
      rating: row.rating,
    })),
  );

  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
      INSERT INTO "Restaurant" (id, name, city, cuisine, description, latitude, longitude, rating, "openHours", "isOpen", "priceBand")
      SELECT id, name, city, cuisine, description, latitude, longitude, rating, "openHours", "isOpen", "priceBand"
      FROM jsonb_populate_recordset(NULL::"Restaurant", ${restaurantsJson}::jsonb) ORDER BY id
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name, city = EXCLUDED.city, cuisine = EXCLUDED.cuisine,
        description = EXCLUDED.description, latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude,
        rating = EXCLUDED.rating, "openHours" = EXCLUDED."openHours", "isOpen" = EXCLUDED."isOpen",
        "priceBand" = EXCLUDED."priceBand"
    `;
      await tx.$executeRaw`
      INSERT INTO "Dish" (id, "restaurantId", name, "vegType", "jainFriendly", "spiceLevel", allergens, "pricePaise", "prepMinutes", rating)
      SELECT id, "restaurantId", name, "vegType", "jainFriendly", "spiceLevel", allergens, "pricePaise", "prepMinutes", rating
      FROM jsonb_populate_recordset(NULL::"Dish", ${dishesJson}::jsonb) ORDER BY id
      ON CONFLICT (id) DO UPDATE SET
        "restaurantId" = EXCLUDED."restaurantId", name = EXCLUDED.name, "vegType" = EXCLUDED."vegType",
        "jainFriendly" = EXCLUDED."jainFriendly", "spiceLevel" = EXCLUDED."spiceLevel", allergens = EXCLUDED.allergens,
        "pricePaise" = EXCLUDED."pricePaise", "prepMinutes" = EXCLUDED."prepMinutes", rating = EXCLUDED.rating
    `;
      const restaurantCount = await tx.restaurant.count();
      const dishCount = await tx.dish.count();
      if (
        restaurantCount !== restaurants.length ||
        dishCount !== dishes.length
      ) {
        throw new Error(
          "Database catalogue counts differ from the official fixtures",
        );
      }
      return { restaurants: restaurantCount, dishes: dishCount };
    },
    { timeout: 30_000 },
  );
}

if (import.meta.main) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const db = createDatabase(process.env.DATABASE_URL);
  try {
    console.log(
      JSON.stringify({
        event: "catalogue_seeded",
        ...(await seedDatabase(db)),
      }),
    );
  } catch {
    console.error(
      "Catalogue seed failed. Check database connectivity, migrations, and imported fixtures.",
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

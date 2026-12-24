import { mealAt } from "../apps/api/src/commerce/search.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogueDish } from "../apps/api/src/commerce/catalogue-data.ts";
import {
  combineConstraints,
  deliveryLocation,
  evaluateDish,
  travelMinutes,
  type DeliveryProfile,
} from "../apps/api/src/commerce/rules.ts";

const profile: DeliveryProfile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budgetPaise: 50000,
  latitude: null,
  longitude: null,
};

test("Haversine ETA uses city fallback, rounds travel up, and rejects incomplete or invalid coordinates", () => {
  const center = deliveryLocation(profile);
  assert.deepEqual(center, { latitude: 12.9716, longitude: 77.5946 });
  assert.equal(travelMinutes(center, center), 0);
  assert.equal(
    travelMinutes(
      { latitude: 0, longitude: 0 },
      { latitude: 0, longitude: 0.1 },
    ),
    27,
  );
  assert.throws(() => deliveryLocation({ ...profile, latitude: 12 }), {
    code: "INVALID_LOCATION",
  });
  assert.throws(() => travelMinutes({ latitude: 91, longitude: 0 }, center), {
    code: "INVALID_LOCATION",
  });
});

test("constraint merging preserves safety and the stricter cap across requests", () => {
  const original = {
    max_total: 300,
    max_total_exclusive: true,
    diet: "jain" as const,
    exclude_allergens: ["peanut" as const],
  };
  const merged = combineConstraints(original, {
    max_total: 300,
    max_total_exclusive: false,
    diet: "nonveg",
    exclude_allergens: ["soy"],
  });
  assert.equal(merged.max_total_exclusive, true);
  assert.equal(merged.diet, "jain");
  assert.deepEqual(merged.exclude_allergens, ["peanut", "soy"]);
  assert.throws(() => combineConstraints({ spice_min: 4 }, { spice_max: 3 }), {
    code: "CONSTRAINT_CONFLICT",
  });
});

test("malformed or absent catalogue allergen metadata fails closed", () => {
  const dish: CatalogueDish = {
    id: "D0001",
    name: "Test dish",
    restaurantId: "R001",
    vegType: "veg",
    jainFriendly: true,
    spiceLevel: 0,
    allergens: [],
    pricePaise: 10000,
    prepMinutes: 10,
    rating: 4,
    restaurant: {
      id: "R001",
      name: "Test restaurant",
      city: "Bengaluru",
      cuisine: "South Indian",
      ...deliveryLocation(profile),
      rating: 4,
      priceBand: 2,
      isOpen: true,
      openHours: "10:00-23:00",
    },
  };
  for (const bad of [null, undefined, ["unrecognized"], ["peanut", "peanut"]]) {
    const row = { ...dish, allergens: bad } as CatalogueDish;
    assert.ok(
      evaluateDish(row, profile, {}, "R001").issues.some(
        ({ code }) => code === "INVALID_ITEM_METADATA",
      ),
    );
  }
});

test("meal windows use the requested time zone and the day boundary", () => {
  const at = new Date("2026-12-23T05:30:00Z");
  assert.deepEqual(mealAt("Asia/Kolkata", at), {
    meal: "lunch",
    localHour: 11,
  });
  assert.deepEqual(mealAt("Europe/London", at), {
    meal: "breakfast",
    localHour: 5,
  });
  assert.deepEqual(mealAt("America/Los_Angeles", at), {
    meal: "dinner",
    localHour: 21,
  });
  assert.deepEqual(mealAt("Asia/Kolkata", new Date("2026-12-23T18:30:00Z")), {
    meal: "dinner",
    localHour: 0,
  });
});

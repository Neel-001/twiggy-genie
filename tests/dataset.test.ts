import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readDataset,
  reportDataset,
  validateDataset,
} from "../scripts/dataset.ts";

test("official fixtures preserve IDs, counts, safety metadata and documented mismatches", async () => {
  const dataset = await readDataset();
  const report = reportDataset(dataset);
  assert.deepEqual(report.counts, {
    restaurants: 120,
    dishes: 3000,
    intents: 40,
  });
  assert.equal(report.open, 111);
  assert.equal(report.closed.length, 9);
  assert.deepEqual(report.diet, { egg: 193, nonveg: 775, veg: 2032 });
  assert.equal(report.jainFriendly, 768);
  assert.equal(report.spice["0"], 430);
  assert.deepEqual(report.priceRupees, [92, 706]);
  assert.deepEqual(report.prepMinutes, [10, 30]);
  assert.deepEqual(report.exactNameChecks, {
    spiceHouse7: 0,
    r007: "Dosa Junction 7",
    puneBiryanis: 0,
    delhiChickenBiryanis: 0,
    puneChickenBiryanis: 0,
    hyderabadEggFriedRice: 0,
  });
  assert.deepEqual(
    dataset.dishes.find(({ id }) => id === "D0001"),
    {
      id: "D0001",
      restaurant_id: "R001",
      name: "Mysore Masala Dosa",
      veg_type: "veg",
      jain_friendly: false,
      spice_level: 4,
      allergens: [],
      price: 343,
      prep_minutes: 10,
      rating: 4.1,
    },
  );
});

test("a repeated fixture ID or orphaned dish fails validation", async () => {
  const dataset = await readDataset();
  const [first, second, ...rest] = dataset.dishes;
  assert.ok(first && second);
  assert.throws(
    () =>
      validateDataset({
        ...dataset,
        dishes: [first, { ...second, id: first.id }, ...rest],
      }),
    /Duplicate dish ID/,
  );
  assert.throws(
    () =>
      validateDataset({
        ...dataset,
        dishes: [{ ...first, restaurant_id: "R999" }, second, ...rest],
      }),
    /unknown restaurant ID/,
  );
});

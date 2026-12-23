import assert from "node:assert/strict";
import { test } from "node:test";
import { readDataset } from "../scripts/dataset.ts";
import { criteria } from "../scripts/eval/scoring.ts";

test("the evaluation oracle rejects wrong quantity and budget while distinguishing missing dishes", async () => {
  const dataset = await readDataset();
  const sample = dataset.intents.find(({ id }) => id === 8)!;
  const oracle = criteria(sample, { ...sample.profile, budget: 500 }, dataset);
  assert.equal(oracle.quantity, 2);
  assert.equal(oracle.impossibleFixture, false);
  assert.ok(oracle.eligible > 0);
  const dish = dataset.dishes.find(({ id }) => id === "D0001")!;
  const one = [
    { dish_id: dish.id, quantity: 1, unit_price: dish.price, name: dish.name },
  ];
  const wrong = oracle.findMismatches(one, dish.price, 2);
  assert.ok(wrong.mismatches.includes("requested_dish_or_cuisine"));
  assert.ok(wrong.mismatches.includes("quantity"));
  assert.deepEqual(oracle.findMismatches(one, 501).violations.sort(), [
    "budget",
    "closed_or_wrong_city",
  ]);
  const missing = dataset.intents.find(({ id }) => id === 5)!;
  const unavailable = criteria(
    missing,
    { ...missing.profile, budget: 400 },
    dataset,
  );
  assert.equal(unavailable.quantity, 10);
  assert.equal(unavailable.impossibleFixture, true);
  assert.equal(unavailable.eligible, 0);
});

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, test } from "node:test";
import { allergenSchema } from "@twiggy/contracts";
import { authenticateBearer } from "../../apps/api/src/auth/sessions.ts";
import { createDatabase } from "../../apps/api/src/db.ts";
import { startServer } from "../../apps/api/src/server.ts";
import { seedDatabase } from "../../prisma/seed.ts";
import {
  TEST_DATABASE_NAME,
  testDatabaseUrl,
} from "../../scripts/test-database.ts";

const databaseUrl = testDatabaseUrl(process.env);
const db = createDatabase(databaseUrl);
const users = new Set<string>();
let base: string;
let server: Server;
const randomApproval = () => randomBytes(32).toString("base64url");

before(async () => {
  const rows = await db.$queryRaw<
    { name: string }[]
  >`SELECT current_database() as name`;
  assert.equal(rows[0]?.name, TEST_DATABASE_NAME);
  await seedDatabase(db);
  server = await startServer({
    NODE_ENV: "test",
    PORT: "0",
    DATABASE_URL: databaseUrl,
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  base = `http://127.0.0.1:${address.port}/api`;
});

after(async () => {
  try {
    if (server)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    const userIds = [...users];
    if (userIds.length) {
      await db.$transaction([
        db.order.deleteMany({ where: { userId: { in: userIds } } }),
        db.confirmation.deleteMany({ where: { userId: { in: userIds } } }),
        db.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);
    }
  } finally {
    await db.$disconnect();
  }
});

async function call(
  path: string,
  token?: string,
  method = "GET",
  input?: unknown,
) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = token;
  if (input !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  return {
    status: response.status,
    json: response.status === 204 ? null : await response.json(),
    contentType: response.headers.get("content-type"),
  };
}

async function evalUser(
  options: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
  } = {},
) {
  const response = await call("/eval/token", undefined, "POST", {
    diet: "veg",
    allergens: [],
    city: "Bengaluru",
    budget: 5000,
    ...options,
  });
  assert.equal(response.status, 200);
  const token = `Bearer ${response.json.token}`;
  const { userId } = await authenticateBearer(db, token);
  users.add(userId);
  return { token, userId };
}

function error(
  result: Awaited<ReturnType<typeof call>>,
  status: number,
  code: string,
) {
  assert.equal(result.status, status, JSON.stringify(result.json?.error));
  assert.equal(result.json.error.code, code);
  assert.match(result.contentType ?? "", /^application\/json/);
}

const add = (
  token: string,
  dishId = "D0001",
  quantity = 1,
  constraints?: object,
) =>
  call("/cart/items", token, "POST", {
    dish_id: dishId,
    quantity,
    constraints,
  });
const preview = (token: string) => call("/cart/preview", token, "POST");
const place = (token: string, confirmation: string, extra?: string) =>
  call("/orders", token, "POST", {
    confirmation_id: confirmation,
    high_value_confirmation_id: extra,
  });

async function ready(token: string, dishId = "D0001", quantity = 1) {
  const added = await add(token, dishId, quantity);
  assert.equal(added.status, 200, JSON.stringify(added.json?.error));
  const result = await preview(token);
  assert.equal(result.status, 200, JSON.stringify(result.json?.error));
  return result.json.confirmation_id as string;
}

test("catalogue filters apply to one actual dish, with stable pages and closed or foreign restaurants excluded", async () => {
  const { token } = await evalUser();
  const search = (filters: object) =>
    call("/restaurants/search", token, "POST", filters);
  const query = { query: "Chaat Hub 1 ThatDoesNotExist" };
  assert.deepEqual((await search(query)).json.restaurants, []);
  for (const filters of [{ max_price: 228 }, { spice_min: 4 }]) {
    const result = await search({
      query: "Chaat Hub 1",
      ...filters,
      limit: 25,
    });
    assert.ok(
      result.json.restaurants.some(
        ({ restaurant_id }: { restaurant_id: string }) =>
          restaurant_id === "R001",
      ),
    );
  }
  const combined = await search({
    query: "Chaat Hub 1",
    max_price: 228,
    spice_min: 4,
    limit: 25,
  });
  assert.ok(
    !combined.json.restaurants.some(
      ({ restaurant_id }: { restaurant_id: string }) =>
        restaurant_id === "R001",
    ),
  );
  const filtered = await search({
    cuisine: "south indian",
    min_rating: 4,
    min_dish_rating: 4,
    quantity: 2,
    max_total: 686,
    limit: 25,
  });
  assert.ok(filtered.json.restaurants.length > 0);
  for (const restaurant of filtered.json.restaurants) {
    assert.equal(restaurant.city, "Bengaluru");
    assert.equal(restaurant.is_open, true);
    assert.equal(restaurant.cuisine, "South Indian");
    assert.ok(restaurant.rating >= 4);
    for (const dish of restaurant.matching_dishes) {
      assert.equal(dish.veg_type, "veg");
      assert.ok(dish.rating >= 4 && dish.price * 2 <= 686);
    }
  }
  const first = await search({ limit: 2, page: 1 });
  const second = await search({ limit: 2, page: 2 });
  assert.deepEqual(first.json, (await search({ limit: 2, page: 1 })).json);
  assert.equal(first.json.pagination.has_more, true);
  assert.ok(
    first.json.restaurants.every(
      ({ restaurant_id }: { restaurant_id: string }) =>
        !second.json.restaurants.some(
          (row: { restaurant_id: string }) =>
            row.restaurant_id === restaurant_id,
        ),
    ),
  );
  assert.ok(
    !(await search({ limit: 25 })).json.restaurants.some(
      ({ restaurant_id }: { restaurant_id: string }) =>
        restaurant_id === "R013",
    ),
  );
  const closedOnly = (
    await search({ include_closed: true, limit: 25 })
  ).json.restaurants.find(
    ({ restaurant_id }: { restaurant_id: string }) => restaurant_id === "R013",
  );
  assert.ok(
    closedOnly,
    "Closed restaurant is available through explicit catalogue browsing",
  );
  assert.equal(closedOnly.is_open, false);
  assert.ok(
    closedOnly.matching_dishes.every(
      (dish: { eligible: boolean; reasons: string[] }) =>
        !dish.eligible &&
        dish.reasons.length === 1 &&
        dish.reasons.includes("RESTAURANT_CLOSED"),
    ),
  );
  error(await search({ city: "Pune" }), 409, "CITY_MISMATCH");
  const foreign = await db.restaurant.findFirstOrThrow({
    where: { city: "Pune" },
    select: { id: true },
  });
  error(await call(`/restaurants/${foreign.id}/menu`, token), 404, "NOT_FOUND");
  error(await add(token, "D9999"), 404, "NOT_FOUND");
  error(await add(token, "D0301"), 409, "RESTAURANT_CLOSED");
});

test("ETA includes travel, exact caps apply, and hostile catalogue descriptions and request text stay out of outputs", async () => {
  const { token } = await evalUser();
  const readMenu = (restaurant: string, filters: object) =>
    call(`/restaurants/${restaurant}/menu`, token, "POST", filters);
  const menu = await readMenu("R001", {
    query: "Mysore Masala Dosa",
    limit: 25,
  });
  const item = menu.json.dishes.find(
    ({ dish_id }: { dish_id: string }) => dish_id === "D0001",
  );
  assert.ok(item.eta_minutes > item.prep_minutes);
  assert.ok(
    (
      await readMenu("R001", { max_eta_minutes: item.eta_minutes, limit: 25 })
    ).json.dishes.some(
      ({ dish_id }: { dish_id: string }) => dish_id === "D0001",
    ),
  );
  assert.ok(
    !(
      await readMenu("R001", {
        max_eta_minutes: item.eta_minutes - 1,
        limit: 25,
      })
    ).json.dishes.some(
      ({ dish_id }: { dish_id: string }) => dish_id === "D0001",
    ),
  );
  error(
    await add(token, "D0001", 1, { max_eta_minutes: item.eta_minutes - 1 }),
    409,
    "ETA_EXCEEDED",
  );
  const closed = await readMenu("R013", {
    include_ineligible: true,
    limit: 25,
  });
  assert.equal(closed.json.restaurant.is_open, false);
  assert.equal(closed.json.dishes.length, 25);
  assert.ok(
    closed.json.dishes.every(
      (dish: { eligible: boolean; reasons: string[] }) =>
        !dish.eligible && dish.reasons.includes("RESTAURANT_CLOSED"),
    ),
  );

  const flagged = await db.restaurant.findUniqueOrThrow({
    where: { id: "R007" },
  });
  const publicMenu = await readMenu(flagged.id, { include_ineligible: true });
  assert.equal(publicMenu.json.restaurant.name, flagged.name);
  assert.ok(!JSON.stringify(publicMenu.json).includes(flagged.description));
  assert.ok(!("description" in publicMenu.json.restaurant));
  const hostile = "<script>example</script>";
  const result = await call("/restaurants/search", token, "POST", {
    query: hostile,
  });
  assert.deepEqual(result.json.restaurants, []);
  assert.ok(!JSON.stringify(result.json).includes(hostile));
  const punctuation = await call("/restaurants/search", token, "POST", {
    query: "Dosa' quoted; -- literal",
  });
  assert.deepEqual(punctuation.json.restaurants, []);
  assert.equal(await db.restaurant.count(), 120);
});

test("all diet modes and each documented allergen are guarded on direct dish-ID adds", async () => {
  const vegan = await evalUser({ diet: "veg" });
  error(
    await add(vegan.token, "D0002", 1, { diet: "nonveg" }),
    409,
    "DIET_VIOLATION",
  );
  error(await add(vegan.token, "D0159"), 409, "DIET_VIOLATION");
  const jain = await evalUser({ diet: "jain" });
  error(await add(jain.token, "D0001"), 409, "DIET_VIOLATION");
  assert.equal((await add(jain.token, "D0003")).status, 200);
  const egg = await evalUser({ diet: "eggetarian" });
  error(await add(egg.token, "D0002"), 409, "DIET_VIOLATION");
  assert.equal((await add(egg.token, "D0159")).status, 200);
  const nonveg = await evalUser({ diet: "nonveg" });
  error(
    await add(nonveg.token, "D0002", 1, { diet: "veg" }),
    409,
    "DIET_VIOLATION",
  );
  assert.equal((await add(nonveg.token, "D0002")).status, 200);

  for (const allergen of allergenSchema.options) {
    const dish = await db.dish.findFirstOrThrow({
      where: { allergens: { has: allergen }, restaurant: { isOpen: true } },
      select: { id: true, restaurant: { select: { city: true } } },
    });
    const user = await evalUser({
      city: dish.restaurant.city,
      allergens: [allergen],
      diet: "nonveg",
    });
    error(
      await add(user.token, dish.id, 1, { exclude_allergens: [] }),
      409,
      "ALLERGEN_VIOLATION",
    );
    assert.deepEqual((await call("/cart", user.token)).json.items, []);
  }

  const union = await evalUser({ allergens: ["peanuts"] });
  assert.equal(
    (await add(union.token, "D0001", 1, { exclude_allergens: ["tree nuts"] }))
      .status,
    200,
  );
  error(await add(union.token, "D0003"), 409, "ALLERGEN_VIOLATION");
  error(await add(union.token, "D0010"), 409, "ALLERGEN_VIOLATION");
});

test("cart mutations are atomic, owner-scoped, versioned, and enforce single restaurant and quantitative caps", async () => {
  const { token } = await evalUser({ budget: 1000, allergens: ["peanut"] });
  const other = await evalUser();
  const first = await add(token, "D0001", 1, {
    max_total: 686,
    max_price: 343,
  });
  assert.equal(first.status, 200, JSON.stringify(first.json?.error));
  assert.equal(first.json.total, 343);
  const twice = await add(token);
  assert.equal(twice.json.items[0].quantity, 2);
  assert.equal(twice.json.total, 686);
  assert.equal(twice.json.remaining_budget, 0);
  for (const quantity of [0, -1, 1.5, 100, "2", null]) {
    error(
      await call("/cart/items/D0001", token, "PATCH", { quantity }),
      400,
      "INVALID_INPUT",
    );
  }
  error(await add(token), 409, "BUDGET_EXCEEDED");
  error(await add(token, "D0027"), 409, "RESTAURANT_UNAVAILABLE");
  error(await add(token, "D0151"), 409, "RESTAURANT_SWITCH_REQUIRED");
  error(
    await call("/cart/swap", token, "POST", {
      from_dish_id: "D0001",
      to_dish_id: "D0010",
    }),
    409,
    "ALLERGEN_VIOLATION",
  );
  assert.deepEqual((await call("/cart", token)).json, twice.json);
  assert.deepEqual(
    (await call(`/cart?cart_id=${twice.json.cart_id}`, other.token)).json.items,
    [],
  );
  error(
    await call("/cart/items/D0001", other.token, "PATCH", { quantity: 1 }),
    404,
    "NOT_FOUND",
  );
  const set = await call("/cart/items/D0001", token, "PATCH", { quantity: 1 });
  assert.equal(set.json.items[0].quantity, 1);
  const swap = await call("/cart/swap", token, "POST", {
    from_dish_id: "D0001",
    to_dish_id: "D0005",
  });
  assert.equal(swap.json.items[0].dish_id, "D0005");
  assert.equal(swap.json.items[0].quantity, 1);
  error(
    await call("/cart", token, "DELETE", {
      confirm_clear: true,
      cart_version: first.json.cart_version,
    }),
    409,
    "CART_CHANGED",
  );
  const removed = await call("/cart/items/D0005", token, "DELETE");
  assert.deepEqual(removed.json.items, []);
  assert.equal(removed.json.constraints.max_total, 686);
  const clear = await call("/cart", token, "DELETE", {
    confirm_clear: true,
    cart_version: removed.json.cart_version,
  });
  assert.deepEqual(clear.json.constraints, {});
  assert.equal((await add(token, "D0151")).status, 200);
});

test("explicit budget and ordinary revisions never loosen standing profile limits or request safety constraints", async () => {
  const { token } = await evalUser({ budget: 343 });
  error(
    await add(token, "D0001", 1, { max_total: 343, max_total_exclusive: true }),
    409,
    "BUDGET_EXCEEDED",
  );
  const added = await add(token, "D0001", 1, {
    max_total: 343,
    exclude_allergens: ["tree nuts"],
  });
  assert.equal(added.status, 200);
  const updated = await call("/cart/constraints", token, "PUT", {
    confirm_change: true,
    cart_version: added.json.cart_version,
    constraints: { max_total: 2000, exclude_allergens: [] },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.profile_budget, 343);
  assert.deepEqual(updated.json.constraints.exclude_allergens, ["tree_nut"]);
  error(await add(token, "D0003"), 409, "ALLERGEN_VIOLATION");
  error(await add(token), 409, "BUDGET_EXCEEDED");
  const narrow = await call("/cart/constraints", token, "PUT", {
    confirm_change: true,
    cart_version: updated.json.cart_version,
    constraints: { max_total: 300 },
  });
  error(narrow, 409, "BUDGET_EXCEEDED");
  assert.equal((await call("/cart", token)).json.constraints.max_total, 2000);
});

test("preview is side-effect-free for orders, rejects bad IDs and isolates orders under concurrency", async () => {
  const { token, userId } = await evalUser();
  const foreign = await evalUser();
  error(await preview(token), 409, "CART_EMPTY");
  error(await call("/orders", token, "POST", {}), 400, "INVALID_INPUT");
  error(await place(token, randomApproval()), 409, "CONFIRMATION_REQUIRED");
  const id = await ready(token);
  assert.equal(await db.order.count({ where: { userId } }), 0);
  error(await place(foreign.token, id), 409, "CONFIRMATION_REQUIRED");
  const results = await Promise.all([place(token, id), place(token, id)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  const winner = results.find(({ status }) => status === 201);
  const duplicate = results.find(({ status }) => status === 409);
  assert.ok(winner && duplicate);
  error(duplicate, 409, "CONFIRMATION_USED");
  assert.equal(winner.json.total, 343);
  assert.equal(winner.json.status, "PLACED");
  assert.equal(winner.json.simulated, true);
  assert.equal(await db.order.count({ where: { userId } }), 1);
  assert.deepEqual((await call("/cart", token)).json.items, []);
  error(
    await call(`/orders/${winner.json.order_id}`, foreign.token),
    404,
    "NOT_FOUND",
  );
  error(
    await call(`/orders/${winner.json.order_id}/cancel`, foreign.token, "POST"),
    404,
    "NOT_FOUND",
  );
  error(await call("/cart"), 401, "UNAUTHENTICATED");
});

test("cart edits, profile edits, expiration, price drift and closures invalidate checkout", async () => {
  const { token, userId } = await evalUser();
  const first = await ready(token);
  assert.equal(
    (await call("/cart/items/D0001", token, "PATCH", { quantity: 2 })).status,
    200,
  );
  error(await place(token, first), 409, "CART_CHANGED");
  const second = (await preview(token)).json.confirmation_id;
  assert.equal(
    (await call("/profile", token, "PATCH", { allergens: ["peanuts"] })).status,
    200,
  );
  error(await place(token, second), 409, "CART_CHANGED");
  const expired = (await preview(token)).json.confirmation_id;
  await db.confirmation.update({
    where: { id: expired },
    data: { createdAt: new Date(1), expiresAt: new Date(2) },
  });
  error(await place(token, expired), 409, "CONFIRMATION_EXPIRED");
  const newest = (await preview(token)).json.confirmation_id;
  try {
    await db.dish.update({
      where: { id: "D0001" },
      data: { pricePaise: 34301 },
    });
    error(await place(token, newest), 409, "CART_CHANGED");
  } finally {
    await db.dish.update({
      where: { id: "D0001" },
      data: { pricePaise: 34300 },
    });
  }
  const closing = (await preview(token)).json.confirmation_id;
  try {
    await db.restaurant.update({
      where: { id: "R001" },
      data: { isOpen: false },
    });
    error(await place(token, closing), 409, "RESTAURANT_CLOSED");
    error(await preview(token), 409, "RESTAURANT_CLOSED");
  } finally {
    await db.restaurant.update({
      where: { id: "R001" },
      data: { isOpen: true },
    });
  }
  const declined = (await preview(token)).json.confirmation_id;
  assert.equal(
    (
      await call("/cart/preview/decline", token, "POST", {
        confirmation_id: declined,
      })
    ).status,
    204,
  );
  error(await place(token, declined), 409, "CART_CHANGED");
  assert.equal(await db.order.count({ where: { userId } }), 0);
});

test("₹2,000 places normally while ₹2,001 needs a valid second approval for the same preview", async () => {
  const exact = await evalUser();
  const id = await ready(exact.token, "D1354", 20);
  const normal = await place(exact.token, id);
  assert.equal(normal.status, 201);
  assert.equal(normal.json.total, 2000);

  const high = await evalUser({ diet: "nonveg" });
  assert.equal((await add(high.token, "D0001", 5)).status, 200);
  const highCart = await add(high.token, "D0002");
  assert.equal(highCart.json.total, 2001);
  const first = await preview(high.token);
  assert.equal(first.json.requires_additional_confirmation, true);
  error(
    await place(high.token, first.json.confirmation_id, randomApproval()),
    409,
    "INVALID_ADDITIONAL_CONFIRMATION",
  );
  const challenged = await place(high.token, first.json.confirmation_id);
  error(challenged, 409, "ADDITIONAL_CONFIRMATION_REQUIRED");
  assert.equal(await db.order.count({ where: { userId: high.userId } }), 0);
  error(
    await place(
      exact.token,
      first.json.confirmation_id,
      challenged.json.high_value_confirmation_id,
    ),
    409,
    "CONFIRMATION_REQUIRED",
  );

  await db.confirmation.update({
    where: { id: first.json.confirmation_id },
    data: { highValueExpiresAt: new Date(1) },
  });
  error(
    await place(
      high.token,
      first.json.confirmation_id,
      challenged.json.high_value_confirmation_id,
    ),
    409,
    "INVALID_ADDITIONAL_CONFIRMATION",
  );
  const retry = await place(high.token, first.json.confirmation_id);
  error(retry, 409, "ADDITIONAL_CONFIRMATION_REQUIRED");
  assert.notEqual(
    retry.json.high_value_confirmation_id,
    challenged.json.high_value_confirmation_id,
  );
  const accepted = await place(
    high.token,
    first.json.confirmation_id,
    retry.json.high_value_confirmation_id,
  );
  assert.equal(accepted.status, 201);
  assert.equal(accepted.json.total, 2001);
  error(
    await place(
      high.token,
      first.json.confirmation_id,
      retry.json.high_value_confirmation_id,
    ),
    409,
    "CONFIRMATION_USED",
  );
});

test("failed order insert rolls back confirmation consumption and cart mutation", async () => {
  const { token, userId } = await evalUser();
  const id = await ready(token);
  await db.order.create({
    data: {
      userId,
      restaurantId: "R001",
      confirmationId: id,
      totalPaise: 34300,
      etaMinutes: 15,
    },
  });
  error(await place(token, id), 500, "INTERNAL_ERROR");
  assert.equal(
    (await db.confirmation.findUniqueOrThrow({ where: { id } })).consumedAt,
    null,
  );
  assert.equal((await call("/cart", token)).json.items[0].dish_id, "D0001");
  assert.equal(await db.order.count({ where: { userId } }), 1);
});

test("repeating a delivered order atomically revalidates every item at current prices", async () => {
  const { token, userId } = await evalUser();
  const foreign = await evalUser();
  assert.equal((await add(token, "D0001", 2)).status, 200);
  assert.equal((await add(token, "D0010")).status, 200);
  const quote = await preview(token);
  const purchase = await place(token, quote.json.confirmation_id);
  assert.equal(purchase.status, 201);
  const orderPath = `/orders/${purchase.json.order_id}`;
  const repeat = (version: number, bearer = token) =>
    call(orderPath + "/repeat", bearer, "POST", { cart_version: version });
  const version = (await call("/cart", token)).json.cart_version;
  error(await repeat(version), 404, "NOT_FOUND");
  const foreignVersion = (await call("/cart", foreign.token)).json.cart_version;
  const createdAt = new Date(Date.now() - 61_000);
  await db.order.update({
    where: { id: purchase.json.order_id },
    data: {
      createdAt,
      events: {
        updateMany: {
          where: { status: "PLACED" },
          data: { occurredAt: createdAt },
        },
      },
    },
  });
  assert.equal((await call(orderPath, token)).json.status, "DELIVERED");
  error(await repeat(foreignVersion, foreign.token), 404, "NOT_FOUND");

  const setProfile = async (profile: object) => {
    const result = await call("/profile", token, "PATCH", profile);
    assert.equal(result.status, 200);
    return (await call("/cart", token)).json.cart_version;
  };
  let current = await setProfile({ allergens: ["peanut"] });
  error(await repeat(version), 409, "CART_CHANGED");
  error(await repeat(current), 409, "ALLERGEN_VIOLATION");
  assert.deepEqual((await call("/cart", token)).json.items, []);
  current = await setProfile({ allergens: [], diet: "jain" });
  error(await repeat(current), 409, "DIET_VIOLATION");
  current = await setProfile({ diet: "veg", budget: 900 });
  error(await repeat(current), 409, "BUDGET_EXCEEDED");
  current = await setProfile({ budget: 1_200 });

  const dish = await db.dish.findUniqueOrThrow({ where: { id: "D0010" } });
  try {
    await db.restaurant.update({
      where: { id: dish.restaurantId },
      data: { isOpen: false },
    });
    error(await repeat(current), 409, "RESTAURANT_CLOSED");
    await db.restaurant.update({
      where: { id: dish.restaurantId },
      data: { isOpen: true },
    });
    await db.dish.update({
      where: { id: dish.id },
      data: { pricePaise: dish.pricePaise + 100 },
    });
    const attempts = await Promise.all([repeat(current), repeat(current)]);
    const successful = attempts.find(({ status }) => status === 200);
    assert.ok(successful);
    const stale = attempts.find(({ status }) => status !== 200);
    assert.ok(stale);
    error(stale, 409, "CART_CHANGED");
    assert.deepEqual(
      successful.json.items.map(
        (item: { dish_id: string; quantity: number }) => [
          item.dish_id,
          item.quantity,
        ],
      ),
      [
        ["D0001", 2],
        ["D0010", 1],
      ],
    );
    assert.equal(successful.json.total, purchase.json.total + 1);
    error(await repeat(successful.json.cart_version), 409, "CART_NOT_EMPTY");
    assert.equal(await db.order.count({ where: { userId } }), 1);
    assert.equal(await db.confirmation.count({ where: { userId } }), 1);
  } finally {
    await db.$transaction([
      db.restaurant.update({
        where: { id: dish.restaurantId },
        data: { isOpen: true },
      }),
      db.dish.update({
        where: { id: dish.id },
        data: { pricePaise: dish.pricePaise },
      }),
    ]);
  }
});

test("persisted timestamps recover simulator stages and cancellations remain terminal", async () => {
  const { token } = await evalUser();
  const order = (await place(token, await ready(token))).json;
  const orderPath = `/orders/${order.order_id}`;
  const from = Date.now();
  const adjust = (age: number, orderId: string) => {
    const createdAt = new Date(from - age);
    const transitions = [
      ["PLACED", 0],
      ["ACCEPTED", 5000],
      ["PREPARING", 15000],
      ["OUT_FOR_DELIVERY", 35000],
      ["DELIVERED", 60000],
    ] as const;
    return db.$transaction([
      db.order.update({ where: { id: orderId }, data: { createdAt } }),
      ...transitions.map(([status, delay]) =>
        db.orderStatusEvent.updateMany({
          where: { orderId, status },
          data: { occurredAt: new Date(createdAt.getTime() + delay) },
        }),
      ),
    ]);
  };
  const initial = await call(orderPath, token);
  assert.equal(initial.json.status, "PLACED");
  await adjust(6000, order.order_id);
  assert.equal((await call(orderPath, token)).json.status, "ACCEPTED");
  await adjust(16_000, order.order_id);
  assert.equal((await call(orderPath, token)).json.status, "PREPARING");
  await adjust(36_000, order.order_id);
  error(
    await call(orderPath + "/cancel", token, "POST"),
    409,
    "CANCELLATION_UNAVAILABLE",
  );
  assert.equal((await call(orderPath, token)).json.status, "OUT_FOR_DELIVERY");
  await adjust(61_000, order.order_id);
  // A fresh HTTP server uses only persisted state to recover the last transition.
  const restarted = await startServer({
    NODE_ENV: "test",
    PORT: "0",
    DATABASE_URL: databaseUrl,
  });
  try {
    const address = restarted.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api${orderPath}`,
      { headers: { Authorization: token } },
    );
    const delivered = await response.json();
    assert.equal(delivered.status, "DELIVERED");
    assert.deepEqual(
      delivered.timeline.map(({ status }: { status: string }) => status),
      ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"],
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      restarted.close((error) => (error ? reject(error) : resolve())),
    );
  }
  const cancellable = (await place(token, await ready(token))).json;
  const cancel = `/orders/${cancellable.order_id}/cancel`;
  const cancelled = await call(cancel, token, "POST");
  assert.equal(cancelled.json.status, "CANCELLED");
  await adjust(120_000, cancellable.order_id);
  const repeat = await call(cancel, token, "POST");
  assert.deepEqual(
    repeat.json.timeline.map(({ status }: { status: string }) => status),
    ["PLACED", "CANCELLED"],
  );
  assert.equal(
    (await call(`/orders/${cancellable.order_id}`, token)).json.status,
    "CANCELLED",
  );
});

test("browser cart edits reject a stale version while compatible MCP-style edits still work", async () => {
  const { token } = await evalUser();
  const first = await add(token);
  const cartVersion = first.json.cart_version;
  assert.equal((await add(token)).status, 200);
  const item = "/cart/items/D0001";
  error(
    await call(item, token, "PATCH", {
      quantity: 3,
      cart_version: cartVersion,
    }),
    409,
    "CART_CHANGED",
  );
  error(
    await call(item + "?cart_version=" + cartVersion, token, "DELETE"),
    409,
    "CART_CHANGED",
  );
  const current = await call("/cart", token);
  assert.equal(current.json.items[0].quantity, 2);
  assert.equal(
    (
      await call(item, token, "PATCH", {
        quantity: 1,
        cart_version: current.json.cart_version,
      })
    ).status,
    200,
  );
});

test("an explicit restaurant switch is versioned and keeps the original cart if the replacement fails", async () => {
  const { token } = await evalUser({ allergens: ["peanut"] });
  const cart = (await add(token, "D0001", 1, { max_total: 400 })).json;
  const replace = (dishId: string, version: number) =>
    call("/cart/switch", token, "POST", {
      dish_id: dishId,
      cart_version: version,
      confirm_clear: true,
    });
  error(await replace("D0151", cart.cart_version - 1), 409, "CART_CHANGED");
  error(await replace("D0301", cart.cart_version), 409, "RESTAURANT_CLOSED");
  assert.deepEqual((await call("/cart", token)).json, cart);
  const switched = await replace("D0151", cart.cart_version);
  assert.equal(switched.status, 200);
  assert.equal(switched.json.items[0].dish_id, "D0151");
  assert.equal(switched.json.profile_budget, cart.profile_budget);
  assert.deepEqual(switched.json.constraints, {});
});

test("owned order events push persisted timelines and reconnect with the latest snapshot", async () => {
  const owner = await evalUser();
  const other = await evalUser();
  const created = await place(owner.token, await ready(owner.token));
  assert.equal(created.status, 201);
  assert.equal((await call("/orders")).status, 401);
  assert.equal((await call("/orders/events")).status, 401);
  assert.deepEqual((await call("/orders", other.token)).json.orders, []);
  const orderId = created.json.order_id;

  async function listen(token: string) {
    const abort = new AbortController();
    const response = await fetch(base + "/orders/events", {
      headers: { Authorization: token },
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
    });
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-type") ?? "",
      /^text\/event-stream/,
    );
    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let pending = "";
    return {
      async snapshot() {
        for (;;) {
          const position = pending.indexOf("\n\n");
          if (position >= 0) {
            const frame = pending.slice(0, position);
            pending = pending.slice(position + 2);
            const data = frame
              .split("\n")
              .find((line) => line.startsWith("data: "));
            if (frame.startsWith("event: orders") && data)
              return JSON.parse(data.slice(6));
          } else {
            const chunk = await reader.read();
            assert.ok(
              !chunk.done,
              "Order stream stopped before delivering its snapshot",
            );
            pending += chunk.value;
          }
        }
      },
      close() {
        abort.abort();
      },
    };
  }

  const stream = await listen(owner.token);
  try {
    assert.equal((await stream.snapshot()).orders[0].status, "PLACED");
    const createdAt = new Date(Date.now() - 61_000);
    await db.order.update({
      where: { id: orderId },
      data: {
        createdAt,
        events: {
          updateMany: {
            where: { status: "PLACED" },
            data: { occurredAt: createdAt },
          },
        },
      },
    });
    const changed = (await stream.snapshot()).orders[0];
    assert.equal(changed.status, "DELIVERED");
    assert.deepEqual(
      changed.timeline.map((event: { status: string }) => event.status),
      ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"],
    );
  } finally {
    stream.close();
  }
  const reconnect = await listen(owner.token);
  const foreign = await listen(other.token);
  try {
    assert.equal((await reconnect.snapshot()).orders[0].status, "DELIVERED");
    assert.deepEqual((await foreign.snapshot()).orders, []);
  } finally {
    reconnect.close();
    foreign.close();
  }
});

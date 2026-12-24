import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { after, before, test, type TestContext } from "node:test";
import { allergenSchema, dietSchema, EVAL_TOKEN_PATH } from "@twiggy/contracts";
import { createApp } from "../../apps/api/src/app.ts";
import { identityRouter } from "../../apps/api/src/auth/routes.ts";
import { authenticateBearer } from "../../apps/api/src/auth/sessions.ts";
import { loadConfig } from "../../apps/api/src/config.ts";
import { createDatabase } from "../../apps/api/src/db.ts";
import { seedDatabase } from "../../prisma/seed.ts";
import { readDataset } from "../../scripts/dataset.ts";
import {
  TEST_DATABASE_NAME,
  testDatabaseUrl,
} from "../../scripts/test-database.ts";

const db = createDatabase(testDatabaseUrl(process.env));
const createdUsers = new Set<string>();
const validPassword = "fictional integration password";
const origin = "http://127.0.0.1:5173";

before(async () => {
  const rows = await db.$queryRaw<
    { name: string }[]
  >`SELECT current_database() as name`;
  assert.equal(rows[0]?.name, TEST_DATABASE_NAME);
  await seedDatabase(db);
});

after(async () => {
  try {
    if (createdUsers.size > 0) {
      const userIds = [...createdUsers];
      await db.$transaction([
        db.confirmation.deleteMany({ where: { userId: { in: userIds } } }),
        db.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);
    }
  } finally {
    await db.$disconnect();
  }
});

async function serve(context: TestContext, secure = false) {
  const allowed = secure ? "https://genie.example.test" : origin;
  const app = createApp(loadConfig({ NODE_ENV: "test", PORT: "0" }), {
    apiRoutes: identityRouter(db, { secure, origins: [allowed] }),
  });
  const server = app.listen(0, "127.0.0.1");
  context.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  return { base, allowed };
}

function jsonRequest(
  base: string,
  path: string,
  method: string,
  payload: unknown,
  headers: Record<string, string> = {},
) {
  return fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });
}

async function signup(base: string, allowed = origin) {
  const email = `test-${randomUUID()}@example.test`;
  const signupRequest = {
    email: ` ${email.toUpperCase()} `,
    password: validPassword,
    profile: {
      display_name: "Local Test",
      address: "Synthetic address",
      city: "bAngaLoRE",
      diet: "nonveg",
      allergens: [],
      latitude: 13,
      longitude: 77.6,
      budget: 500,
    },
  };
  const response = await jsonRequest(
    base,
    "/api/auth/signup",
    "POST",
    signupRequest,
    { Origin: allowed },
  );
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  const account = await db.user.findUniqueOrThrow({
    where: { email },
    include: { cart: true },
  });
  createdUsers.add(account.id);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie);
  const [cookie] = setCookie.split(";");
  assert.ok(cookie);
  return { email, signupRequest, setCookie, cookie, account, body, response };
}

async function issueToken(base: string, payload: unknown) {
  const response = await jsonRequest(base, EVAL_TOKEN_PATH, "POST", payload);
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(Object.keys(body), ["token"]);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const authorization = `Bearer ${body.token}`;
  const session = await authenticateBearer(db, authorization);
  createdUsers.add(session.userId);
  return { authorization, token: body.token as string, ...session };
}

test("demo sessions enforce browser origin, expire, and own independent carts", async (context) => {
  const { base, allowed } = await serve(context, true);
  const demoUrl = base + "/api/auth/demo";
  const start = (headers?: Record<string, string>) =>
    fetch(demoUrl, { method: "POST", headers });
  assert.equal((await start()).status, 403);
  assert.equal((await start({ Origin: "https://untrusted.test" })).status, 403);

  async function demo() {
    const response = await start({ Origin: allowed });
    assert.equal(response.status, 201);
    const header = response.headers.get("set-cookie") ?? "";
    const cookie = header.split(";")[0] ?? "";
    const token = cookie.slice(cookie.indexOf("=") + 1);
    const session = await db.session.findUniqueOrThrow({
      where: { tokenDigest: createHash("sha256").update(token).digest("hex") },
      include: { user: { include: { cart: true } } },
    });
    createdUsers.add(session.userId);
    assert.match(header, /^__Host-twiggy_session=/);
    assert.match(header, /; HttpOnly; Secure; SameSite=Strict/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(session.kind, "BROWSER");
    assert.equal(session.user.email, null);
    assert.equal(session.user.passwordHash, null);
    assert.ok(session.user.cart);
    const remaining = session.expiresAt.getTime() - Date.now();
    assert.ok(remaining > 7_190_000 && remaining <= 7_200_000);
    const { profile } = await response.json();
    assert.equal(profile.city, "Bengaluru");
    assert.equal(profile.diet, "veg");
    assert.deepEqual(profile.allergens, ["peanut"]);
    assert.equal(profile.budget, 800);
    await assert.rejects(authenticateBearer(db, `Bearer ${token}`));
    return { session, cookie };
  }

  const first = await demo();
  const second = await demo();
  assert.notEqual(first.session.userId, second.session.userId);
  assert.notEqual(first.session.user.cart?.id, second.session.user.cart?.id);
  const repeated = await start({ Origin: allowed, Cookie: first.cookie });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.headers.get("set-cookie"), null);
  const profile = () =>
    fetch(base + "/api/profile", { headers: { Cookie: first.cookie } });
  assert.equal((await profile()).status, 200);
  await db.session.update({
    where: { tokenDigest: first.session.tokenDigest },
    data: {
      createdAt: new Date(Date.now() - 7_200_000),
      expiresAt: new Date(Date.now() - 1_000),
    },
  });
  assert.equal((await profile()).status, 401);
});

test("signup and login normalize email, hash the password, and rotate browser session credentials", async (context) => {
  const { base } = await serve(context);
  const { account, email, signupRequest, setCookie, cookie, body, response } =
    await signup(base);
  assert.ok(account.cart);
  assert.match(
    account.passwordHash ?? "",
    /^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/,
  );
  assert.ok(!JSON.stringify(account).includes(validPassword));
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(body.profile.city, "Bengaluru");
  assert.deepEqual(body.profile.delivery_location, {
    latitude: 13,
    longitude: 77.6,
    source: "profile",
  });
  const duplicate = await jsonRequest(
    base,
    "/api/auth/signup",
    "POST",
    signupRequest,
    { Origin: origin },
  );
  assert.equal(duplicate.status, 409);
  assert.equal(await db.user.count({ where: { email } }), 1);

  const goodLogin = await jsonRequest(
    base,
    "/api/auth/login",
    "POST",
    { email, password: validPassword },
    { Origin: origin },
  );
  assert.equal(goodLogin.status, 200);
  assert.notEqual(goodLogin.headers.get("set-cookie")?.split(";")[0], cookie);
  await goodLogin.json();

  const badLogins = await Promise.all(
    [email, "missing@example.test"].map((loginEmail) =>
      jsonRequest(
        base,
        "/api/auth/login",
        "POST",
        { email: loginEmail, password: "wrong password" },
        { Origin: origin },
      ),
    ),
  );
  for (const bad of badLogins) assert.equal(bad.status, 401);
  const [first, second] = await Promise.all(badLogins.map((bad) => bad.json()));
  assert.deepEqual(first, second);
});

test("browser sessions reject cross-origin writes, expire server-side, and revoke on logout", async (context) => {
  const { base } = await serve(context);
  const { cookie } = await signup(base);
  const { cookie: otherCookie } = await signup(base);
  assert.equal(
    (await fetch(base + "/api/profile", { headers: { Cookie: cookie } }))
      .status,
    200,
  );
  assert.equal((await fetch(base + "/api/profile")).status, 401);
  const foreign = await jsonRequest(
    base,
    "/api/profile",
    "PATCH",
    { city: "Pune" },
    { Cookie: cookie, Origin: "https://foreign.example" },
  );
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  assert.equal(
    (
      await jsonRequest(
        base,
        "/api/profile",
        "PATCH",
        { city: "Pune" },
        { Cookie: cookie },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(base + "/api/auth/logout", {
        method: "POST",
        headers: { Cookie: cookie },
      })
    ).status,
    403,
  );

  const browserToken = cookie.slice(cookie.indexOf("=") + 1);
  assert.equal(
    (
      await fetch(base + "/api/profile", {
        headers: { Authorization: `Bearer ${browserToken}`, Cookie: cookie },
      })
    ).status,
    401,
  );
  const logout = await fetch(base + "/api/auth/logout", {
    method: "POST",
    headers: { Cookie: cookie, Origin: origin },
  });
  assert.equal(logout.status, 204);
  assert.match(
    logout.headers.get("set-cookie") ?? "",
    /Expires=Thu, 01 Jan 1970/i,
  );
  assert.equal(
    (await fetch(base + "/api/profile", { headers: { Cookie: cookie } }))
      .status,
    401,
  );

  const otherToken = otherCookie.slice(otherCookie.indexOf("=") + 1);
  const now = Date.now();
  await db.session.update({
    where: {
      tokenDigest: createHash("sha256").update(otherToken).digest("hex"),
    },
    data: { createdAt: new Date(now - 5000), expiresAt: new Date(now - 1000) },
  });
  assert.equal(
    (await fetch(base + "/api/profile", { headers: { Cookie: otherCookie } }))
      .status,
    401,
  );
});

test("production session cookies are host-only, Secure, HttpOnly and SameSite Strict", async (context) => {
  const { base, allowed } = await serve(context, true);
  const { setCookie } = await signup(base, allowed);
  assert.match(setCookie, /^__Host-twiggy_session=/);
  assert.match(setCookie, /; Path=\//);
  assert.match(setCookie, /; Secure(?:;|$)/);
  assert.match(setCookie, /; HttpOnly(?:;|$)/);
  assert.match(setCookie, /; SameSite=Strict(?:;|$)/);
  assert.doesNotMatch(setCookie, /; Domain=/);
});

test("evaluator provisioning covers all four diets, all recorded allergens and isolated carts", async (context) => {
  const { base } = await serve(context);
  const expectedAllergens = [...allergenSchema.options].sort();
  const sessions = await Promise.all(
    dietSchema.options.map((diet) =>
      issueToken(base, {
        diet,
        allergens: [
          "Peanuts",
          " dairy ",
          "gluten",
          "soy",
          "Tree Nuts",
          "egg",
          "shellfish",
        ],
        city: " pUnE ",
        budget: 0,
      }),
    ),
  );
  const sameProfile = await issueToken(base, {
    diet: "veg",
    allergens: expectedAllergens,
    city: "Pune",
    budget: 0,
  });
  const all = [...sessions, sameProfile];
  assert.equal(new Set(all.map(({ userId }) => userId)).size, 5);
  assert.equal(new Set(all.map(({ authorization }) => authorization)).size, 5);
  const carts = await db.cart.findMany({
    where: { userId: { in: all.map(({ userId }) => userId) } },
    include: { items: true, user: true },
  });
  assert.equal(carts.length, 5);
  for (const cart of carts) {
    assert.deepEqual(cart.items, []);
    assert.equal(cart.user.kind, "EVAL");
    assert.equal(cart.user.email, null);
    assert.equal(cart.user.passwordHash, null);
  }

  for (const [index, session] of sessions.entries()) {
    const response = await fetch(base + "/api/profile", {
      headers: { Authorization: session.authorization },
    });
    assert.equal(response.status, 200);
    const { profile } = await response.json();
    assert.equal(profile.diet, dietSchema.options[index]);
    assert.deepEqual(profile.allergens, expectedAllergens);
    assert.equal(profile.budget, 0);
    assert.equal(profile.address, null);
    assert.deepEqual(profile.delivery_location, {
      latitude: 18.5204,
      longitude: 73.8567,
      source: "city_center",
    });
  }

  const first = all[0];
  assert.ok(first);
  const spoofed = await jsonRequest(
    base,
    "/api/profile",
    "PATCH",
    { user_id: sameProfile.userId, budget: 20 },
    {
      Authorization: first.authorization,
    },
  );
  assert.equal(spoofed.status, 400);
  const modified = await jsonRequest(
    base,
    `/api/profile?user_id=${sameProfile.userId}`,
    "PATCH",
    { budget: 29.99 },
    {
      Authorization: first.authorization,
    },
  );
  assert.equal(modified.status, 200);
  assert.equal((await modified.json()).profile.budget, 29.99);
  assert.equal(
    (await db.profile.findUniqueOrThrow({ where: { userId: first.userId } }))
      .budgetPaise,
    2999,
  );
  assert.equal(
    (
      await db.profile.findUniqueOrThrow({
        where: { userId: sameProfile.userId },
      })
    ).budgetPaise,
    0,
  );
  assert.equal(
    await db.session.count({ where: { tokenDigest: first.token } }),
    0,
  );
  assert.equal(
    (
      await fetch(base + "/api/profile", {
        headers: { Cookie: `twiggy_session=${first.token}` },
      })
    ).status,
    401,
  );

  const now = Date.now();
  await db.session.update({
    where: { tokenDigest: sameProfile.tokenDigest },
    data: { createdAt: new Date(now - 5000), expiresAt: new Date(now - 1000) },
  });
  await assert.rejects(
    () => authenticateBearer(db, sameProfile.authorization),
    { status: 401 },
  );
  assert.equal(
    (
      await fetch(base + "/api/profile", {
        headers: { Authorization: sameProfile.authorization },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(base + "/api/profile", {
        headers: { Authorization: "Bearer invalid" },
      })
    ).status,
    401,
  );
});

test("invalid evaluator profiles are rejected, with a default for omitted budget only", async (context) => {
  const { base } = await serve(context);
  const valid = { diet: "veg", allergens: [], city: "Delhi" };
  const session = await issueToken(base, valid);
  const data = await db.profile.findUniqueOrThrow({
    where: { userId: session.userId },
  });
  assert.equal(data.budgetPaise, 50_000);
  for (const payload of [
    { ...valid, diet: "vegetarian" },
    { ...valid, allergens: ["unknown"] },
    { ...valid, city: "Kolkata" },
    { ...valid, budget: -1 },
    { ...valid, budget: "500" },
    { ...valid, budget: 1.001 },
    { ...valid, budget: 100001 },
    { ...valid, user_id: session.userId },
  ]) {
    const invalid = await jsonRequest(base, EVAL_TOKEN_PATH, "POST", payload);
    assert.equal(invalid.status, 400, JSON.stringify(payload));
    assert.equal((await invalid.json()).error.code, "INVALID_INPUT");
  }
  const plain = await fetch(base + EVAL_TOKEN_PATH, {
    method: "POST",
    body: JSON.stringify(valid),
  });
  assert.equal(plain.status, 415);
});

test("profile changes serialize, revoke stale confirmations, and preserve unsafe cart lines for correction", async (context) => {
  const { base } = await serve(context);
  const { account, cookie } = await signup(base);
  const headers = { Cookie: cookie, Origin: origin };
  assert.ok(account.cart);
  const { id: cartId, version } = account.cart;
  const dish = await db.dish.findFirstOrThrow({
    where: {
      vegType: "nonveg",
      allergens: { has: "peanut" },
      restaurant: { city: "Bengaluru", isOpen: true },
    },
  });
  await db.cart.update({
    where: { id: cartId },
    data: {
      restaurantId: dish.restaurantId,
      items: { create: { dishId: dish.id, quantity: 1 } },
    },
  });
  const confirmation = await db.confirmation.create({
    data: {
      id: randomUUID(),
      cartId,
      userId: account.id,
      cartVersion: version,
      profileVersion: 1,
      totalPaise: dish.pricePaise,
      snapshot: {},
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  assert.equal(
    (
      await jsonRequest(
        base,
        "/api/profile",
        "PATCH",
        { latitude: 12 },
        headers,
      )
    ).status,
    400,
  );
  const renamed = await jsonRequest(
    base,
    "/api/profile",
    "PATCH",
    { display_name: "Updated" },
    headers,
  );
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).profile.budget, 500);
  assert.equal(
    (
      await db.confirmation.findUniqueOrThrow({
        where: { id: confirmation.id },
      })
    ).invalidatedAt,
    null,
  );

  const edited = await Promise.all([
    jsonRequest(
      base,
      "/api/profile",
      "PATCH",
      { city: "Pune", address: "New synthetic address" },
      headers,
    ),
    jsonRequest(
      base,
      "/api/profile",
      "PATCH",
      { diet: "jain", allergens: ["peanuts"], budget: 1 },
      headers,
    ),
  ]);
  for (const response of edited) {
    assert.equal(response.status, 200);
    await response.json();
  }
  const profile = await db.profile.findUniqueOrThrow({
    where: { userId: account.id },
  });
  assert.equal(profile.consentVersion, 3);
  assert.equal(profile.city, "Pune");
  assert.equal(profile.diet, "jain");
  assert.equal(profile.latitude, null);
  assert.equal(profile.longitude, null);
  assert.equal(profile.budgetPaise, 100);
  const cart = await db.cart.findUniqueOrThrow({
    where: { id: cartId },
    include: { items: true },
  });
  assert.equal(cart.version, version + 2);
  assert.equal(cart.items.length, 1);
  assert.deepEqual(cart.validationIssues, [
    { code: "RESTAURANT_UNAVAILABLE", dish_id: dish.id },
    { code: "DIET_VIOLATION", dish_id: dish.id },
    { code: "ALLERGEN_VIOLATION", dish_id: dish.id },
    { code: "BUDGET_EXCEEDED" },
  ]);
  assert.ok(
    (
      await db.confirmation.findUniqueOrThrow({
        where: { id: confirmation.id },
      })
    ).invalidatedAt,
  );
});

test("seeding twice preserves existing users and all source catalogue values", async (context) => {
  const { base } = await serve(context);
  const { account } = await signup(base);
  assert.deepEqual(await seedDatabase(db), { restaurants: 120, dishes: 3000 });
  assert.deepEqual(await seedDatabase(db), { restaurants: 120, dishes: 3000 });
  assert.ok(await db.user.findUnique({ where: { id: account.id } }));
  assert.equal(await db.cart.count({ where: { userId: account.id } }), 1);
  const firstDish = await db.dish.findUniqueOrThrow({ where: { id: "D0001" } });
  assert.equal(firstDish.restaurantId, "R001");
  assert.equal(firstDish.pricePaise, 34300);
  assert.deepEqual(firstDish.allergens, []);
  const [source, savedRestaurants, savedDishes] = await Promise.all([
    readDataset(),
    db.restaurant.findMany(),
    db.dish.findMany(),
  ]);
  const restaurants = new Map(savedRestaurants.map((row) => [row.id, row]));
  for (const {
    lat,
    lng,
    open_hours,
    is_open,
    price_band,
    ...row
  } of source.restaurants) {
    assert.ok(
      isDeepStrictEqual(restaurants.get(row.id), {
        ...row,
        latitude: lat,
        longitude: lng,
        openHours: open_hours,
        isOpen: is_open,
        priceBand: price_band,
      }),
      `Restaurant fixture differs for ${row.id}`,
    );
  }
  const dishes = new Map(savedDishes.map((row) => [row.id, row]));
  for (const {
    restaurant_id,
    veg_type,
    jain_friendly,
    spice_level,
    price,
    prep_minutes,
    ...row
  } of source.dishes) {
    assert.ok(
      isDeepStrictEqual(dishes.get(row.id), {
        ...row,
        restaurantId: restaurant_id,
        vegType: veg_type,
        jainFriendly: jain_friendly,
        spiceLevel: spice_level,
        pricePaise: price * 100,
        prepMinutes: prep_minutes,
      }),
      `Dish fixture differs for ${row.id}`,
    );
  }
});

test("browser auth rate limiter rejects a burst at the documented limit", async (context) => {
  const { base } = await serve(context);
  for (let index = 0; index < 17; index++) {
    const response = await jsonRequest(
      base,
      "/api/auth/login",
      "POST",
      {},
      { Origin: origin },
    );
    assert.equal(response.status, index < 16 ? 400 : 429);
    if (index === 16)
      assert.equal((await response.json()).error.code, "RATE_LIMITED");
    else await response.json();
  }
});

test("database constraints reject foreign cart ownership and invalid quantities", async (context) => {
  const { base } = await serve(context);
  const first = await signup(base);
  const second = await signup(base);
  assert.ok(first.account.cart && second.account.cart);
  const cartId = first.account.cart.id;
  await assert.rejects(
    db.confirmation.create({
      data: {
        id: randomUUID(),
        cartId,
        userId: second.account.id,
        cartVersion: 1,
        profileVersion: 1,
        totalPaise: 100,
        snapshot: {},
        expiresAt: new Date(Date.now() + 60_000),
      },
    }),
    { code: "P2003" },
  );
  await assert.rejects(
    db.cartItem.create({ data: { cartId, dishId: "D0001", quantity: 0 } }),
  );
  assert.equal(await db.cartItem.count({ where: { cartId } }), 0);
  assert.equal(await db.confirmation.count({ where: { cartId } }), 0);
});

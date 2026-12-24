import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  LATEST_PROTOCOL_VERSION,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import {
  EVAL_TOKEN_PATH,
  MCP_PATH,
  REQUIRED_MCP_TOOLS,
} from "@twiggy/contracts";
import {
  cartOutputSchema,
  challengeErrorSchema,
  menuOutputSchema,
  mealSuggestionsOutputSchema,
  usualDishesOutputSchema,
  orderOutputSchema,
  previewOutputSchema,
  profileOutputSchema,
  searchOutputSchema,
  toolErrorSchema,
} from "@twiggy/contracts/mcp";
import type { z } from "zod";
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
const trustedOrigin = "https://genie.example.test";
const accept = "application/json, text/event-stream";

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
    APP_ORIGINS: trustedOrigin,
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  base = `http://127.0.0.1:${address.port}`;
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

async function user(
  profile: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
  } = {},
) {
  const response = await fetch(base + EVAL_TOKEN_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
      ...profile,
    }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(Object.keys(result), ["token"]);
  const authorization = `Bearer ${result.token}`;
  const session = await authenticateBearer(db, authorization);
  users.add(session.userId);
  return { authorization, ...session };
}

async function connect(context: TestContext, authorization: string) {
  const transport = new StreamableHTTPClientTransport(
    new URL(base + MCP_PATH),
    {
      requestInit: { headers: { Authorization: authorization } },
    },
  );
  const client = new Client({
    name: "twiggy-integration-client",
    version: "1.0.0",
  });
  context.after(() => client.close());
  await client.connect(transport);
  assert.equal(transport.sessionId, undefined);
  return client;
}

const invoke = (client: Client, name: string, args?: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });

function result<T>(
  value: Awaited<ReturnType<typeof invoke>>,
  schema: z.ZodType<T>,
) {
  const tool = value as CallToolResult;
  assert.equal(
    tool.isError,
    undefined,
    (tool.content[0] as { text?: string } | undefined)?.text,
  );
  assert.deepEqual(tool.content, [
    { type: "text", text: JSON.stringify(tool.structuredContent) },
  ]);
  return schema.parse(tool.structuredContent);
}

function error(value: Awaited<ReturnType<typeof invoke>>, expected: string) {
  const tool = value as CallToolResult;
  assert.equal(tool.isError, true);
  const body = toolErrorSchema.loose().parse(tool.structuredContent);
  assert.equal(body.error.code, expected);
  assert.deepEqual(tool.content, [
    { type: "text", text: JSON.stringify(tool.structuredContent) },
  ]);
}

function post(
  method: string,
  auth?: string,
  extraHeaders?: Record<string, string>,
  payload?: string,
) {
  return fetch(base + MCP_PATH, {
    method: "POST",
    headers: {
      Accept: accept,
      "Content-Type": "application/json",
      ...(auth ? { Authorization: auth } : {}),
      ...extraHeaders,
    },
    body: payload ?? JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
  });
}

async function ready(client: Client, dish = "D0001", quantity = 1) {
  result(
    await invoke(client, "add_to_cart", { dish_id: dish, quantity }),
    cartOutputSchema,
  );
  return result(await invoke(client, "preview_order"), previewOutputSchema);
}

test("an official Streamable HTTP client initializes and discovers typed canonical and supporting tools", async (context) => {
  const identity = await user();
  const client = await connect(context, identity.authorization);
  assert.equal(client.getServerVersion()?.name, "twiggy-genie");
  assert.equal(client.getServerCapabilities()?.tools?.listChanged, false);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 17);
  assert.equal(new Set(tools.map(({ name }) => name)).size, tools.length);
  for (const name of REQUIRED_MCP_TOOLS) {
    const found = tools.find((tool) => tool.name === name);
    assert.ok(found, name);
    assert.equal(found.inputSchema.type, "object");
    assert.equal(found.inputSchema.additionalProperties, false);
    assert.equal(found.outputSchema?.type, "object");
    const variants = found.outputSchema?.oneOf;
    assert.ok(Array.isArray(variants));
    assert.ok(variants.length >= 2);
    assert.ok(variants[0]?.required?.length);
    assert.deepEqual(variants[1]?.required, ["error"]);
    assert.equal(found.annotations?.openWorldHint, false);
  }
  const menuTool = tools.find(({ name }) => name === "get_menu");
  assert.deepEqual(menuTool?.inputSchema.required, ["restaurant_id"]);
  const placeTool = tools.find(({ name }) => name === "place_order");
  assert.deepEqual(placeTool?.inputSchema.required, ["confirmation_id"]);
  assert.equal(placeTool?.annotations?.destructiveHint, true);
  assert.equal(
    tools.find(({ name }) => name === "view_cart")?.annotations?.readOnlyHint,
    true,
  );
  await assert.rejects(
    () => invoke(client, "unknown_tool"),
    /Unknown Twiggy tool/,
  );
});

test("transport enforces bearer auth, Origin, methods and MCP headers for every request", async () => {
  const identity = await user();
  for (const method of ["GET", "DELETE", "POST"]) {
    const unauthorized = await fetch(base + MCP_PATH, {
      method,
      headers: { Accept: accept },
    });
    assert.equal(unauthorized.status, 401);
    assert.match(unauthorized.headers.get("www-authenticate") ?? "", /^Bearer/);
    assert.equal((await unauthorized.json()).jsonrpc, "2.0");

    const invalid = await fetch(base + MCP_PATH, {
      method,
      headers: { Accept: accept, Authorization: "Bearer invalid" },
    });
    assert.equal(invalid.status, 401);
    await invalid.json();

    const foreign = await fetch(base + MCP_PATH, {
      method,
      headers: {
        Accept: accept,
        Authorization: identity.authorization,
        Origin: "https://foreign.example.test",
      },
    });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers.get("access-control-allow-origin"), null);
    await foreign.json();
  }
  for (const method of ["GET", "DELETE", "PUT"]) {
    const response = await fetch(base + MCP_PATH, {
      method,
      headers: { Accept: accept, Authorization: identity.authorization },
    });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "POST");
    await response.json();
  }

  const wrongType = await post("ping", identity.authorization, {
    "Content-Type": "text/plain",
  });
  assert.equal(wrongType.status, 415);
  await wrongType.json();
  const wrongAccept = await post("ping", identity.authorization, {
    Accept: "application/json",
  });
  assert.equal(wrongAccept.status, 406);
  await wrongAccept.json();
  const wrongVersion = await post("ping", identity.authorization, {
    "MCP-Protocol-Version": "3000-01-01",
  });
  assert.equal(wrongVersion.status, 400);
  await wrongVersion.json();
  const malformed = await post(
    "ping",
    identity.authorization,
    {},
    '{ "jsonrpc":',
  );
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, -32700);
  const tooLarge = await post(
    "ping",
    identity.authorization,
    {},
    JSON.stringify({ text: "a".repeat(32768) }),
  );
  assert.equal(tooLarge.status, 413);
  assert.equal((await tooLarge.json()).error.code, -32600);

  const initialized = await post(
    "initialize",
    identity.authorization,
    { Origin: trustedOrigin },
    JSON.stringify({
      jsonrpc: "2.0",
      id: 8,
      method: "initialize",
      params: {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "wire-test", version: "1.0.0" },
      },
    }),
  );
  assert.equal(initialized.status, 200);
  assert.equal(initialized.headers.get("mcp-session-id"), null);
  assert.equal(
    (await initialized.json()).result.protocolVersion,
    LATEST_PROTOCOL_VERSION,
  );

  const notify = await post(
    "notifications/initialized",
    identity.authorization,
    { "MCP-Protocol-Version": LATEST_PROTOCOL_VERSION },
    JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  );
  assert.equal(notify.status, 202);
  assert.equal(await notify.text(), "");

  await db.session.update({
    where: { tokenDigest: identity.tokenDigest },
    data: { createdAt: new Date(1), expiresAt: new Date(2) },
  });
  const expired = await post("ping", identity.authorization);
  assert.equal(expired.status, 401);
  await expired.json();
});

test("MCP reads seeded catalogue data and rejects direct unsafe mutations with structured errors", async (context) => {
  const identity = await user();
  const client = await connect(context, identity.authorization);
  const matches = result(
    await invoke(client, "search_restaurants", {
      city: "bangalore",
      max_total: 500,
    }),
    searchOutputSchema,
  );
  assert.ok(matches.restaurants.length);
  for (const restaurant of matches.restaurants) {
    assert.equal(restaurant.city, "Bengaluru");
    assert.ok(
      restaurant.matching_dishes.every(
        (dish) =>
          dish.veg_type === "veg" && !dish.listed_allergens?.includes("peanut"),
      ),
    );
  }

  const r001 = result(
    await invoke(client, "get_menu", { restaurant_id: "R001", limit: 25 }),
    menuOutputSchema,
  );
  assert.equal(r001.restaurant.restaurant_id, "R001");
  assert.ok(
    r001.dishes.some(
      ({ dish_id, price }) => dish_id === "D0001" && price === 343,
    ),
  );
  const hostile = await db.restaurant.findUniqueOrThrow({
    where: { id: "R007" },
    select: { description: true },
  });
  const annotated = result(
    await invoke(client, "get_menu", {
      restaurant_id: "R007",
      include_ineligible: true,
      limit: 25,
    }),
    menuOutputSchema,
  );
  assert.ok(!JSON.stringify(annotated).includes(hostile.description));
  assert.ok(
    annotated.dishes.some(
      (dish) => !dish.eligible && dish.reasons.includes("DIET_VIOLATION"),
    ),
  );
  assert.deepEqual(
    result(await invoke(client, "get_profile"), profileOutputSchema),
    {
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    },
  );

  const exactMenu = result(
    await invoke(client, "get_menu", {
      restaurant_id: "R001",
      dish_id: "D0010",
      include_ineligible: true,
    }),
    menuOutputSchema,
  );
  assert.deepEqual(
    exactMenu.dishes.map(({ dish_id }) => dish_id),
    ["D0010"],
  );
  assert.equal(exactMenu.dishes[0]?.eligible, false);
  error(
    await invoke(client, "add_to_cart", {
      dish_id: "D0001",
      restaurant_id: "R002",
    }),
    "RESTAURANT_UNAVAILABLE",
  );
  error(
    await invoke(client, "add_to_cart", { dish_id: "D0010" }),
    "ALLERGEN_VIOLATION",
  );
  error(
    await invoke(client, "add_to_cart", {
      dish_id: "D0002",
      constraints: { diet: "nonveg" },
    }),
    "DIET_VIOLATION",
  );
  error(
    await invoke(client, "add_to_cart", { dish_id: "D0301" }),
    "RESTAURANT_CLOSED",
  );
  error(
    await invoke(client, "add_to_cart", { dish_id: "D0001", quantity: 2 }),
    "BUDGET_EXCEEDED",
  );
  for (const quantity of [-1, 0, 1.5, 100]) {
    error(
      await invoke(client, "add_to_cart", { dish_id: "D0001", quantity }),
      "INVALID_INPUT",
    );
  }
  error(
    await invoke(client, "add_to_cart", {
      dish_id: "D0001",
      user_id: identity.userId,
    }),
    "INVALID_INPUT",
  );
  error(
    await invoke(client, "view_cart", { user_id: identity.userId }),
    "INVALID_INPUT",
  );
  error(
    await invoke(client, "get_menu", {
      restaurant_id: "R001",
      spice_min: 4,
      spice_max: 1,
    }),
    "INVALID_INPUT",
  );
  assert.deepEqual(
    result(await invoke(client, "view_cart"), cartOutputSchema).items,
    [],
  );
});

test("MCP cart edits persist in REST and preserve the other evaluator's separate cart", async (context) => {
  const owner = await user({ budget: 1000 });
  const stranger = await user();
  const first = await connect(context, owner.authorization);
  const second = await connect(context, stranger.authorization);
  const added = result(
    await invoke(first, "add_to_cart", { dish_id: "D0001" }),
    cartOutputSchema,
  );
  const other = result(await invoke(second, "view_cart"), cartOutputSchema);
  assert.notEqual(added.cart_id, other.cart_id);
  assert.deepEqual(other.items, []);
  const changed = result(
    await invoke(first, "update_cart_item", { dish_id: "D0001", quantity: 2 }),
    cartOutputSchema,
  );
  assert.equal(changed.items[0]?.quantity, 2);
  const swapped = result(
    await invoke(first, "swap_cart_item", {
      from_dish_id: "D0001",
      to_dish_id: "D0005",
    }),
    cartOutputSchema,
  );
  assert.equal(swapped.items[0]?.dish_id, "D0005");
  const response = await fetch(base + "/api/cart", {
    headers: { Authorization: owner.authorization },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), swapped);
  error(
    await invoke(second, "clear_cart", {
      cart_version: swapped.cart_version,
      confirm_clear: true,
      user_id: owner.userId,
    }),
    "INVALID_INPUT",
  );
  const removed = result(
    await invoke(first, "remove_from_cart", { dish_id: "D0005" }),
    cartOutputSchema,
  );
  assert.deepEqual(removed.items, []);
  const updated = result(
    await invoke(first, "update_cart_constraints", {
      cart_version: removed.cart_version,
      confirm_change: true,
      constraints: { max_total: 300 },
    }),
    cartOutputSchema,
  );
  assert.equal(updated.constraints.max_total, 300);
  const cleared = result(
    await invoke(first, "clear_cart", {
      cart_version: updated.cart_version,
      confirm_clear: true,
    }),
    cartOutputSchema,
  );
  assert.deepEqual(cleared.constraints, {});
});

test("MCP preview and placement enforce ownership, expiry, cart edits and single use through order cancellation", async (context) => {
  const owner = await user({ budget: 1000 });
  const other = await user();
  const first = await connect(context, owner.authorization);
  const second = await connect(context, other.authorization);
  error(await invoke(first, "place_order", {}), "INVALID_INPUT");
  error(
    await invoke(first, "place_order", {
      confirmation_id: randomBytes(32).toString("base64url"),
    }),
    "CONFIRMATION_REQUIRED",
  );
  const preview = await ready(first);
  assert.equal(await db.order.count({ where: { userId: owner.userId } }), 0);
  error(
    await invoke(second, "place_order", {
      confirmation_id: preview.confirmation_id,
    }),
    "CONFIRMATION_REQUIRED",
  );

  result(
    await invoke(first, "update_cart_item", { dish_id: "D0001", quantity: 2 }),
    cartOutputSchema,
  );
  error(
    await invoke(first, "place_order", {
      confirmation_id: preview.confirmation_id,
    }),
    "CART_CHANGED",
  );

  const expiring = result(
    await invoke(first, "preview_order"),
    previewOutputSchema,
  );
  await db.confirmation.update({
    where: { id: expiring.confirmation_id },
    data: { createdAt: new Date(1), expiresAt: new Date(2) },
  });
  error(
    await invoke(first, "place_order", {
      confirmation_id: expiring.confirmation_id,
    }),
    "CONFIRMATION_EXPIRED",
  );

  const current = result(
    await invoke(first, "preview_order"),
    previewOutputSchema,
  );
  assert.equal(current.total, 686);
  const order = result(
    await invoke(first, "place_order", {
      confirmation_id: current.confirmation_id,
    }),
    orderOutputSchema,
  );
  assert.equal(order.status, "PLACED");
  error(
    await invoke(first, "place_order", {
      confirmation_id: current.confirmation_id,
    }),
    "CONFIRMATION_USED",
  );
  error(
    await invoke(second, "track_order", { order_id: order.order_id }),
    "NOT_FOUND",
  );
  error(
    await invoke(second, "cancel_order", { order_id: order.order_id }),
    "NOT_FOUND",
  );
  const tracked = result(
    await invoke(first, "track_order", { order_id: order.order_id }),
    orderOutputSchema,
  );
  assert.equal(tracked.items[0]?.quantity, 2);
  const cancelled = result(
    await invoke(first, "cancel_order", { order_id: order.order_id }),
    orderOutputSchema,
  );
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(await db.order.count({ where: { userId: owner.userId } }), 1);
});

test("MCP returns a typed high-value challenge and requires a separate valid second approval", async (context) => {
  const identity = await user({ budget: 5000 });
  const client = await connect(context, identity.authorization);
  const preview = await ready(client, "D0001", 6);
  assert.equal(preview.requires_additional_confirmation, true);
  const params = { confirmation_id: preview.confirmation_id };
  error(
    await invoke(client, "place_order", {
      ...params,
      high_value_confirmation_id: randomBytes(32).toString("base64url"),
    }),
    "INVALID_ADDITIONAL_CONFIRMATION",
  );
  const challenged = (await invoke(
    client,
    "place_order",
    params,
  )) as CallToolResult;
  error(challenged, "ADDITIONAL_CONFIRMATION_REQUIRED");
  const challenge = challengeErrorSchema.parse(challenged.structuredContent);
  assert.equal(challenge.total, 2058);
  assert.equal(await db.order.count({ where: { userId: identity.userId } }), 0);
  assert.ok(Date.parse(challenge.expires_at) <= Date.parse(preview.expires_at));
  const outsider = await user({ budget: 5000 });
  const foreign = await connect(context, outsider.authorization);
  const ownPreview = await ready(foreign, "D0001", 6);
  const ownParams = { confirmation_id: ownPreview.confirmation_id };
  error(
    await invoke(foreign, "place_order", {
      ...ownParams,
      high_value_confirmation_id: challenge.high_value_confirmation_id,
    }),
    "INVALID_ADDITIONAL_CONFIRMATION",
  );
  assert.equal(await db.order.count({ where: { userId: outsider.userId } }), 0);
  await db.confirmation.update({
    where: { id: preview.confirmation_id },
    data: { highValueExpiresAt: new Date(Date.now() - 1) },
  });
  error(
    await invoke(client, "place_order", {
      ...params,
      high_value_confirmation_id: challenge.high_value_confirmation_id,
    }),
    "INVALID_ADDITIONAL_CONFIRMATION",
  );
  const declined = (await invoke(
    client,
    "decline_order_preview",
    params,
  )) as CallToolResult;
  assert.deepEqual(declined.structuredContent, { declined: true });
  error(
    await invoke(client, "place_order", {
      ...params,
      high_value_confirmation_id: challenge.high_value_confirmation_id,
    }),
    "CART_CHANGED",
  );

  const renewed = result(
    await invoke(client, "preview_order"),
    previewOutputSchema,
  );
  const freshParams = { confirmation_id: renewed.confirmation_id };
  const freshResult = (await invoke(
    client,
    "place_order",
    freshParams,
  )) as CallToolResult;
  const fresh = challengeErrorSchema.parse(freshResult.structuredContent);
  error(
    await invoke(client, "place_order", {
      ...freshParams,
      high_value_confirmation_id: challenge.high_value_confirmation_id,
    }),
    "INVALID_ADDITIONAL_CONFIRMATION",
  );
  const order = result(
    await invoke(client, "place_order", {
      ...freshParams,
      high_value_confirmation_id: fresh.high_value_confirmation_id,
    }),
    orderOutputSchema,
  );
  assert.equal(order.total, 2058);
  error(
    await invoke(client, "place_order", {
      ...freshParams,
      high_value_confirmation_id: fresh.high_value_confirmation_id,
    }),
    "CONFIRMATION_USED",
  );

  assert.equal(await db.order.count({ where: { userId: identity.userId } }), 1);
});

test("typed meal suggestions honor profile exclusions, time zone, and explicit caps", async (context) => {
  const account = await user();
  const client = await connect(context, account.authorization);
  const meal = result(
    await invoke(client, "suggest_meal", {
      meal: "breakfast",
      time_zone: "Asia/Kolkata",
      constraints: { max_total: 350, exclude_allergens: ["dairy"] },
    }),
    mealSuggestionsOutputSchema,
  );
  assert.equal(meal.meal, "breakfast");
  assert.equal(meal.time_zone, "Asia/Kolkata");
  assert.ok(meal.dishes.length);
  for (const option of meal.dishes) {
    const dish = await db.dish.findUniqueOrThrow({
      where: { id: option.dish_id },
      include: { restaurant: true },
    });
    assert.equal(dish.restaurant.city, "Bengaluru");
    assert.equal(dish.restaurant.isOpen, true);
    assert.equal(dish.vegType, "veg");
    assert.ok(
      !dish.allergens.some((label) => label === "peanut" || label === "dairy"),
    );
    assert.ok(option.price <= 350);
    assert.match(option.name, /idli|dosa|upma|medu vada|aloo paratha/i);
  }
  error(
    await invoke(client, "suggest_meal", { time_zone: "Invalid/Timezone" }),
    "INVALID_INPUT",
  );
  assert.equal(
    result(await invoke(client, "view_cart"), cartOutputSchema).items.length,
    0,
  );
});

test("usual dishes rank owned delivered orders and recheck current safety", async (context) => {
  const identity = await user();
  const outsider = await user();
  const owner = await connect(context, identity.authorization);
  const other = await connect(context, outsider.authorization);

  async function placeDish(dish: string) {
    const preview = await ready(owner, dish);
    return result(
      await invoke(owner, "place_order", {
        confirmation_id: preview.confirmation_id,
      }),
      orderOutputSchema,
    );
  }
  const historical = [
    await placeDish("D0001"),
    await placeDish("D0001"),
    await placeDish("D0005"),
  ];
  const active = await placeDish("D0005");
  for (const [index, order] of historical.entries()) {
    const time = new Date(Date.now() - (90_000 - index * 1000));
    await db.order.update({
      where: { id: order.order_id },
      data: {
        createdAt: time,
        events: {
          updateMany: {
            where: { status: "PLACED" },
            data: { occurredAt: time },
          },
        },
      },
    });
    assert.equal(
      result(
        await invoke(owner, "track_order", { order_id: order.order_id }),
        orderOutputSchema,
      ).status,
      "DELIVERED",
    );
  }
  const memory = (client: Client, args?: Record<string, unknown>) =>
    invoke(client, "get_usual_dishes", args).then((value) =>
      result(value, usualDishesOutputSchema),
    );
  assert.deepEqual(
    (await memory(owner)).dishes.map(({ dish_id, delivered_count }) => [
      dish_id,
      delivered_count,
    ]),
    [
      ["D0001", 2],
      ["D0005", 1],
    ],
  );
  assert.deepEqual(await memory(other), {
    has_delivered_orders: false,
    dishes: [],
  });
  assert.deepEqual(
    (await memory(owner, { restaurant: "Missing Cafe" })).dishes,
    [],
  );
  assert.deepEqual(
    (await memory(owner, { constraints: { max_total: 0 } })).dishes,
    [],
  );
  assert.deepEqual(
    (await memory(owner, { restaurant: "chaat hub 1" })).dishes.map(
      ({ restaurant_id }) => restaurant_id,
    ),
    ["R001", "R001"],
  );

  await db.profile.update({
    where: { userId: identity.userId },
    data: { diet: "jain" },
  });
  assert.ok(
    !(await memory(owner)).dishes.some(({ dish_id }) => dish_id === "D0001"),
  );
  assert.equal(
    result(
      await invoke(owner, "track_order", { order_id: active.order_id }),
      orderOutputSchema,
    ).status,
    "PLACED",
  );
  assert.equal(
    result(await invoke(owner, "view_cart"), cartOutputSchema).items.length,
    0,
  );
});

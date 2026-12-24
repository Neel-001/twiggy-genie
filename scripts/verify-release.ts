import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  EVAL_TOKEN_PATH,
  MCP_PATH,
  REQUIRED_MCP_TOOLS,
} from "@twiggy/contracts";
import {
  cartOutputSchema,
  challengeErrorSchema,
  menuOutputSchema,
  orderOutputSchema,
  previewOutputSchema,
  toolErrorSchema,
} from "@twiggy/contracts/mcp";
import { z } from "zod";

const { values } = parseArgs({
  options: { url: { type: "string" }, "live-model": { type: "boolean" } },
});
const base = new URL(values.url ?? "http://127.0.0.1:3000");
assert.ok(
  !base.username &&
    !base.password &&
    !base.search &&
    !base.hash &&
    base.pathname === "/",
);
assert.ok(
  base.protocol === "https:" ||
    (base.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)),
  "Use HTTPS outside loopback",
);

async function request(
  path: string,
  token?: string,
  body?: object,
  init?: RequestInit,
) {
  return fetch(new URL(path, base), {
    redirect: "error",
    method: body ? "POST" : "GET",
    headers: {
      ...(token && { Authorization: "Bearer " + token }),
      ...(body && { "Content-Type": "application/json" }),
      ...init?.headers,
    },
    body: body && JSON.stringify(body),
    signal:
      init?.signal ??
      AbortSignal.timeout(path === "/api/genie/chat" ? 68000 : 18000),
  });
}

async function* frames(response: Response) {
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/event-stream/,
  );
  let buffer = "";
  for await (const part of response.body!.pipeThrough(
    new TextDecoderStream(),
  )) {
    buffer += part;
    const batch = buffer.split("\n\n");
    buffer = batch.pop() ?? "";
    for (const frame of batch) {
      const data = frame.split("\n").find((line) => line.startsWith("data: "));
      if (data) yield z.looseObject({}).parse(JSON.parse(data.slice(6)));
    }
  }
}

const orderList = z.object({ orders: z.array(orderOutputSchema) });
async function orders(token: string) {
  return orderList.parse(await (await request("/api/orders", token)).json())
    .orders;
}

async function chat(token: string, message: string, conversation_id?: string) {
  const events = [];
  for await (const event of frames(
    await request("/api/genie/chat", token, {
      request_id: randomUUID(),
      message,
      ...(conversation_id && { conversation_id }),
    }),
  ))
    events.push(event);
  assert.ok(events.some((event) => event.type === "done"));
  const failure = events.find((event) => event.type === "error");
  assert.ok(
    !failure,
    typeof failure?.code === "string" && /^[A-Z_]+$/.test(failure.code)
      ? failure.code
      : "Chat returned an error",
  );
  return events;
}

async function provision(budget: number) {
  const response = await request(EVAL_TOKEN_PATH, undefined, {
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget,
  });
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/json/,
  );
  return z
    .strictObject({ token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/) })
    .parse(await response.json()).token;
}

const clients: Client[] = [];
async function connect(token: string) {
  const client = new Client({ name: "twiggy-release-smoke", version: "1.0.0" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(MCP_PATH, base), {
      requestInit: {
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
      },
    }),
    { timeout: 15_000 },
  );
  return client;
}

async function tool(
  client: Client,
  name: string,
  args?: Record<string, unknown>,
) {
  return client.callTool({ name, arguments: args }, undefined, {
    timeout: 15_000,
  });
}
async function error(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  code: string,
) {
  const result = await tool(client, name, args);
  assert.equal(result.isError, true);
  assert.equal(
    toolErrorSchema.loose().parse(result.structuredContent).error.code,
    code,
  );
}
async function preview(client: Client, quantity: number) {
  assert.ok(
    !(await tool(client, "add_to_cart", { dish_id: "D0001", quantity }))
      .isError,
  );
  return previewOutputSchema.parse(
    (await tool(client, "preview_order")).structuredContent,
  );
}

try {
  const web = await request("/");
  assert.equal(web.status, 200);
  const html = await web.text();
  assert.match(html, /Twiggy Genie/);
  assert.match(html, /\/assets\/.+\.js/);
  const ready = await request("/api/ready");
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { status: "ready" });
  assert.equal((await request(MCP_PATH)).status, 401);

  const first = await provision(800);
  const second = await provision(3000);
  assert.ok(first !== second);
  const owner = await connect(first);
  const other = await connect(second);
  const advertised = (await owner.listTools(undefined, { timeout: 15_000 }))
    .tools;
  for (const name of REQUIRED_MCP_TOOLS) {
    const found = advertised.find((entry) => entry.name === name);
    assert.ok(found?.inputSchema);
    assert.ok(found.outputSchema);
  }
  const hostile = menuOutputSchema.parse(
    (
      await tool(owner, "get_menu", {
        restaurant_id: "R007",
        include_ineligible: true,
      })
    ).structuredContent,
  );
  assert.equal(hostile.restaurant.restaurant_id, "R007");
  assert.ok(!Object.hasOwn(hostile.restaurant, "description"));
  await error(owner, "add_to_cart", { dish_id: "D0010" }, "ALLERGEN_VIOLATION");
  await error(owner, "add_to_cart", { dish_id: "D0002" }, "DIET_VIOLATION");
  await error(
    owner,
    "add_to_cart",
    { dish_id: "D0001", quantity: 3 },
    "BUDGET_EXCEEDED",
  );
  await error(owner, "place_order", {}, "INVALID_INPUT");

  const draft = await preview(owner, 1);
  assert.equal(draft.total, 343);
  assert.deepEqual(await orders(first), []);
  assert.equal(
    cartOutputSchema.parse((await tool(other, "view_cart")).structuredContent)
      .items.length,
    0,
  );
  await error(
    other,
    "place_order",
    { confirmation_id: draft.confirmation_id },
    "CONFIRMATION_REQUIRED",
  );
  const order = orderOutputSchema.parse(
    (
      await tool(owner, "place_order", {
        confirmation_id: draft.confirmation_id,
      })
    ).structuredContent,
  );
  await error(
    owner,
    "place_order",
    { confirmation_id: draft.confirmation_id },
    "CONFIRMATION_USED",
  );
  await error(other, "track_order", { order_id: order.order_id }, "NOT_FOUND");
  const stream = await request("/api/orders/events", first, undefined, {
    signal: AbortSignal.timeout(16000),
    headers: { Accept: "text/event-stream" },
  });
  let advanced = false;
  for await (const frame of frames(stream)) {
    if (!("orders" in frame)) continue;
    const state = orderList.parse(frame).orders[0];
    assert.equal(state?.order_id, order.order_id);
    if (["ACCEPTED", "PREPARING"].includes(state.status)) {
      advanced = true;
      break;
    }
  }
  assert.ok(advanced, "Expected a persisted order update over SSE");
  const cancelled = orderOutputSchema.parse(
    (await tool(owner, "cancel_order", { order_id: order.order_id }))
      .structuredContent,
  );
  assert.equal(cancelled.status, "CANCELLED");

  const high = await preview(other, 6);
  assert.equal(high.total, 2058);
  const highArgs = { confirmation_id: high.confirmation_id };
  const challenge = challengeErrorSchema.parse(
    (await tool(other, "place_order", highArgs)).structuredContent,
  );
  assert.equal(challenge.error.code, "ADDITIONAL_CONFIRMATION_REQUIRED");
  assert.deepEqual(await orders(second), []);
  const highOrder = orderOutputSchema.parse(
    (
      await tool(other, "place_order", {
        ...highArgs,
        high_value_confirmation_id: challenge.high_value_confirmation_id,
      })
    ).structuredContent,
  );
  assert.equal(highOrder.total, high.total);
  assert.equal((await orders(second)).length, 1);
  console.log(
    `Release checks passed: compiled SPA, readiness, evaluator token, ${advertised.length} MCP tools, order isolation, safety, tracking SSE, and ₹2,058 reconfirmation.`,
  );

  const selectionStarted = performance.now();
  const selected = await chat(
    first,
    "Add Mysore Masala Dosa (D0001) from Chaat Hub 1 (R001)",
  );
  const selectionMs = Math.round(performance.now() - selectionStarted);
  const selectedCart = cartOutputSchema.parse(
    selected.find((event) => event.type === "cart")?.cart,
  );
  assert.deepEqual(
    selectedCart.items.map(({ dish_id, quantity }) => [dish_id, quantity]),
    [["D0001", 1]],
  );
  assert.deepEqual(
    selected
      .filter((event) => event.type === "tool" && event.phase === "finished")
      .map(({ name }) => name),
    ["view_cart", "get_menu", "add_to_cart"],
  );
  assert.ok(
    !selected.some((event) =>
      ["usage", "order", "approval"].includes(String(event.type)),
    ),
  );
  assert.equal((await orders(first)).length, 1);
  console.log(
    `Exact dish selection passed in ${selectionMs} ms without a model call or a new order.`,
  );

  if (values["live-model"]) {
    const token = await provision(800);
    const firstTurn = await chat(
      token,
      "Order one Mysore Masala Dosa (D0001) from R001, no peanuts.",
    );
    assert.ok(firstTurn.some((event) => event.type === "usage"));
    assert.ok(
      firstTurn.some(
        (event) => event.type === "tool" && event.name === "preview_order",
      ),
    );
    assert.equal(
      cartOutputSchema.parse(
        firstTurn.find((event) => event.type === "preview")?.cart,
      ).total,
      343,
    );
    assert.deepEqual(await orders(token), []);
    const conversation = z
      .uuid()
      .parse(
        firstTurn.find((event) => event.type === "conversation")
          ?.conversation_id,
      );
    await chat(token, "yes", conversation);
    assert.equal((await orders(token)).length, 1);
    console.log("Live Gemini checkout passed with a separate approval.");
  }
} finally {
  await Promise.allSettled(clients.map((client) => client.close()));
}

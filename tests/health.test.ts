import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createApp } from "../apps/api/src/app.ts";
import { loadConfig, type AppConfig } from "../apps/api/src/config.ts";

async function serve(
  context: TestContext,
  mode: AppConfig["mode"] = "test",
  options?: Parameters<typeof createApp>[1],
) {
  const config = { ...loadConfig({ NODE_ENV: "test", PORT: "0" }), mode };
  const server = createApp(config, options).listen(config.port, config.host);
  context.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

test("health JSON is reachable without authentication and skips caches", async (context) => {
  const address = await serve(context);
  for (const path of ["/health", "/api/health"]) {
    const response = await fetch(address + path);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-powered-by"), null);
    assert.ok(response.headers.get("x-request-id"));
  }
});

test("invalid or oversized JSON is handled without disclosing request data", async (context) => {
  const events: Record<string, unknown>[] = [];
  const address = await serve(context, "test", {
    log: (event) => events.push(event),
  });
  const sentinel = "fake-value-for-redaction-test";
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${sentinel}`,
  };
  const invalid = await fetch(`${address}/api/eval/token?value=${sentinel}`, {
    method: "POST",
    headers,
    body: `{"value":"${sentinel}"`,
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {
    error: { code: "INVALID_JSON", message: "Malformed JSON body" },
  });
  const large = await fetch(`${address}/api/eval/token`, {
    method: "POST",
    headers,
    body: JSON.stringify({ value: "a".repeat(32768) }),
  });
  assert.equal(large.status, 413);
  assert.equal((await large.json()).error.code, "BODY_TOO_LARGE");
  assert.equal(events.length, 2);
  assert.ok(!JSON.stringify(events).includes(sentinel));
  assert.deepEqual(Object.keys(events[0] ?? {}).sort(), [
    "durationMs",
    "event",
    "requestId",
    "status",
  ]);
});

test("production SPA fallback keeps API, MCP, assets and non-navigation requests out of HTML", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "twiggy-spa-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    join(directory, "index.html"),
    "<title>Twiggy Genie test</title>",
  );
  const address = await serve(context, "production", {
    webDist: directory,
    log: () => {},
  });
  const headers = { Accept: "text/html" };

  const spa = await fetch(`${address}/orders/current`, { headers });
  assert.equal(spa.status, 200);
  assert.match(await spa.text(), /Twiggy Genie test/);
  assert.match(
    spa.headers.get("content-security-policy") ?? "",
    /default-src 'self'/,
  );
  const homepage = await fetch(address + "/");
  assert.equal(homepage.status, 200);
  assert.match(await homepage.text(), /Twiggy Genie test/);
  const homepageHead = await fetch(address + "/", { method: "HEAD" });
  assert.equal(homepageHead.status, 200);
  assert.match(homepageHead.headers.get("content-type") ?? "", /^text\/html/);
  const homepageJson = await fetch(address + "/", {
    headers: { Accept: "application/json" },
  });
  assert.equal(homepageJson.status, 404);
  assert.equal((await homepageJson.json()).error.code, "NOT_FOUND");
  for (const path of [
    "/api",
    "/api/eval/token",
    "/mcp",
    "/mcp/subpath",
    "/assets/missing.js",
    "/assets/missing",
  ]) {
    const response = await fetch(address + path, { headers });
    assert.equal(response.status, 404, path);
    assert.equal((await response.json()).error.code, "NOT_FOUND");
  }
  const tokenPost = await fetch(address + "/api/eval/token", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(tokenPost.status, 404);
  assert.equal((await tokenPost.json()).error.code, "NOT_FOUND");
  const unknown = await fetch(address + "/unknown");
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, "NOT_FOUND");
});

test("config validates environment modes and rejects invalid values without echoing them", () => {
  assert.deepEqual(loadConfig({}), {
    mode: "development",
    host: "127.0.0.1",
    port: 3000,
  });
  assert.equal(loadConfig({ NODE_ENV: "test", PORT: "0" }).port, 0);
  assert.throws(
    () => loadConfig({ NODE_ENV: "production", PORT: "0" }),
    /PORT/,
  );
  assert.throws(() => loadConfig({ PORT: "fake-private-value" }), {
    message: "Invalid environment settings: PORT",
  });
  assert.throws(
    () =>
      loadConfig({ PORT: "65536", NODE_ENV: "other", HOST: "invalid host" }),
    /NODE_ENV, HOST, PORT/,
  );
});

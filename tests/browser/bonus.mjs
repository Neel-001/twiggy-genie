/* global process, URL, window, document, innerWidth, fetch, console */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { createDatabase } from "../../apps/api/src/db.ts";
import { startServer } from "../../apps/api/src/server.ts";
import { seedDatabase } from "../../prisma/seed.ts";
import { testDatabaseUrl } from "../../scripts/test-database.ts";

const databaseUrl = testDatabaseUrl(process.env);
const db = createDatabase(databaseUrl);
const webPort = Number(process.env.TWIGGY_BROWSER_PORT ?? 5177);
const origin = `http://127.0.0.1:${webPort}`;
const email = `part8-${randomUUID()}@example.test`;
const password = `Test-${randomUUID()}`;
let app;
let web;
let browser;
let demoOwner;

try {
  await seedDatabase(db);
  app = await startServer({
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "0",
    DATABASE_URL: databaseUrl,
    APP_ORIGINS: origin,
  });
  web = await createServer({
    root: fileURLToPath(new URL("../../apps/web/", import.meta.url)),
    server: {
      port: webPort,
      host: "127.0.0.1",
      strictPort: true,
      proxy: { "/api": `http://127.0.0.1:${app.address().port}` },
    },
  });
  await web.listen();
  const macChrome =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  browser = await chromium.launch({
    executablePath:
      process.env.BROWSER_BIN ??
      (existsSync(macChrome) ? macChrome : undefined),
  });

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  // Replace only the browser speech drivers. All chat, auth, MCP and tracking requests go to Twiggy.
  await context.addInitScript(() => {
    const driver = { starts: 0, played: null, stops: 0, recognition: null };
    class TestRecognition {
      start() {
        driver.starts++;
        driver.recognition = this;
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.onend?.();
      }
    }
    Object.defineProperty(window, "SpeechRecognition", {
      value: TestRecognition,
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak(message) {
          driver.played = { text: message.text, language: message.lang };
        },
        cancel() {
          driver.stops++;
        },
      },
    });
    Object.defineProperty(window, "twiggyVoiceDriver", { value: driver });
  });

  const page = await context.newPage();
  await page.clock.install();
  page.setDefaultTimeout(12_000);
  let chats = 0;
  const errors = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/genie/chat")) chats++;
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page
    .getByLabel("Delivery address")
    .fill("Synthetic local browser address");
  await page.getByLabel("Default order budget").fill("3000");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  const mic = page.getByRole("button", { name: "Use microphone" });
  const composer = page.getByRole("textbox", { name: "Message Genie" });
  await mic.waitFor();
  assert.equal(await page.evaluate(() => window.twiggyVoiceDriver.starts), 0);
  await mic.click();
  await page.getByRole("button", { name: "Stop listening" }).click();
  await page
    .getByText("Listening ended without a transcript.", { exact: false })
    .waitFor();

  await mic.click();
  await page.evaluate(() =>
    window.twiggyVoiceDriver.recognition.onerror({ error: "not-allowed" }),
  );
  await page
    .getByText("Microphone permission is unavailable.", { exact: false })
    .waitFor();
  await mic.click();
  await page.getByRole("button", { name: "Stop listening" }).waitFor();
  await page.clock.fastForward(19_000);
  await page.getByText("Listening timed out.", { exact: false }).waitFor();
  await page.clock.setSystemTime(Date.now());
  await page.getByLabel("Voice language").selectOption("hi-IN");
  await mic.click();
  assert.equal(
    await page.evaluate(() => window.twiggyVoiceDriver.recognition.lang),
    "hi-IN",
  );
  await page.evaluate(() =>
    window.twiggyVoiceDriver.recognition.onresult({
      results: [
        { isFinal: true, 0: { transcript: "What should I eat right now?" } },
      ],
    }),
  );
  await page
    .getByText("Transcript added to the message.", { exact: false })
    .waitFor();
  assert.equal(await composer.inputValue(), "What should I eat right now?");
  assert.equal(chats, 0, "Speech input must never submit a turn");

  await composer.fill("Show me breakfast under 450");
  await page.getByRole("button", { name: "Send message" }).click();
  await page
    .getByRole("button", { name: "Choose", exact: false })
    .first()
    .waitFor();
  await page.getByText("MCP activity").first().click();
  await page.getByText("suggest_meal", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Voice language").inputValue(), "hi-IN");
  await page.getByLabel("Voice language").selectOption("en-IN");
  await page.getByRole("button", { name: "Read reply aloud" }).click();
  assert.match(
    await page.evaluate(() => window.twiggyVoiceDriver.played.text),
    /For breakfast/,
  );
  await page.getByRole("button", { name: "Mute reply" }).click();
  assert.equal(await page.evaluate(() => window.twiggyVoiceDriver.stops), 1);

  await page
    .getByRole("button", { name: "Choose", exact: false })
    .first()
    .click();
  assert.match(
    await composer.inputValue(),
    /^Add .+\(D\d{4}\) from .+\(R\d{3}\)$/,
  );
  assert.equal(
    chats,
    1,
    "Choosing a recommendation must leave an editable draft",
  );
  const chosenDraft = await composer.inputValue();
  const navToggle = page.getByRole("button", { name: "Menu", exact: true });
  await navToggle.click();
  await page.getByRole("link", { name: "Explore" }).click();
  await navToggle.click();
  await page.getByRole("link", { name: "Genie", exact: true }).click();
  assert.equal(await composer.inputValue(), chosenDraft);
  await navToggle.click();
  await page.getByRole("button", { name: /New chat/ }).click();
  assert.equal(await composer.inputValue(), "");
  await navToggle.click();
  await page
    .getByRole("button", { name: "Show me breakfast under 450", exact: true })
    .click();
  assert.equal(await composer.inputValue(), chosenDraft);

  const addStatus = await page.evaluate(
    async () =>
      (
        await fetch("/api/cart/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dish_id: "D0001" }),
        })
      ).status,
  );
  assert.equal(addStatus, 200);
  await page
    .getByRole("button", { name: "Cart · 1 item", exact: false })
    .click();
  await page.getByRole("button", { name: "Preview checkout" }).click();
  const review = page.getByRole("region", { name: "Review your order" });
  const confirm = review.getByRole("button", {
    name: "Confirm order",
    exact: true,
  });
  await confirm.waitFor();
  assert.match(await review.innerText(), /Mysore Masala Dosa/);
  assert.match(await review.innerText(), /Estimated delivery/);
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute("aria-label") ===
      "Review your order",
  );
  async function setCartQuantity(quantity) {
    const status = await page.evaluate(async (nextQuantity) => {
      const cart = await (await fetch("/api/cart")).json();
      const response = await fetch("/api/cart/items/D0001", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: nextQuantity,
          cart_version: cart.cart_version,
        }),
      });
      return response.status;
    }, quantity);
    assert.equal(status, 200);
  }
  await setCartQuantity(1);
  const refreshPreview = review.getByRole("button", {
    name: "Refresh preview",
  });
  await refreshPreview.waitFor();
  assert.equal(await confirm.count(), 0);
  await refreshPreview.click();
  await confirm.click();
  const live = page.getByRole("region", { name: "Live order update" });
  await live
    .getByText("Accepted", { exact: true })
    .waitFor({ timeout: 14_000 });
  await live
    .getByRole("button", { name: "View tracking", exact: false })
    .click();
  await page.getByRole("heading", { name: "Your orders" }).waitFor();
  await page.getByText("Live updates", { exact: true }).waitFor();
  const orderOwner = await db.user.findUniqueOrThrow({
    where: { email },
    select: { id: true },
  });
  const liveOrder = await db.order.findFirstOrThrow({
    where: { userId: orderOwner.id },
    select: { id: true },
  });
  const createdAt = new Date(Date.now() - 61_000);
  await db.order.update({
    where: { id: liveOrder.id },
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
  await page.getByRole("button", { name: "Add order to cart" }).click();
  await page
    .getByText("Items added. Review the current prices in your cart.")
    .waitFor();
  await page
    .getByRole("button", { name: "Cart · 1 item", exact: false })
    .waitFor();
  assert.equal(await db.order.count({ where: { userId: orderOwner.id } }), 1);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "Explore" }).click();
  await page
    .getByRole("textbox", { name: "Dish or restaurant" })
    .fill("Mysore Masala Dosa");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByRole("button", { name: /^View Mysore Masala Dosa at / })
    .first()
    .click();
  const dishCard = page.getByRole("article", {
    name: "Mysore Masala Dosa",
    exact: true,
  });
  await dishCard.waitFor();
  assert.equal(
    await dishCard.evaluate((element) => document.activeElement === element),
    true,
  );
  assert.deepEqual(errors, []);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await setCartQuantity(6);
  await page
    .getByRole("button", { name: "Cart · 6 items", exact: false })
    .click();
  await page.getByRole("button", { name: "Preview checkout" }).click();
  await review
    .getByRole("button", { name: "Continue to second approval" })
    .click();
  const finalReview = page.getByRole("region", {
    name: "Confirm the total again",
  });
  const highValueConfirm = finalReview.getByRole("button", {
    name: "Confirm high-value order",
  });
  await highValueConfirm.waitFor();
  assert.match(await finalReview.innerText(), /6 × Mysore Masala Dosa/);
  assert.match(await finalReview.innerText(), /₹2,058/);
  assert.equal(await db.order.count({ where: { userId: orderOwner.id } }), 1);
  await highValueConfirm.click();
  await page
    .getByText(
      /^Placed your simulated order\. Order [a-f0-9-]{36} is placed\. Total ₹2,058\./,
    )
    .waitFor();
  assert.equal(await db.order.count({ where: { userId: orderOwner.id } }), 2);
  assert.equal(
    await db.order.count({
      where: { userId: orderOwner.id, totalPaise: 205_800 },
    }),
    1,
  );
  const activeOrder = await db.order.findFirstOrThrow({
    where: { userId: orderOwner.id, totalPaise: 205_800 },
    select: { id: true },
  });
  const cancelledOrder = await page.evaluate(async () => {
    async function post(path, body) {
      const response = await fetch("/api" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok)
        throw new Error("Order fixture failed: " + response.status);
      return response.json();
    }
    await post("/cart/items", { dish_id: "D0001" });
    const preview = await post("/cart/preview", {});
    const order = await post("/orders", {
      confirmation_id: preview.confirmation_id,
    });
    return post(`/orders/${order.order_id}/cancel`, {});
  });
  assert.equal(cancelledOrder.status, "CANCELLED");
  await navToggle.click();
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await page.getByRole("button", { name: /Cancelled/ }).waitFor();
  await navToggle.click();
  await page.getByRole("link", { name: "Genie", exact: true }).click();
  await live.getByRole("button", { name: /View tracking/ }).click();
  await page
    .getByRole("heading", {
      name: "Order " + activeOrder.id.slice(0, 8),
      exact: true,
    })
    .waitFor();
  await context.close();

  const unsupported = await browser.newContext();
  await unsupported.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", { value: undefined });
    Object.defineProperty(window, "webkitSpeechRecognition", {
      value: undefined,
    });
  });
  const login = await unsupported.newPage();
  await login.goto(origin);
  await login.getByLabel("Email").fill(email);
  await login.getByLabel("Password").fill(password);
  await login.getByRole("button", { name: "Log in", exact: true }).click();
  await login
    .getByText("Voice input is unavailable in this browser.", { exact: false })
    .waitFor();
  await login
    .getByRole("textbox", { name: "Message Genie" })
    .fill("What are my usual dishes?");
  await login.getByRole("button", { name: "Send message" }).click();
  await login
    .getByText("Based on the frequency and recency of your delivered orders", {
      exact: false,
    })
    .waitFor();
  await unsupported.close();

  const demoContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
  });
  const demoPage = await demoContext.newPage();
  await demoPage.goto(origin);
  await demoPage.getByRole("button", { name: "Try demo" }).click();
  const demoComposer = demoPage.getByRole("textbox", { name: "Message Genie" });
  await demoComposer.waitFor();
  const demoCookie = (await demoContext.cookies()).find(
    ({ name }) => name === "twiggy_session",
  );
  assert.ok(demoCookie);
  demoOwner = (
    await db.session.findUniqueOrThrow({
      where: {
        tokenDigest: createHash("sha256")
          .update(demoCookie.value)
          .digest("hex"),
      },
    })
  ).userId;
  const send = demoPage.getByRole("button", { name: "Send message" });
  await demoComposer.fill("Find a spicy vegetarian dinner under 400");
  await send.click();
  const modelError = demoPage.getByText(
    "Genie’s model provider is not configured",
    { exact: true },
  );
  await modelError.waitFor();
  await demoPage
    .getByText("Genie is working…", { exact: true })
    .waitFor({ state: "hidden" });
  assert.equal(await modelError.count(), 1);
  assert.equal(
    await demoPage.getByRole("button", { name: "Reload saved chat" }).count(),
    0,
  );

  // Exercise the browser contract for regular model options without using a provider key.
  await demoPage.route("**/api/genie/chat", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: [
        {
          type: "options",
          dishes: [
            {
              dish_id: "D0001",
              name: "Mysore Masala Dosa",
              restaurant: "Chaat Hub 1",
              restaurant_id: "R001",
              price: 343,
              eta_minutes: 26,
            },
          ],
        },
        { type: "done", state: "DISCOVERY" },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join(""),
    }),
  );
  await demoComposer.fill("Show me dosa options");
  await send.click();
  await demoPage
    .getByRole("button", { name: "Choose Mysore Masala Dosa" })
    .click();
  assert.equal(
    await demoComposer.inputValue(),
    "Add Mysore Masala Dosa (D0001) from Chaat Hub 1 (R001)",
  );
  const cart = await demoPage.evaluate(async () => {
    const response = await fetch("/api/cart");
    return { status: response.status, payload: await response.json() };
  });
  assert.equal(cart.status, 200);
  assert.deepEqual(cart.payload.items, []);
  await demoPage.unroute("**/api/genie/chat");
  await send.click();
  await demoPage.getByText(/^1 × Mysore Masala Dosa .* Total ₹343\./).waitFor();
  await demoPage
    .getByRole("button", { name: "Cart · 1 item", exact: false })
    .waitFor();
  assert.equal(await db.order.count({ where: { userId: demoOwner } }), 0);
  await demoContext.close();
  console.log(
    "Browser passed voice controls, MCP and tracking, repeat to cart, menu dish focus, guest onboarding, per-chat drafts, stale preview recovery and two-step checkout.",
  );
} finally {
  await browser?.close();
  await web?.close();
  if (app) {
    app.closeAllConnections();
    await new Promise((resolve) => app.close(resolve));
  }
  try {
    if (demoOwner) await db.user.delete({ where: { id: demoOwner } });
    const account = await db.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (account)
      await db.$transaction([
        db.order.deleteMany({ where: { userId: account.id } }),
        db.confirmation.deleteMany({ where: { userId: account.id } }),
        db.user.delete({ where: { id: account.id } }),
      ]);
  } finally {
    await db.$disconnect();
  }
}

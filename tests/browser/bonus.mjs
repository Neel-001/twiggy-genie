/* global process, URL, window, document, innerWidth, fetch, console */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  await page
    .getByText("Listening timed out.", { exact: false })
    .waitFor({ timeout: 21_000 });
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
  await page
    .getByRole("button", { name: "Confirm order", exact: true })
    .click();
  const live = page.getByRole("region", { name: "Live order update" });
  await live
    .getByText("Accepted", { exact: true })
    .waitFor({ timeout: 14_000 });
  await live
    .getByRole("button", { name: "View tracking", exact: false })
    .click();
  await page.getByRole("heading", { name: "Your orders" }).waitFor();
  await page.getByText("Live updates", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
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
    .getByText("You don’t have any delivered orders yet.", { exact: false })
    .waitFor();
  await unsupported.close();
  console.log(
    "Browser passed voice stop, denial, timeout, editable draft, read/mute, unsupported fallback, real MCP trace and live order updates.",
  );
} finally {
  await browser?.close();
  await web?.close();
  if (app) {
    app.closeAllConnections();
    await new Promise((resolve) => app.close(resolve));
  }
  try {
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

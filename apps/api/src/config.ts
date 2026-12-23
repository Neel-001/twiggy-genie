import { isIP } from "node:net";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z
    .string()
    .refine((host) => isIP(host) !== 0)
    .default("127.0.0.1"),
  PORT: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.number().int().min(0).max(65535))
    .default(3000),
});

export function loadConfig(env: NodeJS.ProcessEnv) {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map(({ path }) => path.join("."));
    throw new Error(`Invalid environment settings: ${fields.join(", ")}`);
  }

  const { NODE_ENV: mode, HOST: host, PORT: port } = result.data;
  if (port === 0 && mode !== "test") {
    throw new Error("PORT may be 0 only in test mode");
  }
  return { mode, host, port };
}

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadRuntimeConfig(env: NodeJS.ProcessEnv) {
  const app = loadConfig(env);
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl || !isDatabaseUrl(databaseUrl)) {
    throw new Error("DATABASE_URL must specify a PostgreSQL database");
  }

  const secure = app.mode === "production";
  const origins =
    env.APP_ORIGINS?.split(",").map((origin) => origin.trim()) ??
    (secure ? [] : [`http://127.0.0.1:${app.port}`, "http://127.0.0.1:5173"]);
  if (!origins.length || origins.some((origin) => !isOrigin(origin, secure))) {
    throw new Error(
      "APP_ORIGINS must list valid browser origins, using HTTPS in production",
    );
  }

  const trustedProxies =
    env.TRUSTED_PROXIES?.split(",")
      .map((proxy) => proxy.trim())
      .filter(Boolean) ?? [];
  if (trustedProxies.some((proxy) => !isProxyAddress(proxy))) {
    throw new Error(
      "TRUSTED_PROXIES must list trusted proxy IP addresses or CIDRs",
    );
  }
  return { app, databaseUrl, origins, secure, trustedProxies };
}

function isDatabaseUrl(value: string) {
  const url = URL.parse(value);
  return (
    url !== null &&
    ["postgres:", "postgresql:"].includes(url.protocol) &&
    !!url.hostname &&
    url.pathname.length > 1
  );
}

function isOrigin(value: string, secure: boolean) {
  const url = URL.parse(value);
  return (
    url !== null &&
    url.origin === value &&
    (url.protocol === "https:" || (!secure && url.protocol === "http:"))
  );
}

function isProxyAddress(value: string) {
  const [address = "", bits, ...extra] = value.split("/");
  const version = isIP(address);
  return (
    version !== 0 &&
    extra.length === 0 &&
    (bits === undefined ||
      (/^[1-9]\d{0,2}$/.test(bits) &&
        Number(bits) <= (version === 4 ? 32 : 128)))
  );
}

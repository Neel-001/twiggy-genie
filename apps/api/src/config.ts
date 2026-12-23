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

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { loadConfig } from "../api/src/config.ts";

const rootEnv = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig(({ command }) => {
  if (command === "build") return { plugins: [react()] };

  const env = {
    ...loadEnv("development", rootEnv, ["HOST", "PORT"]),
    ...process.env,
  };
  const { host, port } = loadConfig(env);
  const targetHost =
    host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  const target = new URL(
    `http://${targetHost.includes(":") ? `[${targetHost}]` : targetHost}:${port}`,
  );
  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      strictPort: true,
      proxy: {
        "/api": target.origin,
        "/mcp": target.origin,
        "/health": target.origin,
      },
    },
  };
});

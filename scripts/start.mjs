import process from "node:process";
import { runServer } from "../apps/api/dist/server.js";

await runServer({ ...process.env, NODE_ENV: "production" });

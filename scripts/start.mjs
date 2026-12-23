import process from "node:process";

import { startServer } from "../apps/api/dist/server.js";

startServer({ ...process.env, NODE_ENV: "production" });

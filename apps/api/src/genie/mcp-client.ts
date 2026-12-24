import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  dishIdSchema,
  mealSchema,
  orderIdSchema,
  quantitySchema,
  restaurantIdSchema,
} from "@twiggy/contracts/commerce";
import { toolErrorSchema } from "@twiggy/contracts/mcp";
import { createSessionData } from "../auth/sessions.ts";
import type { Database } from "../db.ts";
import { HttpError } from "../http-error.ts";
import type { GenieEvent } from "./store.ts";

export type ToolRun = {
  definitions: Tool[];
  call: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<CallToolResult>;
};
export type Emit = (event: GenieEvent) => void;

export class GenieToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const traceFields = {
  dish_id: dishIdSchema,
  from_dish_id: dishIdSchema,
  to_dish_id: dishIdSchema,
  restaurant_id: restaurantIdSchema,
  order_id: orderIdSchema,
  quantity: quantitySchema,
  meal: mealSchema,
};

export function throwToolError(result: CallToolResult) {
  if (!result.isError) return;
  const parsed = toolErrorSchema.loose().safeParse(result.structuredContent);
  if (!parsed.success)
    throw new GenieToolError(
      "MCP_FAILED",
      "Twiggy could not complete the tool request.",
    );
  throw new GenieToolError(parsed.data.error.code, parsed.data.error.message);
}

export async function usingMcp<T>(
  db: Database,
  userId: string,
  authorization: string | undefined,
  url: URL,
  signal: AbortSignal,
  emit: Emit,
  run: (tools: ToolRun) => Promise<T>,
) {
  const ephemeral =
    authorization === undefined ? createSessionData("BEARER") : undefined;
  if (ephemeral) {
    await db.session.create({
      data: {
        ...ephemeral.data,
        userId,
        expiresAt: new Date(Date.now() + 120_000),
      },
    });
  }

  const client = new Client({ name: "twiggy-genie-agent", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: {
      headers: { Authorization: authorization ?? `Bearer ${ephemeral?.token}` },
    },
  });
  try {
    let definitions: Tool[];
    try {
      await client.connect(transport, { timeout: 5000, signal });
      const listed = await client.listTools(undefined, {
        timeout: 5000,
        signal,
      });
      definitions = listed.tools;
    } catch {
      if (signal.aborted) throw signal.reason;
      throw new HttpError(
        503,
        "MCP_UNAVAILABLE",
        "Twiggy commerce is temporarily unavailable",
      );
    }

    const available = new Set(definitions.map(({ name }) => name));
    return await run({
      definitions,
      async call(name, args = {}) {
        signal.throwIfAborted();
        if (!available.has(name))
          throw new GenieToolError(
            "MCP_TOOL_UNAVAILABLE",
            "Twiggy tool unavailable",
          );
        const redacted = Object.fromEntries(
          Object.entries(traceFields).flatMap(([field, schema]) => {
            const value = schema.safeParse(args[field]);
            return value.success ? [[field, value.data]] : [];
          }),
        );
        // Confirmation IDs, model messages, and bearer credentials never enter the trace.
        const started = performance.now();
        emit({ type: "tool", phase: "started", name, arguments: redacted });
        try {
          const result = (await client.callTool(
            { name, arguments: args },
            undefined,
            { timeout: 7500, signal },
          )) as CallToolResult;
          const error = result.isError
            ? toolErrorSchema.loose().safeParse(result.structuredContent)
            : undefined;
          emit({
            type: "tool",
            phase: "finished",
            name,
            duration_ms: Math.round(performance.now() - started),
            ok: result.isError !== true,
            ...(error?.success ? { code: error.data.error.code } : {}),
          });
          return result;
        } catch {
          emit({
            type: "tool",
            phase: "finished",
            name,
            duration_ms: Math.round(performance.now() - started),
            ok: false,
            code: "MCP_FAILED",
          });
          if (signal.aborted) throw signal.reason;
          throw new GenieToolError(
            "MCP_FAILED",
            "Twiggy could not confirm the tool result. Check the cart or order before retrying.",
          );
        }
      },
    });
  } finally {
    await client.close().catch(() => {});
    if (ephemeral)
      await db.session
        .deleteMany({
          where: { tokenDigest: ephemeral.data.tokenDigest, userId },
        })
        .catch(() => {});
  }
}

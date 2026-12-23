import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import express, { type RequestHandler, type Response } from "express";
import { authenticateBearer } from "../auth/sessions.ts";
import type { Database } from "../db.ts";
import { HttpError } from "../http-error.ts";
import { createMcpServer } from "./server.ts";

const parseBody = express.json({ limit: "32kb", inflate: false });

function transportError(
  response: Response,
  status: number,
  code: number,
  message: string,
) {
  response
    .status(status)
    .json({ jsonrpc: "2.0", id: null, error: { code, message } });
}

function safeRequestError(response: Response, error: unknown) {
  if (response.destroyed) return;
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const type = (error as { type?: unknown } | null)?.type;
  switch (type) {
    case "entity.parse.failed":
      transportError(response, 400, ErrorCode.ParseError, "Malformed JSON");
      return;
    case "entity.too.large":
      transportError(
        response,
        413,
        ErrorCode.InvalidRequest,
        "MCP request exceeds 32 KiB",
      );
      return;
    case "charset.unsupported":
    case "encoding.unsupported":
      transportError(
        response,
        415,
        ErrorCode.InvalidRequest,
        "Unsupported MCP request encoding",
      );
      return;
    case "request.size.invalid":
    case "request.aborted":
      transportError(
        response,
        400,
        ErrorCode.InvalidRequest,
        "Incomplete MCP request body",
      );
      return;
    default:
      transportError(
        response,
        500,
        ErrorCode.InternalError,
        "Twiggy could not process the MCP request",
      );
  }
}

export function mcpHttpHandler(
  db: Database,
  origins: readonly string[],
): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.vary("Origin");

    const origin = request.get("origin");
    if (origin !== undefined && !origins.includes(origin)) {
      transportError(
        response,
        403,
        ErrorCode.InvalidRequest,
        "Request origin is not allowed",
      );
      return;
    }

    let userId: string;
    try {
      ({ userId } = await authenticateBearer(db, request.get("authorization")));
    } catch (error) {
      if (error instanceof HttpError && error.code === "UNAUTHENTICATED") {
        response.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-genie"');
        transportError(
          response,
          401,
          -32000,
          "A valid Twiggy bearer token is required",
        );
      } else {
        safeRequestError(response, error);
      }
      return;
    }

    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      transportError(
        response,
        405,
        -32000,
        "This stateless endpoint supports MCP POST requests",
      );
      return;
    }

    try {
      await new Promise<void>((resolve, reject) => {
        parseBody(request, response, (error?: unknown) =>
          error ? reject(error) : resolve(),
        );
      });
      if (response.destroyed) return;
      if (Array.isArray(request.body)) {
        transportError(
          response,
          400,
          ErrorCode.InvalidRequest,
          "Send one MCP message per request",
        );
        return;
      }

      const server = createMcpServer(db, userId);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(request, response, request.body);
      } finally {
        await server.close();
      }
    } catch (error) {
      safeRequestError(response, error);
    }
  };
}

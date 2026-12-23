import type { RequestHandler } from "express";
import type { z } from "zod";
import { HttpError } from "./http-error.ts";

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path.join(".");
  throw new HttpError(
    400,
    "INVALID_INPUT",
    field ? `Invalid field: ${field}` : "Invalid request body",
  );
}

export const jsonRequired: RequestHandler = (request, _response, next) => {
  if (!request.is("application/json")) {
    next(
      new HttpError(415, "JSON_REQUIRED", "Use Content-Type: application/json"),
    );
    return;
  }
  next();
};

export function ownerRouteOrigin(origins: readonly string[]): RequestHandler {
  return (request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    response.vary("Origin");
    const origin = request.get("origin");
    if (origin !== undefined && !origins.includes(origin)) {
      next(
        new HttpError(403, "ORIGIN_FORBIDDEN", "Request origin is not allowed"),
      );
      return;
    }
    next();
  };
}

export const requireOrigin: RequestHandler = (request, _response, next) => {
  if (!request.get("origin")) {
    next(
      new HttpError(
        403,
        "ORIGIN_REQUIRED",
        "A trusted browser origin is required",
      ),
    );
    return;
  }
  next();
};

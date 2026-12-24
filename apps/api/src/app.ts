import { MCP_PATH } from "@twiggy/contracts";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import express, {
  type ErrorRequestHandler,
  type RequestHandler,
  type Router,
} from "express";
import helmet from "helmet";
import type { AppConfig } from "./config.ts";
import { HttpError } from "./http-error.ts";

const defaultWebDist = fileURLToPath(
  new URL("../../web/dist/", import.meta.url),
);
type Logger = (event: Record<string, unknown>) => void;

const notFound: RequestHandler = (_request, response) => {
  response
    .status(404)
    .json({ error: { code: "NOT_FOUND", message: "Route not found" } });
};

const bodyErrors = {
  "entity.parse.failed": {
    status: 400,
    code: "INVALID_JSON",
    message: "Malformed JSON body",
  },
  "entity.too.large": {
    status: 413,
    code: "BODY_TOO_LARGE",
    message: "JSON body exceeds 32 KiB",
  },
  "charset.unsupported": {
    status: 415,
    code: "UNSUPPORTED_CHARSET",
    message: "Unsupported charset",
  },
  "encoding.unsupported": {
    status: 415,
    code: "UNSUPPORTED_ENCODING",
    message: "Unsupported body encoding",
  },
  "request.aborted": {
    status: 400,
    code: "REQUEST_ABORTED",
    message: "Request body was interrupted",
  },
  "request.size.invalid": {
    status: 400,
    code: "INVALID_BODY_SIZE",
    message: "Request body size differs from Content-Length",
  },
} as const;

export function createApp(
  config: AppConfig,
  {
    webDist = defaultWebDist,
    log,
    apiRoutes,
    mcpHandler,
    trustedProxies,
  }: {
    webDist?: string;
    log?: Logger;
    apiRoutes?: Router;
    mcpHandler?: RequestHandler;
    trustedProxies?: readonly string[];
  } = {},
) {
  const app = express();
  const writeLog =
    log ??
    (config.mode === "test"
      ? () => {}
      : (event) => console.log(JSON.stringify(event)));

  app.disable("x-powered-by");
  if (trustedProxies?.length) app.set("trust proxy", [...trustedProxies]);
  app.use((_request, response, next) => {
    const requestId = randomUUID();
    const started = performance.now();
    response.setHeader("X-Request-Id", requestId);
    response.once("finish", () => {
      // Log only server-generated metadata. URLs, headers, and bodies can carry secrets.
      writeLog({
        event: "http_response",
        requestId,
        status: response.statusCode,
        durationMs: Math.round(performance.now() - started),
      });
    });
    next();
  });

  app.use(
    helmet({
      // Local HTTP smoke tests and hosts without TLS termination can use the SPA.
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
      strictTransportSecurity: config.mode === "production" ? undefined : false,
    }),
  );
  app.get(["/health", "/api/health"], (_request, response) => {
    response.setHeader("Cache-Control", "no-store").json({ status: "ok" });
  });

  const api = express.Router();
  api.use(express.json({ limit: "32kb", inflate: false }));
  if (apiRoutes) api.use(apiRoutes);
  app.use("/api", api, notFound);
  if (mcpHandler) app.all(MCP_PATH, mcpHandler);
  app.use(MCP_PATH, notFound);

  if (config.mode === "production") {
    app.use(
      express.static(webDist, {
        index: false,
        redirect: false,
        dotfiles: "ignore",
      }),
    );
    app.get("/{*path}", (request, response, next) => {
      // The homepage has an HTML representation even for clients that accept any media type.
      // Other paths need an explicit browser-style HTML request before the SPA can handle them.
      response.vary("Accept");
      const acceptsHtmlExplicitly = request.headers.accept
        ?.split(",")
        .some((type) => type.split(";")[0]?.trim() === "text/html");
      if (
        request.path.startsWith("/assets/") ||
        request.path.split("/").at(-1)?.includes(".") ||
        (request.path !== "/" && !acceptsHtmlExplicitly) ||
        !request.accepts("html")
      ) {
        next();
        return;
      }
      response.setHeader("Cache-Control", "no-cache");
      response.sendFile(resolve(webDist, "index.html"));
    });
  }

  app.use(notFound);
  const handleError: ErrorRequestHandler = (
    error: unknown,
    _request,
    response,
    next,
  ) => {
    if (response.headersSent) {
      next(new Error("Response interrupted"));
      return;
    }

    if (error instanceof HttpError) {
      response
        .status(error.status)
        .json({ error: { code: error.code, message: error.message } });
      return;
    }

    const type = (error as { type?: unknown } | null)?.type;
    const known =
      typeof type === "string" && Object.hasOwn(bodyErrors, type)
        ? bodyErrors[type as keyof typeof bodyErrors]
        : undefined;
    const status = (error as { status?: unknown } | null)?.status;
    if (status === 404) {
      notFound(_request, response, next);
      return;
    }
    const { status: code, ...detail } = known ?? {
      status: 500,
      code: "INTERNAL_ERROR",
      message: "An unexpected server error occurred",
    };
    response.status(code).json({ error: detail });
  };

  app.use(handleError);
  return app;
}

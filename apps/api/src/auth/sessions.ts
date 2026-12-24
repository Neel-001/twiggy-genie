import { createHash, randomBytes } from "node:crypto";
import type { CookieOptions, Request, Response } from "express";
import type { Database } from "../db.ts";
import type { SessionKind } from "../generated/prisma/enums.ts";
import { HttpError } from "../http-error.ts";

const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const browserDurationMs = 7 * 24 * 60 * 60 * 1000;
const evaluatorDurationMs = 2 * 60 * 60 * 1000;

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createSessionData(
  kind: SessionKind,
  maxAge = kind === "BROWSER" ? browserDurationMs : evaluatorDurationMs,
) {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    data: {
      kind,
      tokenDigest: digest(token),
      expiresAt: new Date(Date.now() + maxAge),
    },
  };
}

function unauthorized() {
  return new HttpError(401, "UNAUTHENTICATED", "A valid session is required");
}

async function authenticateToken(
  db: Database,
  token: string,
  kind: SessionKind,
) {
  if (!tokenPattern.test(token)) throw unauthorized();
  const session = await db.session.findUnique({
    where: {
      tokenDigest: digest(token),
      kind,
      expiresAt: { gt: new Date() },
      revokedAt: null,
    },
    select: { userId: true, tokenDigest: true },
  });
  if (!session) throw unauthorized();
  return session;
}

export function authenticateBearer(
  db: Database,
  authorization: string | undefined,
) {
  const match = authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/i);
  if (!match?.[1]) throw unauthorized();
  return authenticateToken(db, match[1], "BEARER");
}

function cookieName(secure: boolean) {
  return secure ? "__Host-twiggy_session" : "twiggy_session";
}

function cookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: "strict", path: "/" };
}

export function browserToken(request: Request, secure: boolean) {
  const cookie = cookieName(secure);
  const prefix = `${cookie}=`;
  const values =
    request
      .get("cookie")
      ?.split(";")
      .map((value) => value.trim())
      .filter((value) => value.startsWith(prefix)) ?? [];
  return values.length === 1 ? values[0]?.slice(prefix.length) : undefined;
}

export function authenticateApiRequest(
  db: Database,
  request: Request,
  secure: boolean,
) {
  const authorization = request.get("authorization");
  return authorization !== undefined
    ? authenticateBearer(db, authorization)
    : authenticateBrowser(db, request, secure);
}

export function authenticateBrowser(
  db: Database,
  request: Request,
  secure: boolean,
) {
  return authenticateToken(db, browserToken(request, secure) ?? "", "BROWSER");
}

export function writeBrowserSession(
  response: Response,
  secure: boolean,
  session: ReturnType<typeof createSessionData>,
) {
  response.cookie(cookieName(secure), session.token, {
    ...cookieOptions(secure),
    expires: session.data.expiresAt,
  });
}

export async function revokeBrowserSession(
  db: Database,
  request: Request,
  response: Response,
  secure: boolean,
) {
  const token = browserToken(request, secure);
  if (token && tokenPattern.test(token)) {
    await db.session.updateMany({
      where: { tokenDigest: digest(token), kind: "BROWSER", revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  response.clearCookie(cookieName(secure), cookieOptions(secure));
}

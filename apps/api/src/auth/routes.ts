import {
  evalTokenRequestSchema,
  profilePatchSchema,
  signupProfileSchema,
} from "@twiggy/contracts";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { Database } from "../db.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { HttpError } from "../http-error.ts";
import {
  jsonRequired,
  ownerRouteOrigin,
  parseInput,
  requireOrigin,
} from "../http-input.ts";
import { getProfile, profileView, updateProfile } from "../profiles/service.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import {
  authenticateApiRequest,
  authenticateBrowser,
  browserToken,
  createSessionData,
  revokeBrowserSession,
  writeBrowserSession,
} from "./sessions.ts";

const password = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => Buffer.byteLength(value) <= 128);
const login = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password,
});
const signup = login.extend({
  password: password.refine(
    (value) => [...value].length >= 12,
    "Use at least 12 characters",
  ),
  profile: signupProfileSchema,
});
const demoDurationMs = 2 * 60 * 60 * 1000;

function requestsPerMinute(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_request, _response, next) =>
      next(
        new HttpError(
          429,
          "RATE_LIMITED",
          "Too many requests. Try again shortly.",
        ),
      ),
  });
}

export function identityRouter(
  db: Database,
  options: { origins: readonly string[]; secure: boolean },
) {
  const router = Router();
  const authLimiter = requestsPerMinute(16);
  const demoLimiter = requestsPerMinute(6);
  // Browser traffic uses the SPA origin. This server does not grant cross-origin CORS access.
  router.use(
    ["/auth", "/profile", "/eval/token"],
    ownerRouteOrigin(options.origins),
  );

  router.post(
    "/auth/signup",
    requireOrigin,
    authLimiter,
    jsonRequired,
    async (request, response) => {
      const {
        email,
        password: plaintext,
        profile,
      } = parseInput(signup, request.body);
      const passwordHash = await hashPassword(plaintext);
      const session = createSessionData("BROWSER");
      try {
        const account = await db.user.create({
          data: {
            kind: "ACCOUNT",
            email,
            passwordHash,
            profile: {
              create: {
                displayName: profile.display_name,
                address: profile.address,
                city: profile.city,
                latitude: profile.latitude,
                longitude: profile.longitude,
                diet: profile.diet,
                allergens: profile.allergens,
                budgetPaise: Math.round(profile.budget * 100),
              },
            },
            cart: { create: {} },
            sessions: { create: session.data },
          },
          select: { profile: true },
        });
        if (!account.profile)
          throw new Error("Account creation returned no profile");
        writeBrowserSession(response, options.secure, session);
        response.status(201).json({ profile: profileView(account.profile) });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          throw new HttpError(
            409,
            "SIGNUP_UNAVAILABLE",
            "Unable to create an account with those details",
          );
        }
        throw error;
      }
    },
  );

  router.post(
    "/auth/login",
    requireOrigin,
    authLimiter,
    jsonRequired,
    async (request, response) => {
      const { email, password: plaintext } = parseInput(login, request.body);
      const account = await db.user.findUnique({
        where: { email, kind: "ACCOUNT" },
        select: { id: true, passwordHash: true, profile: true },
      });
      const verified = await verifyPassword(plaintext, account?.passwordHash);
      if (!verified || !account?.profile) {
        throw new HttpError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid email or password",
        );
      }
      const session = createSessionData("BROWSER");
      await db.session.create({
        data: { ...session.data, userId: account.id },
      });
      writeBrowserSession(response, options.secure, session);
      response.json({ profile: profileView(account.profile) });
    },
  );

  router.post(
    "/auth/demo",
    requireOrigin,
    demoLimiter,
    async (request, response) => {
      if (browserToken(request, options.secure)) {
        const current = await authenticateBrowser(
          db,
          request,
          options.secure,
        ).catch((error: unknown) => {
          if (error instanceof HttpError && error.code === "UNAUTHENTICATED")
            return null;
          throw error;
        });
        if (current) {
          response.json({
            profile: profileView(await getProfile(db, current.userId)),
          });
          return;
        }
      }
      const session = createSessionData("BROWSER", demoDurationMs);
      const { profile } = await db.user.create({
        data: {
          kind: "EVAL",
          profile: {
            create: {
              displayName: "Demo guest",
              address: "Simulated delivery address",
              city: "Bengaluru",
              diet: "veg",
              allergens: ["peanut"],
              budgetPaise: 80_000,
            },
          },
          cart: { create: {} },
          sessions: { create: session.data },
        },
        select: { profile: true },
      });
      if (!profile) throw new Error("Demo creation returned no profile");
      writeBrowserSession(response, options.secure, session);
      response.status(201).json({ profile: profileView(profile) });
    },
  );

  router.post("/auth/logout", requireOrigin, async (request, response) => {
    await revokeBrowserSession(db, request, response, options.secure);
    response.status(204).end();
  });

  router.get("/profile", async (request, response) => {
    const { userId } = await authenticateApiRequest(
      db,
      request,
      options.secure,
    );
    response.json({ profile: profileView(await getProfile(db, userId)) });
  });

  router.patch("/profile", jsonRequired, async (request, response) => {
    if (!request.get("authorization") && !request.get("origin")) {
      throw new HttpError(
        403,
        "ORIGIN_REQUIRED",
        "A trusted browser origin is required",
      );
    }
    const { userId } = await authenticateApiRequest(
      db,
      request,
      options.secure,
    );
    const profile = await updateProfile(
      db,
      userId,
      parseInput(profilePatchSchema, request.body),
    );
    response.json({ profile: profileView(profile) });
  });

  router.post(
    "/eval/token",
    requestsPerMinute(120),
    jsonRequired,
    async (request, response) => {
      const profile = parseInput(evalTokenRequestSchema, request.body);
      const session = createSessionData("BEARER");
      await db.user.create({
        data: {
          kind: "EVAL",
          profile: {
            create: {
              city: profile.city,
              diet: profile.diet,
              allergens: profile.allergens,
              budgetPaise: Math.round(profile.budget * 100),
            },
          },
          cart: { create: {} },
          sessions: { create: session.data },
        },
        select: { id: true },
      });
      response.json({ token: session.token });
    },
  );

  return router;
}

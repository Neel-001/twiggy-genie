import type { LanguageModel } from "ai";
import { Router, type Response } from "express";
import { z } from "zod";
import { genieTurnInput, pendingGenieAction } from "@twiggy/contracts/genie";
import { authenticateApiRequest } from "../auth/sessions.ts";
import { decodeConstraints } from "../commerce/rules.ts";
import type { Database } from "../db.ts";
import { HttpError } from "../http-error.ts";
import { jsonRequired, ownerRouteOrigin, parseInput } from "../http-input.ts";
import { redactedText } from "./intent.ts";
import { GenieToolError, usingMcp } from "./mcp-client.ts";
import { runGenie } from "./run.ts";
import {
  beginTurn,
  finishTurn,
  listConversations,
  readConversation,
  turnTimeout,
  type GenieEvent,
  type Transition,
} from "./store.ts";

function frame(response: Response, event: GenieEvent) {
  if (!response.destroyed && !response.writableEnded) {
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
}

function openStream(response: Response) {
  response.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();
}

function publicFailure(error: unknown, timedOut: boolean) {
  if (timedOut)
    return {
      code: "TURN_TIMED_OUT",
      message:
        "Genie ran out of time. Check the current cart or order before continuing.",
    };
  if (error instanceof HttpError || error instanceof GenieToolError) {
    return { code: error.code, message: error.message };
  }
  return {
    code: "TURN_FAILED",
    message:
      "Genie could not finish this turn. Check the current cart or order before continuing.",
  };
}

export function genieRouter(
  db: Database,
  config: {
    origins: readonly string[];
    secure: boolean;
    mcpUrl: () => URL;
    model?: LanguageModel;
  },
) {
  const router = Router();
  router.use(
    "/genie",
    ownerRouteOrigin(config.origins),
    (_request, response, next) => {
      response.setHeader("Cache-Control", "no-store");
      next();
    },
  );

  router.get("/genie/conversations", async (request, response) => {
    const { userId } = await authenticateApiRequest(db, request, config.secure);
    response.json(await listConversations(db, userId));
  });

  router.get("/genie/conversations/:id", async (request, response) => {
    const { userId } = await authenticateApiRequest(db, request, config.secure);
    response.json(
      await readConversation(
        db,
        userId,
        parseInput(z.uuid(), request.params.id),
      ),
    );
  });

  router.post("/genie/chat", jsonRequired, async (request, response) => {
    const authorization = request.get("authorization");
    if (authorization === undefined && !request.get("origin")) {
      throw new HttpError(
        403,
        "ORIGIN_REQUIRED",
        "A trusted browser origin is required",
      );
    }
    const { userId } = await authenticateApiRequest(db, request, config.secure);
    const input = parseInput(genieTurnInput, request.body);
    const profile = await db.profile.findUniqueOrThrow({
      where: { userId },
      select: { address: true },
    });
    const userText = redactedText(
      input.message ??
        (input.decision === "approve"
          ? "Approve current action"
          : "Decline current action"),
      profile.address,
    );
    const started = await beginTurn(db, userId, input, userText);
    openStream(response);
    if (started.replay) {
      for (const event of started.replay) frame(response, event);
      response.end();
      return;
    }

    const disconnected = new AbortController();
    const deadline = AbortSignal.timeout(turnTimeout);
    const signal = AbortSignal.any([deadline, disconnected.signal]);
    const abort = () => {
      if (!response.writableEnded) disconnected.abort();
    };
    response.once("close", abort);
    if (response.destroyed) disconnected.abort();
    const { conversation, history } = started;
    const protocol: GenieEvent[] = [
      {
        type: "conversation",
        conversation_id: conversation.id,
        request_id: input.request_id,
      },
    ];
    frame(response, protocol[0]!);
    const tail: GenieEvent[] = [];
    const emit = (event: GenieEvent) => {
      if (event.type === "tool" || event.type === "usage") {
        protocol.push(event);
        frame(response, event);
      } else {
        tail.push(event);
      }
    };

    const transition: Transition = {
      state: conversation.state,
      pending: null,
      constraints: {},
      lastOrderId: conversation.lastOrderId,
    };
    let text: string;
    let failed = false;
    try {
      transition.constraints = decodeConstraints(conversation.constraints);
      transition.pending =
        conversation.pending === null
          ? null
          : pendingGenieAction.parse(conversation.pending);
      text = await usingMcp(
        db,
        userId,
        authorization,
        config.mcpUrl(),
        signal,
        emit,
        (tools) =>
          runGenie({
            model: config.model,
            tools,
            input,
            userText,
            state: transition,
            history,
            signal,
            emit,
          }),
      );
    } catch (error) {
      failed = true;
      const failure = publicFailure(error, deadline.aborted);
      emit({ type: "error", ...failure });
      text = failure.message;
    }

    tail.push(
      ...(text.match(/.{1,180}/gs) ?? []).map((delta) => ({
        type: "text_delta",
        delta,
      })),
    );
    tail.push({ type: "done", state: transition.state });
    try {
      await finishTurn(
        db,
        conversation,
        input.request_id,
        transition,
        [...protocol, ...tail],
        text,
        failed,
      );
      // Approval events are delivered only after their matching server state has committed.
      for (const event of tail) frame(response, event);
    } catch {
      frame(response, {
        type: "error",
        code: "TURN_SAVE_FAILED",
        message:
          "The chat could not be saved. Check the cart or order before retrying.",
      });
    } finally {
      response.removeListener("close", abort);
      if (!response.destroyed) response.end();
    }
  });
  return router;
}

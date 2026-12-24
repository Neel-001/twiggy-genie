import type { Allergen, City, Diet } from "@twiggy/contracts";
import type { GenieTurnInput } from "@twiggy/contracts/genie";
import type {
  cartOutputSchema,
  menuOutputSchema,
  orderOutputSchema,
  searchOutputSchema,
} from "@twiggy/contracts/mcp";

export type Profile = {
  display_name: string | null;
  address: string | null;
  city: City;
  latitude: number | null;
  longitude: number | null;
  diet: Diet;
  allergens: Allergen[];
  budget: number;
};

type Output<T extends { _output: unknown }> = T["_output"];
export type Cart = Output<typeof cartOutputSchema>;
export type Order = Output<typeof orderOutputSchema>;
export type Menu = Output<typeof menuOutputSchema>;
export type Search = Output<typeof searchOutputSchema>;
export type Dish = Menu["dishes"][number];
export type GenieInput = GenieTurnInput;
export type Approval = {
  approval_id: string;
  action: "place" | "high_value" | "clear" | "constraints" | "cancel";
  expires_at: string;
  cart_version?: number;
  total?: number;
};

type ToolEvent = {
  type: "tool";
  name: string;
  phase: "started" | "finished";
  arguments?: Record<string, unknown>;
  duration_ms?: number;
  ok?: boolean;
  code?: string;
};
export type GenieEvent =
  | ToolEvent
  | ({ type: "approval" } & Approval)
  | { type: "conversation"; conversation_id: string; request_id: string }
  | {
      type: "preview";
      cart: Cart;
      expires_at: string;
      requires_additional_confirmation: boolean;
    }
  | {
      type: "options";
      recommendation_reason?: "usual" | "meal";
      dishes: (Pick<Dish, "dish_id" | "name" | "price" | "eta_minutes"> & {
        restaurant?: string;
        restaurant_id?: string;
      })[];
    }
  | { type: "cart"; cart: Cart }
  | { type: "order"; order: Order }
  | { type: "error"; code: string; message: string }
  | { type: "text_delta"; delta: string }
  | { type: "done"; state: string }
  | { type: "usage" };

export type Turn = {
  request_id: string;
  user_text: string;
  events: GenieEvent[];
  status?: string;
};
export type Conversation = {
  conversation_id: string;
  approval: Approval | null;
  turns: Turn[];
};
export type ConversationLink = { id: string; title: string };
export type Orders = { orders: Order[]; has_more: boolean };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch("/api" + path, { cache: "no-store", ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = new ApiError(
      response.status,
      body?.error?.code ?? "REQUEST_FAILED",
      body?.error?.message ??
        "Twiggy could not complete that request. Try again.",
    );
    if (error.status === 401 && error.code !== "INVALID_CREDENTIALS") {
      window.dispatchEvent(new Event("twiggy:session-expired"));
    }
    throw error;
  }
  return response;
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await request(path, {
    method,
    signal,
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  return response.status === 204 ? (undefined as T) : response.json();
}

export async function streamChat(
  input: GenieInput,
  onEvent: (event: GenieEvent) => void,
  signal: AbortSignal,
) {
  const response = await request("/genie/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(input),
    signal,
  });
  if (
    !response.body ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  ) {
    throw new Error("The chat stream is unavailable.");
  }
  let done = false;
  let buffer = "";
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        const event: GenieEvent = JSON.parse(data);
        onEvent(event);
        if (event.type === "done") done = true;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!done)
    throw new Error(
      "The chat connection ended early. Check your cart or order before trying again.",
    );
}

export function errorText(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError)
    return "Could not reach Twiggy. Check your connection and try again.";
  return error instanceof Error
    ? error.message
    : "Something went wrong. Try again.";
}

export const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
}).format;
export const dietLabels = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian",
};
export const allergenLabel = (value: string) => value.replaceAll("_", " ");
export const statusLabel = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());

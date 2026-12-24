import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type Ref,
  type SetStateAction,
} from "react";
import {
  api,
  dietLabels,
  errorText,
  money,
  streamChat,
  statusLabel,
  type Approval,
  type Cart,
  type Conversation,
  type ConversationLink,
  type GenieEvent,
  type GenieInput,
  type Order,
  type Profile,
  type Turn,
} from "./api.ts";

import { VoiceControls } from "./voice.tsx";

const cartTools = new Set([
  "add_to_cart",
  "update_cart_item",
  "remove_from_cart",
  "swap_cart_item",
  "clear_cart",
  "update_cart_constraints",
  "place_order",
]);
const policyBlocks = new Set([
  "RESTAURANT_UNAVAILABLE",
  "RESTAURANT_CLOSED",
  "INVALID_ITEM_METADATA",
  "DIET_VIOLATION",
  "ALLERGEN_VIOLATION",
  "ITEM_PRICE_EXCEEDED",
  "SPICE_MISMATCH",
  "ETA_EXCEEDED",
  "BUDGET_EXCEEDED",
]);
type Effects = {
  refreshCart: () => void;
  acceptCart: (cart: Cart) => void;
  acceptOrder: (order: Order) => void;
};

export function useChat(effects: Effects) {
  const [id, setId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState(() => new Map<string | null, string>());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [links, setLinks] = useState<ConversationLink[]>([]);
  const [historyError, setHistoryError] = useState("");
  const running = useRef<AbortController | null>(null);
  const hydrating = useRef<AbortController | null>(null);
  const activeId = useRef<string | null>(null);

  function setDraft(update: SetStateAction<string>) {
    const key = activeId.current;
    setDrafts((current) => {
      const before = current.get(key) ?? "";
      const draft = typeof update === "function" ? update(before) : update;
      if (draft === before) return current;
      const next = new Map(current);
      if (draft) next.set(key, draft);
      else next.delete(key);
      return next;
    });
  }

  function refreshLinks(signal?: AbortSignal) {
    return api<{ conversations: ConversationLink[] }>(
      "/genie/conversations",
      "GET",
      undefined,
      signal,
    )
      .then((data) => {
        if (!signal?.aborted) {
          setLinks(data.conversations);
          setHistoryError("");
        }
      })
      .catch((e) => {
        if (!signal?.aborted) setHistoryError(errorText(e));
      });
  }

  async function hydrate(conversationId: string, abort: AbortController) {
    try {
      const result = await api<Conversation>(
        "/genie/conversations/" + conversationId,
        "GET",
        undefined,
        abort.signal,
      );
      if (abort.signal.aborted || activeId.current !== conversationId) return;
      setTurns(result.turns);
      setApproval(result.approval);
    } catch (e) {
      if (!abort.signal.aborted) setError(errorText(e));
    } finally {
      if (hydrating.current === abort) {
        hydrating.current = null;
        setLoading(false);
      }
    }
  }

  function choose(conversationId: string | null, syncHash = true) {
    if (
      running.current ||
      (conversationId === activeId.current && conversationId !== null)
    )
      return;
    hydrating.current?.abort();
    hydrating.current = null;
    activeId.current = conversationId;
    setId(conversationId);
    setError("");
    setTurns([]);
    setApproval(null);
    setLoading(Boolean(conversationId));
    if (syncHash)
      location.hash = conversationId ? "chat/" + conversationId : "chat";
    if (conversationId) {
      const abort = new AbortController();
      hydrating.current = abort;
      void hydrate(conversationId, abort);
    }
  }

  useEffect(() => {
    const abort = new AbortController();
    void refreshLinks(abort.signal);
    function fromHash() {
      const match = location.hash.match(/^#chat\/([a-f0-9-]{36})$/i);
      if (match?.[1]) choose(match[1], false);
      else if (location.hash === "#chat" && activeId.current)
        choose(null, false);
    }
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      abort.abort();
      running.current?.abort();
      hydrating.current?.abort();
    };
  }, []);

  async function send(
    message: string | { decision: "approve" | "decline"; approval_id: string },
  ) {
    if (running.current || hydrating.current) return;
    const payload: GenieInput = {
      request_id: crypto.randomUUID(),
      ...(activeId.current && { conversation_id: activeId.current }),
      ...(typeof message === "string"
        ? {
            message,
            time_zone:
              Intl.DateTimeFormat().resolvedOptions().timeZone ||
              "Asia/Kolkata",
          }
        : message),
    };
    const abort = new AbortController();
    running.current = abort;
    setError("");
    setBusy(true);
    setTurns((previous) => [
      ...previous,
      {
        request_id: payload.request_id,
        user_text:
          typeof message === "string"
            ? message
            : message.decision === "approve"
              ? "Approve current action"
              : "Decline current action",
        events: [],
      },
    ]);
    let updatedApproval: Approval | null = null;
    try {
      await streamChat(
        payload,
        (event) => {
          setTurns((previous) =>
            previous.map((turn) =>
              turn.request_id === payload.request_id
                ? { ...turn, events: [...turn.events, event] }
                : turn,
            ),
          );
          if (event.type === "conversation") {
            if (activeId.current !== event.conversation_id) {
              const previousId = activeId.current;
              activeId.current = event.conversation_id;
              setId(event.conversation_id);
              setDrafts((current) => {
                const draft = current.get(previousId);
                if (!draft) return current;
                const next = new Map(current);
                next.delete(previousId);
                next.set(event.conversation_id, draft);
                return next;
              });
              if (!location.hash || location.hash === "#chat") {
                history.replaceState(
                  null,
                  "",
                  "#chat/" + event.conversation_id,
                );
              }
            }
          }
          if (
            event.type === "tool" &&
            event.phase === "finished" &&
            cartTools.has(event.name)
          )
            effects.refreshCart();
          if (event.type === "cart" || event.type === "preview")
            effects.acceptCart(event.cart);
          if (event.type === "order") {
            effects.acceptOrder(event.order);
            effects.refreshCart();
          }
          if (event.type === "approval") updatedApproval = event;
          if (event.type === "done") setApproval(updatedApproval);
        },
        abort.signal,
      );
    } catch (e) {
      setError(
        abort.signal.aborted
          ? "Stopped waiting for Genie. Check the cart or orders for changes before continuing."
          : errorText(e),
      );
      // A write may already be committed. Remove stale approval buttons and reload saved state on demand.
      setApproval(null);
    } finally {
      if (running.current === abort) {
        running.current = null;
        setBusy(false);
        effects.refreshCart();
        void refreshLinks();
      }
    }
  }

  return {
    id,
    draft: drafts.get(id) ?? "",
    setDraft,
    turns,
    approval,
    loading,
    busy,
    error,
    links,
    historyError,
    choose,
    send,
    refreshLinks: () => void refreshLinks(),
    stop: () => running.current?.abort(),
    reload: () => {
      const current = activeId.current;
      if (!current || running.current || hydrating.current) return;
      const abort = new AbortController();
      hydrating.current = abort;
      setLoading(true);
      setError("");
      void hydrate(current, abort);
    },
  };
}

type Chat = ReturnType<typeof useChat>;
type Tool = Extract<GenieEvent, { type: "tool" }>;

function Trace({ events }: { events: GenieEvent[] }) {
  const calls: { start: Tool; result?: Tool }[] = [];
  for (const event of events) {
    if (event.type !== "tool") continue;
    if (event.phase === "started") calls.push({ start: event });
    else {
      const started = calls.findLast(
        (call) => call.start.name === event.name && !call.result,
      );
      if (started) started.result = event;
    }
  }
  if (!calls.length) return null;
  return (
    <details className="trace">
      <summary>
        MCP activity{" "}
        <span>
          {calls.length} {calls.length === 1 ? "call" : "calls"}
        </span>
      </summary>
      <ol>
        {calls.map(({ start, result }, index) => (
          <li key={index}>
            <div className="cart-line">
              <code>{start.name}</code>
              <span>
                {result
                  ? (result.ok
                      ? "Succeeded"
                      : result.code && policyBlocks.has(result.code)
                        ? "Blocked by order rules"
                        : "Error") +
                    " · " +
                    result.duration_ms +
                    " ms"
                  : "Running…"}
              </span>
            </div>
            {start.arguments && !!Object.keys(start.arguments).length && (
              <pre>{JSON.stringify(start.arguments, null, 2)}</pre>
            )}
            {result?.code && <p className="fine">{result.code}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

function Review({
  sectionRef,
  approval,
  preview,
  expired,
  invalid,
  busy,
  chat,
}: {
  sectionRef: Ref<HTMLElement>;
  approval: Approval;
  preview: Extract<GenieEvent, { type: "preview" }> | undefined;
  expired: boolean;
  invalid: boolean;
  busy: boolean;
  chat: Chat;
}) {
  const labels = {
    place: ["Review your order", "Confirm order"],
    high_value: ["Confirm the total again", "Confirm high-value order"],
    cancel: ["Cancel this order?", "Confirm cancellation"],
    clear: ["Clear the cart?", "Confirm clearing cart"],
    constraints: ["Apply these changes?", "Confirm changes"],
  };
  const [title, button] = labels[approval.action];
  const checkout =
    approval.action === "place" || approval.action === "high_value";
  const shown =
    checkout && preview?.cart.cart_version === approval.cart_version
      ? preview?.cart
      : undefined;
  const status = invalid
    ? "The cart changed after this review."
    : expired
      ? "This approval expired."
      : checkout && !shown
        ? "The order preview is no longer in this chat’s recent history."
        : "";
  const total = approval.total ?? shown?.total;
  const beginsHighValue =
    approval.action === "place" && preview?.requires_additional_confirmation;
  return (
    <section
      className="review panel"
      aria-label={title}
      ref={sectionRef}
      tabIndex={-1}
    >
      <div className="cart-line">
        <h2>{title}</h2>
        {checkout && <span className="tag">Simulated order</span>}
      </div>
      {shown && !status && (
        <>
          <p className="review-restaurant">{shown.restaurant?.name}</p>
          <ul>
            {shown.items.map((item) => (
              <li key={item.dish_id}>
                <span>
                  {item.quantity} × {item.name}
                </span>
                <strong>{money(item.line_total)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {total !== undefined && !status && (
        <div className="review-totals">
          <div>
            <span>Total</span>
            <strong>{money(total)}</strong>
          </div>
          {shown?.eta_minutes != null && (
            <div>
              <span>Estimated delivery</span>
              <strong>{shown.eta_minutes} min</strong>
            </div>
          )}
        </div>
      )}
      {approval.action === "high_value" && !status && (
        <p className="fine">
          This total exceeds ₹2,000. A second approval is required.
        </p>
      )}
      {beginsHighValue && !status && (
        <p className="fine">Orders over ₹2,000 need a second approval.</p>
      )}
      {status ? (
        <p role="status" className="error">
          {status}
          {!checkout && " Start the action again to review it."}
        </p>
      ) : (
        <p className="fine">
          Expires at{" "}
          {new Date(approval.expires_at).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
          .
        </p>
      )}
      {status && checkout && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void chat.send("Preview my cart")}
          >
            Refresh preview
          </button>
        </div>
      )}
      {!status && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() =>
              void chat.send({
                decision: "approve",
                approval_id: approval.approval_id,
              })
            }
          >
            {beginsHighValue ? "Continue to second approval" : button}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() =>
              void chat.send({
                decision: "decline",
                approval_id: approval.approval_id,
              })
            }
          >
            Decline
          </button>
        </div>
      )}
    </section>
  );
}

export function ChatPage({
  chat,
  profile,
  cart,
  order,
  openOrders,
}: {
  chat: Chat;
  profile: Profile;
  cart: Cart | null;
  order: Order | undefined;
  openOrders: (orderId: string) => void;
}) {
  const { draft, setDraft } = chat;
  const [voiceLanguage, setVoiceLanguage] = useState("en-IN");
  const [now, setNow] = useState(() => Date.now());
  const chatBody = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const review = useRef<HTMLElement>(null);
  const focusedApproval = useRef<string | null>(null);
  const followLatest = useRef(true);
  const lastTurn = chat.turns.at(-1);
  const latestReply = lastTurn?.events.some((event) => event.type === "done")
    ? lastTurn.events
        .filter((event) => event.type === "text_delta")
        .map((event) => event.delta)
        .join("")
    : "";
  const preview = chat.turns
    .flatMap((turn) => turn.events)
    .findLast((event) => event.type === "preview");
  useEffect(() => {
    if (!chat.approval) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [chat.approval]);
  const messageCount = chat.turns.length;
  const approvalId = chat.approval?.approval_id;
  useEffect(() => {
    followLatest.current = true;
  }, [messageCount, chat.id]);
  useEffect(() => {
    focusedApproval.current = null;
  }, [chat.id]);
  useEffect(() => {
    if (messageCount > 0 && followLatest.current && chatBody.current)
      chatBody.current.scrollTop = chatBody.current.scrollHeight;
  }, [messageCount, approvalId, chat.busy, chat.id]);
  useEffect(() => {
    if (
      !approvalId ||
      chat.busy ||
      focusedApproval.current === approvalId ||
      !followLatest.current
    )
      return;
    focusedApproval.current = approvalId;
    if (
      document.activeElement === composer.current &&
      composer.current?.value.trim()
    )
      return;
    review.current?.focus({ preventScroll: true });
    review.current?.scrollIntoView({ block: "nearest" });
  }, [approvalId, chat.busy]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || chat.busy || chat.loading) return;
    followLatest.current = true;
    void chat.send(draft.trim());
    setDraft("");
  }

  const cap = money(profile.budget);
  const preference =
    profile.diet === "nonveg"
      ? "food"
      : dietLabels[profile.diet].toLowerCase() + " food";
  const exclude = profile.allergens.length
    ? `, avoiding ${profile.allergens.map((value) => value.replaceAll("_", " ")).join(", ")}`
    : "";
  const suggestions = [
    {
      title: "Browse by budget",
      text: `Show me ${preference} in ${profile.city} within ${cap}${exclude}.`,
    },
    { title: "Meal for right now", text: "What should I eat right now?" },
    { title: "Your usual dishes", text: "What are my usual dishes?" },
    {
      title: "Try something spicy",
      text: `Suggest spicy ${preference} in ${profile.city} within ${cap}${exclude}.`,
    },
  ];
  return (
    <section className="chat-page" aria-label="Genie chat">
      <div
        className="chat-body"
        ref={chatBody}
        onScroll={({ currentTarget }) => {
          const { scrollHeight, scrollTop, clientHeight } = currentTarget;
          followLatest.current = scrollHeight - scrollTop - clientHeight < 72;
        }}
      >
        {chat.loading ? (
          <p role="status" className="fine">
            Loading conversation…
          </p>
        ) : (
          !chat.turns.length && (
            <>
              <div className="chat-hero">
                <div className="hero-copy">
                  <div className="hero-kicker">
                    <span aria-hidden="true">✦</span> Your food assistant
                  </div>
                  <h1>
                    What are you
                    <br />
                    craving?
                  </h1>
                  <p>
                    Tell Genie what sounds good. Add a budget, delivery time or
                    dietary preference to narrow it down.
                  </p>
                </div>
                <small>Illustrative image</small>
              </div>
              <div className="starter-heading">
                <h2>Try asking</h2>
                <span>
                  {profile.city} · {dietLabels[profile.diet]} · {cap} budget
                </span>
              </div>
              <div className="prompt-grid">
                {suggestions.map(({ title, text }) => (
                  <button
                    type="button"
                    key={title}
                    onClick={() => {
                      setDraft(text);
                      composer.current?.focus();
                    }}
                  >
                    <strong>{title}</strong>
                    <span>{text}</span>
                  </button>
                ))}
              </div>
            </>
          )
        )}
        {chat.turns.length > 0 && (
          <div
            className="messages"
            role="log"
            aria-live="polite"
            aria-label="Conversation messages"
          >
            {chat.turns.map((turn) => {
              const text = turn.events
                .filter((event) => event.type === "text_delta")
                .map((event) => event.delta)
                .join("");
              const options = turn.events.findLast(
                (event) => event.type === "options",
              );
              const failure = turn.events.findLast(
                (event) => event.type === "error",
              );
              const reportedInReply = failure && text.includes(failure.message);
              return (
                <article className="turn" key={turn.request_id}>
                  <div className="user-message">
                    <span className="sr-only">You: </span>
                    {turn.user_text}
                  </div>
                  {!!turn.events.length && (
                    <div className="genie-message">
                      <div className="genie-label">
                        <span aria-hidden="true">✦</span> Genie
                      </div>
                      {text && (
                        <p className={reportedInReply ? "error" : undefined}>
                          {text}
                        </p>
                      )}
                      {failure && !reportedInReply && (
                        <p className="error">{failure.message}</p>
                      )}
                      {options && (
                        <ul
                          className="chat-options"
                          aria-label="Suggested dishes"
                        >
                          {options.dishes.map((dish) => (
                            <li key={dish.dish_id}>
                              <div className="option-dish">
                                <strong>{dish.name}</strong>
                                {dish.restaurant && (
                                  <span>{dish.restaurant}</span>
                                )}
                              </div>
                              <div className="option-details">
                                <strong>{money(dish.price)}</strong>
                                <span>{dish.eta_minutes} min delivery</span>
                              </div>
                              {dish.restaurant_id && (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={chat.busy}
                                  aria-label={`Choose ${dish.name}`}
                                  onClick={() => {
                                    setDraft(
                                      dish.restaurant
                                        ? `Add ${dish.name} (${dish.dish_id}) from ${dish.restaurant} (${dish.restaurant_id})`
                                        : `Add ${dish.dish_id} from ${dish.restaurant_id}`,
                                    );
                                    composer.current?.focus();
                                  }}
                                >
                                  Choose
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      <Trace events={turn.events} />
                    </div>
                  )}
                  {turn.status === "RUNNING" && turn !== lastTurn && (
                    <p className="fine">This turn was interrupted.</p>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {chat.busy && (
          <p className="working" role="status">
            <span aria-hidden="true" /> Genie is working…
          </p>
        )}
        {chat.error && (
          <div className="error" role="alert">
            {chat.error}
            {chat.id && (
              <button
                type="button"
                className="link"
                disabled={chat.busy}
                onClick={chat.reload}
              >
                Reload saved chat
              </button>
            )}
          </div>
        )}
        {order && (
          <section className="live-order panel" aria-label="Live order update">
            <div role="status">
              <span className="order-dot" aria-hidden="true" />
              <strong>{statusLabel(order.status)}</strong>
              <span> · Order {order.order_id.slice(0, 8)}</span>
            </div>
            <button
              type="button"
              className="quiet"
              onClick={() => openOrders(order.order_id)}
            >
              View tracking →
            </button>
          </section>
        )}
        {chat.approval && (
          <Review
            sectionRef={review}
            approval={chat.approval}
            preview={preview}
            busy={chat.busy || chat.loading}
            expired={
              Date.parse(chat.approval.expires_at) <= Math.max(now, Date.now())
            }
            invalid={
              chat.approval.cart_version !== undefined &&
              !!cart &&
              chat.approval.cart_version !== cart.cart_version
            }
            chat={chat}
          />
        )}
      </div>
      <div className="composer-wrap">
        <form className="composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="message">
            Message Genie
          </label>
          <textarea
            id="message"
            ref={composer}
            rows={2}
            maxLength={1600}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask Genie for something delicious…"
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {chat.busy ? (
            <button type="button" className="secondary" onClick={chat.stop}>
              Stop
            </button>
          ) : (
            <button
              className="primary"
              disabled={!draft.trim() || chat.loading}
              aria-label="Send message"
            >
              Send <span aria-hidden="true">↑</span>
            </button>
          )}
        </form>
        <VoiceControls
          key={chat.id ?? "new"}
          busy={chat.busy || chat.loading}
          reply={latestReply}
          language={voiceLanguage}
          onLanguageChange={setVoiceLanguage}
          onTranscript={(text) => {
            setDraft((current) =>
              [current.trim(), text].filter(Boolean).join(" ").slice(0, 1600),
            );
            composer.current?.focus();
          }}
        />
        <p className="fine">
          Review the cart before confirming any simulated order.
        </p>
      </div>
    </section>
  );
}

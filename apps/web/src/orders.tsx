import { useEffect, useState } from "react";
import {
  api,
  errorText,
  money,
  statusLabel,
  type Cart,
  type Order,
  type Orders,
} from "./api.ts";

function newer(current: Order | undefined, next: Order) {
  return !current || next.timeline.length >= current.timeline.length
    ? next
    : current;
}

export function useOrders() {
  const [snapshot, setSnapshot] = useState<Orders | null>(null);
  const [connection, setConnection] = useState<
    "connecting" | "live" | "reconnecting"
  >("connecting");
  const [error, setError] = useState("");

  useEffect(() => {
    const channel = new EventSource("/api/orders/events");
    const abort = new AbortController();
    const hydrate = () => {
      void api<Orders>("/orders", "GET", undefined, abort.signal)
        .then((data) => {
          if (!abort.signal.aborted) {
            setSnapshot((current) => ({
              ...data,
              orders: data.orders.map((order) =>
                newer(
                  current?.orders.find(
                    (old) => old.order_id === order.order_id,
                  ),
                  order,
                ),
              ),
            }));
            setError("");
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(errorText(e));
        });
    };
    channel.addEventListener("orders", (event: MessageEvent<string>) => {
      const data: Orders = JSON.parse(event.data);
      setConnection("live");
      setError("");
      setSnapshot(data);
    });
    channel.onopen = () => setConnection("live");
    channel.onerror = () => {
      setConnection("reconnecting");
      hydrate();
    };
    channel.addEventListener(
      "tracking_error",
      (event: MessageEvent<string>) => {
        if (JSON.parse(event.data).code === "UNAUTHENTICATED") {
          channel.close();
          window.dispatchEvent(new Event("twiggy:session-expired"));
        }
      },
    );
    // If a proxy refuses SSE, periodically hydrate the authoritative timeline until it recovers.
    const fallback = setInterval(() => {
      if (channel.readyState !== EventSource.OPEN) hydrate();
    }, 7500);
    hydrate();
    return () => {
      channel.close();
      abort.abort();
      clearInterval(fallback);
    };
  }, []);

  function accept(order: Order) {
    setSnapshot((current) => {
      const found = current?.orders.find(
        (item) => item.order_id === order.order_id,
      );
      return {
        orders: found
          ? current!.orders.map((item) =>
              item.order_id === order.order_id ? newer(item, order) : item,
            )
          : [order, ...(current?.orders ?? [])],
        has_more: current?.has_more ?? false,
      };
    });
  }

  return { snapshot, connection, error, accept };
}

const lifecycle = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export function OrdersPage({
  feed,
  cart,
  initialOrderId,
  busy: cartBusy,
  repeat,
}: {
  feed: ReturnType<typeof useOrders>;
  cart: Cart | null;
  initialOrderId?: string;
  busy: boolean;
  repeat: (orderId: string, cartVersion: number) => Promise<boolean>;
}) {
  const [older, setOlder] = useState<Orders | null>(null);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initialOrderId ?? "");
  const [cancelling, setCancelling] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [repeatedOrderId, setRepeatedOrderId] = useState("");
  const rows = [
    ...(feed.snapshot?.orders ?? []),
    ...(older?.orders ?? []),
  ].filter(
    (order, index, all) =>
      all.findIndex((candidate) => candidate.order_id === order.order_id) ===
      index,
  );
  const current = rows.find((row) => row.order_id === selected) ?? rows[0];

  async function loadOlder() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<Orders>("/orders?page=" + (page + 1));
      setOlder({ ...next, orders: [...(older?.orders ?? []), ...next.orders] });
      setPage(page + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(order: Order) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const latest = await api<Order>(
        "/orders/" + order.order_id + "/cancel",
        "POST",
        {},
      );
      feed.accept(latest);
      setCancelling("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const timeline =
    current?.status === "CANCELLED"
      ? current.timeline.map((event) => event.status)
      : lifecycle;
  return (
    <section className="content-page">
      <div className="page-heading">
        <div>
          <h1>Your orders</h1>
          <p>Track simulated deliveries and review past orders.</p>
        </div>
        <span className="tag" role="status">
          {feed.connection === "live"
            ? "Live updates"
            : "Reconnecting to tracking"}
        </span>
      </div>
      {(feed.error || error) && (
        <p className="error" role="alert">
          {error || feed.error}
        </p>
      )}
      {!feed.snapshot && !feed.error && <p role="status">Loading orders…</p>}
      {feed.snapshot && !rows.length && (
        <div className="panel empty-list">
          <h2>No orders yet</h2>
          <p>Confirmed orders will appear here.</p>
          <a className="secondary button-link" href="#chat">
            Ask Genie
          </a>
        </div>
      )}
      {!!rows.length && (
        <div className="order-layout">
          <div className="order-list" aria-label="Order history">
            {rows.map((order) => (
              <button
                type="button"
                key={order.order_id}
                className={
                  "panel order-row" +
                  (order.order_id === current?.order_id ? " selected" : "")
                }
                aria-pressed={order.order_id === current?.order_id}
                onClick={() => {
                  setSelected(order.order_id);
                  setCancelling("");
                  setError("");
                  setRepeatedOrderId("");
                }}
              >
                <strong>{order.items[0]?.name ?? "Simulated order"}</strong>
                <span>
                  {statusLabel(order.status)} · {money(order.total)}
                </span>
                <small>
                  {new Date(
                    order.timeline[0]?.occurred_at ?? "",
                  ).toLocaleString()}
                </small>
              </button>
            ))}
            {(older?.has_more ?? feed.snapshot?.has_more) && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void loadOlder()}
              >
                Load older orders
              </button>
            )}
          </div>
          {current && (
            <article className="panel timeline-card">
              <div className="cart-line">
                <h2>Order {current.order_id.slice(0, 8)}</h2>
                <span className="tag">{statusLabel(current.status)}</span>
              </div>
              <p className="fine">
                Simulated order · Estimated delivery {current.eta_minutes} min
              </p>
              <ol className="timeline">
                {timeline.map((status) => {
                  const event = current.timeline.find(
                    (entry) => entry.status === status,
                  );
                  return (
                    <li
                      className={event ? "reached" : ""}
                      key={status}
                      aria-current={
                        status === current.status ? "step" : undefined
                      }
                    >
                      <span>{statusLabel(status)}</span>
                      {event && (
                        <time dateTime={event.occurred_at}>
                          {new Date(event.occurred_at).toLocaleTimeString()}
                        </time>
                      )}
                    </li>
                  );
                })}
              </ol>
              <ul className="order-items">
                {current.items.map((item) => (
                  <li className="cart-line" key={item.dish_id}>
                    <span>
                      {item.quantity} × {item.name}
                    </span>
                    <strong>{money(item.line_total)}</strong>
                  </li>
                ))}
              </ul>
              <div className="cart-line cart-total">
                <strong>Order total</strong>
                <strong>{money(current.total)}</strong>
              </div>
              {current.status === "DELIVERED" && (
                <section
                  className="notice repeat-order"
                  aria-label="Repeat order"
                >
                  {repeatedOrderId === current.order_id ? (
                    <p role="status">
                      Items added. Review the current prices in your cart.
                    </p>
                  ) : (
                    <>
                      <p>
                        {cart?.items.length
                          ? "Empty your current cart to repeat this order."
                          : "Add the same items at today’s prices. Check out when you’re ready."}
                      </p>
                      <button
                        type="button"
                        className="secondary"
                        disabled={cartBusy || !cart || cart.items.length > 0}
                        onClick={async () => {
                          if (
                            cart &&
                            (await repeat(current.order_id, cart.cart_version))
                          )
                            setRepeatedOrderId(current.order_id);
                        }}
                      >
                        Add order to cart
                      </button>
                    </>
                  )}
                </section>
              )}
              {current.can_cancel ? (
                cancelling === current.order_id ? (
                  <div className="notice">
                    <p>Cancel this simulated order?</p>
                    <div className="actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={() => void cancel(current)}
                      >
                        Confirm cancellation
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setCancelling("")}
                      >
                        Keep order
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setCancelling(current.order_id)}
                  >
                    Cancel order
                  </button>
                )
              ) : (
                current.status !== "CANCELLED" && (
                  <p className="fine">
                    Cancellation is available before an order goes out for
                    delivery.
                  </p>
                )
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}

export function ConnectPage() {
  const [copied, setCopied] = useState("");
  const origin = location.origin;
  const command = `curl -sS ${origin}/api/eval/token \\\n  -H 'Content-Type: application/json' \\\n  -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":500}'`;
  function copy(value: string) {
    void navigator.clipboard
      .writeText(value)
      .then(() => setCopied("Copied to clipboard."))
      .catch(() => setCopied("Select the command or URL to copy it."));
  }
  return (
    <section className="content-page connect-page">
      <h1>Connect an MCP client</h1>
      <p>Use Twiggy from an assistant or MCP Inspector over Streamable HTTP.</p>
      <article className="panel">
        <h2>MCP endpoint</h2>
        <pre>
          <code>{origin}/mcp</code>
        </pre>
        <button
          type="button"
          className="secondary"
          onClick={() => copy(origin + "/mcp")}
        >
          Copy endpoint
        </button>
      </article>
      <article className="panel">
        <h2>Create a test session</h2>
        <p>
          Run this command to create a fresh, isolated evaluator account with
          the supplied profile.
        </p>
        <pre>
          <code>{command}</code>
        </pre>
        <button
          type="button"
          className="secondary"
          onClick={() => copy(command)}
        >
          Copy command
        </button>
      </article>
      <article className="panel">
        <h2>Configure your client</h2>
        <ol>
          <li>Choose Streamable HTTP and paste the MCP endpoint.</li>
          <li>
            Set the Authorization header to <code>Bearer &lt;token&gt;</code>{" "}
            with the value returned by the command.
          </li>
          <li>
            Connect, list tools, and try <code>search_restaurants</code>.
            Placement requires an order preview and explicit approval.
          </li>
        </ol>
        <p className="fine">
          Keep each token private. Evaluator sessions expire after two hours.
        </p>
      </article>
      <p role="status">{copied}</p>
    </section>
  );
}

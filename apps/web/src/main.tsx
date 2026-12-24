import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Auth, Mark, ProfilePage } from "./account.tsx";
import {
  ApiError,
  api,
  errorText,
  type Cart,
  type Dish,
  type Profile,
} from "./api.ts";
import { CartPanel } from "./cart.tsx";
import { Catalogue } from "./catalogue.tsx";
import { ChatPage, useChat } from "./chat.tsx";
import { ConnectPage, OrdersPage, useOrders } from "./orders.tsx";
import "./style.css";

const navigation = [
  ["chat", "✦", "Genie"],
  ["explore", "⌕", "Explore"],
  ["orders", "◷", "Orders"],
  ["profile", "○", "Profile"],
  ["connect", "↗", "Connect MCP"],
] as const;
type Page = (typeof navigation)[number][0];

function currentPage(): Page {
  const name = location.hash.slice(1).split("/")[0];
  return navigation.find(([path]) => path === name)?.[0] ?? "chat";
}

function Workspace({
  profile,
  onSave,
  onLogout,
}: {
  profile: Profile;
  onSave: (profile: Profile) => void;
  onLogout: () => Promise<void>;
}) {
  const [page, setPage] = useState(currentPage);
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartError, setCartError] = useState("");
  const [actionError, setActionError] = useState("");
  const [cartBusy, setCartBusy] = useState(false);
  const [trackingOrderId, setTrackingOrderId] = useState<string>();
  const [signingOut, setSigningOut] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const locking = useRef(false);
  const cartRequest = useRef<AbortController | null>(null);
  const feed = useOrders();
  const acceptCart = useCallback((next: Cart) => {
    setCart((current) =>
      !current ||
      next.cart_id !== current.cart_id ||
      next.cart_version >= current.cart_version
        ? next
        : current,
    );
  }, []);
  const refreshCart = useCallback(() => {
    cartRequest.current?.abort();
    const abort = new AbortController();
    cartRequest.current = abort;
    void api<Cart>("/cart", "GET", undefined, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) {
          acceptCart(data);
          setCartError("");
        }
      })
      .catch((error) => {
        if (!abort.signal.aborted) setCartError(errorText(error));
      });
  }, [acceptCart]);
  const chat = useChat({ refreshCart, acceptCart, acceptOrder: feed.accept });

  useEffect(() => {
    const route = () => {
      setPage(currentPage());
      setShowHistory(false);
    };
    window.addEventListener("hashchange", route);
    window.addEventListener("focus", refreshCart);
    refreshCart();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshCart();
    }, 4000);
    return () => {
      window.removeEventListener("hashchange", route);
      window.removeEventListener("focus", refreshCart);
      clearInterval(interval);
      cartRequest.current?.abort();
    };
  }, [refreshCart]);

  function goChat() {
    location.hash = chat.id ? "chat/" + chat.id : "chat";
    setPage("chat");
  }

  async function cartAction(action: () => Promise<void>) {
    if (locking.current || chat.busy) return false;
    locking.current = true;
    setCartBusy(true);
    setActionError("");
    try {
      await action();
      return true;
    } catch (error) {
      setActionError(errorText(error));
      return false;
    } finally {
      locking.current = false;
      setCartBusy(false);
      refreshCart();
    }
  }

  const mutate = (path: string, method: string, body?: unknown) =>
    cartAction(async () => acceptCart(await api<Cart>(path, method, body)));
  const add = (dish: Dish) =>
    mutate("/cart/items", "POST", { dish_id: dish.dish_id, quantity: 1 });
  const switchRestaurant = (dish: Dish, version: number) =>
    mutate("/cart/switch", "POST", {
      dish_id: dish.dish_id,
      cart_version: version,
      confirm_clear: true,
    });

  async function logout() {
    if (signingOut) return;
    setSigningOut(true);
    setActionError("");
    try {
      await onLogout();
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setSigningOut(false);
    }
  }

  const shownOrder =
    feed.snapshot?.orders.find(
      (order) => !["DELIVERED", "CANCELLED"].includes(order.status),
    ) ?? feed.snapshot?.orders[0];
  return (
    <div className="workspace">
      <a
        href="#workspace-content"
        className="skip"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("workspace-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="topbar">
        <a
          href={chat.id ? "#chat/" + chat.id : "#chat"}
          className="brand-link"
          aria-label="Twiggy Genie home"
        >
          <Mark />
        </a>
        <div className="topbar-right">
          <span className="location">
            <span aria-hidden="true">◎</span> {profile.city}
          </span>
          <button
            type="button"
            className="secondary mobile-history"
            aria-expanded={showHistory}
            aria-controls="workspace-nav"
            onClick={() => setShowHistory(!showHistory)}
          >
            {showHistory ? "Close menu" : "Menu"}
          </button>
        </div>
      </header>
      <aside
        className={"sidebar" + (showHistory ? " nav-open" : "")}
        id="workspace-nav"
        aria-label="Workspace navigation"
      >
        <button
          type="button"
          className="primary new-chat"
          disabled={chat.busy}
          onClick={() => {
            chat.choose(null);
            chat.setDraft("");
            setPage("chat");
            setShowHistory(false);
          }}
        >
          ＋ New chat
        </button>
        <nav aria-label="Main">
          {navigation.map(([path, icon, label]) => (
            <a
              key={path}
              href={
                "#" + (path === "chat" && chat.id ? "chat/" + chat.id : path)
              }
              aria-current={page === path ? "page" : undefined}
              onClick={() => setShowHistory(false)}
            >
              <span aria-hidden="true">{icon}</span>
              {label}
            </a>
          ))}
        </nav>
        <section className="history" aria-labelledby="history-title">
          <h2 id="history-title">Recent chats</h2>
          {chat.historyError && (
            <button type="button" className="quiet" onClick={chat.refreshLinks}>
              Retry history
            </button>
          )}
          {!chat.links.length && !chat.historyError && (
            <p className="fine">No conversations yet</p>
          )}
          {chat.links.map((link) => (
            <button
              type="button"
              key={link.id}
              title={link.title}
              disabled={chat.busy}
              aria-current={
                page === "chat" && chat.id === link.id ? "true" : undefined
              }
              onClick={() => {
                chat.choose(link.id);
                location.hash = "chat/" + link.id;
                setPage("chat");
                setShowHistory(false);
              }}
            >
              {link.title}
            </button>
          ))}
        </section>
        <div className="account-footer">
          <span className="avatar" aria-hidden="true">
            {profile.display_name?.slice(0, 1).toUpperCase() || "T"}
          </span>
          <a href="#profile">{profile.display_name ?? "Your account"}</a>
          <button
            type="button"
            className="quiet"
            disabled={signingOut}
            onClick={() => void logout()}
          >
            {signingOut ? "Signing out…" : "Log out"}
          </button>
        </div>
      </aside>
      <main className="workspace-main" id="workspace-content" tabIndex={-1}>
        {actionError && (
          <div className="action-feedback error" role="alert">
            {actionError}
            <button
              type="button"
              className="quiet"
              onClick={() => setActionError("")}
            >
              Dismiss
            </button>
          </div>
        )}
        {page === "chat" && (
          <ChatPage
            chat={chat}
            profile={profile}
            cart={cart}
            order={shownOrder}
            openOrders={(orderId) => {
              setTrackingOrderId(orderId);
              location.hash = "orders";
            }}
          />
        )}
        {page === "explore" && (
          <Catalogue
            profile={profile}
            cart={cart}
            busy={cartBusy || chat.busy}
            onAdd={add}
            onSwitch={switchRestaurant}
          />
        )}
        {page === "orders" && (
          <OrdersPage
            feed={feed}
            cart={cart}
            initialOrderId={trackingOrderId}
            busy={cartBusy || chat.busy}
            repeat={(orderId, version) =>
              mutate("/orders/" + orderId + "/repeat", "POST", {
                cart_version: version,
              })
            }
          />
        )}
        {page === "profile" && (
          <ProfilePage
            profile={profile}
            onSave={(updated) => {
              onSave(updated);
              refreshCart();
            }}
          />
        )}
        {page === "connect" && <ConnectPage />}
      </main>
      <CartPanel
        cart={cart}
        profile={profile}
        refresh={refreshCart}
        busy={cartBusy || chat.busy || chat.loading}
        error={cartError}
        mutate={mutate}
        checkout={() => {
          goChat();
          void chat.send("Preview my cart");
        }}
      />
    </div>
  );
}

function App() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const hasSession = useRef(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);

  function account(next: Profile | null) {
    hasSession.current = !!next;
    setProfile(next);
  }

  useEffect(() => {
    const abort = new AbortController();
    const expire = () => {
      if (hasSession.current) {
        account(null);
        setMessage("Your session expired. Log in to continue.");
      }
    };
    window.addEventListener("twiggy:session-expired", expire);
    void api<{ profile: Profile }>("/profile", "GET", undefined, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) account(result.profile);
      })
      .catch((error) => {
        if (
          !abort.signal.aborted &&
          !(error instanceof ApiError && error.status === 401)
        )
          setLoadError(errorText(error));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => {
      abort.abort();
      window.removeEventListener("twiggy:session-expired", expire);
    };
  }, [retry]);

  if (loading || loadError)
    return (
      <main className="startup">
        <Mark />
        {loading ? (
          <p role="status">Opening Twiggy Genie…</p>
        ) : (
          <>
            <p role="alert">{loadError}</p>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setLoadError("");
                setLoading(true);
                setRetry(retry + 1);
              }}
            >
              Retry connection
            </button>
          </>
        )}
      </main>
    );
  if (!profile)
    return (
      <Auth
        message={message}
        onAccount={(next) => {
          history.replaceState(null, "", "#chat");
          setMessage("");
          account(next);
        }}
      />
    );
  return (
    <Workspace
      profile={profile}
      onSave={account}
      onLogout={async () => {
        await api("/auth/logout", "POST");
        history.replaceState(null, "", "#chat");
        setMessage("You’re logged out.");
        account(null);
      }}
    />
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing React root");
createRoot(root).render(<App />);

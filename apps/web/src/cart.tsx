import { useState } from "react";
import {
  allergenLabel,
  dietLabels,
  money,
  type Cart,
  type Profile,
} from "./api.ts";

export type CartAction = (
  path: string,
  method: string,
  body?: unknown,
) => Promise<boolean>;

export function CartPanel({
  cart,
  profile,
  refresh,
  busy,
  error,
  mutate,
  checkout,
}: {
  cart: Cart | null;
  profile: Profile;
  refresh: () => void;
  busy: boolean;
  error: string;
  mutate: CartAction;
  checkout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const items = cart?.items ?? [];
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const cap = Math.min(
    profile.budget,
    cart?.constraints.max_total ?? profile.budget,
  );
  const exclusions = [
    ...new Set([
      ...profile.allergens,
      ...(cart?.constraints.exclude_allergens ?? []),
    ]),
  ];
  return (
    <aside
      className={"cart-rail" + (open ? " cart-open" : "")}
      aria-label="Live cart"
    >
      <button
        type="button"
        className="cart-mobile-toggle"
        aria-expanded={open}
        aria-controls="cart-content"
        onClick={() => setOpen(!open)}
      >
        <span>
          Cart · {count} {count === 1 ? "item" : "items"}
        </span>
        <span>
          {cart ? money(cart.total) : "—"} {open ? "▾" : "▴"}
        </span>
      </button>
      <section id="cart-content" className="cart-content">
        <header className="cart-heading">
          <div>
            <h2>Your cart</h2>
            <span>
              {count} {count === 1 ? "item" : "items"}
            </span>
          </div>
          <button type="button" className="quiet" onClick={refresh}>
            Refresh
          </button>
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!cart && !error && (
          <p role="status" className="fine">
            Loading cart…
          </p>
        )}
        {cart && !items.length && (
          <div className="cart-empty">
            <span className="cart-illustration" aria-hidden="true">
              ⌑
            </span>
            <strong>Your cart is empty</strong>
            <p>Ask Genie to find something or pick a dish from a menu.</p>
            <a
              className="secondary button-link"
              href="#explore"
              onClick={() => setOpen(false)}
            >
              Browse menus
            </a>
          </div>
        )}
        {cart && !!items.length && (
          <>
            {cart.restaurant && (
              <p className="cart-restaurant">
                {cart.restaurant.name}{" "}
                <span className={cart.restaurant.is_open ? "open" : "closed"}>
                  {cart.restaurant.is_open ? "Open" : "Closed"}
                </span>
              </p>
            )}
            <ul className="cart-items">
              {items.map((item) => (
                <li key={item.dish_id}>
                  <div className="cart-line">
                    <strong>{item.name}</strong>
                    <span>{money(item.line_total)}</span>
                  </div>
                  <div className="cart-line">
                    <div className="stepper" aria-label={item.name}>
                      <button
                        type="button"
                        disabled={busy || item.quantity <= 1}
                        aria-label={"Decrease " + item.name}
                        onClick={() =>
                          void mutate("/cart/items/" + item.dish_id, "PATCH", {
                            quantity: item.quantity - 1,
                            cart_version: cart.cart_version,
                          })
                        }
                      >
                        −
                      </button>
                      <span aria-label="Quantity">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={busy || item.quantity >= 99}
                        aria-label={"Increase " + item.name}
                        onClick={() =>
                          void mutate("/cart/items/" + item.dish_id, "PATCH", {
                            quantity: item.quantity + 1,
                            cart_version: cart.cart_version,
                          })
                        }
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="quiet"
                      disabled={busy}
                      aria-label={"Remove " + item.name}
                      onClick={() =>
                        void mutate(
                          "/cart/items/" +
                            item.dish_id +
                            "?cart_version=" +
                            cart.cart_version,
                          "DELETE",
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {!!cart.validation_issues.length && (
              <div className="error" role="alert">
                Recheck these items before checkout.
                <ul>
                  {cart.validation_issues.map(({ code, dish_id }) => (
                    <li key={code + dish_id}>
                      {code.toLowerCase().replaceAll("_", " ")}
                      {dish_id &&
                        " · " +
                          (items.find((item) => item.dish_id === dish_id)
                            ?.name ?? dish_id)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="cart-line fine">
              <span>Estimated delivery</span>
              <span>{cart.eta_minutes ?? "—"} min</span>
            </div>
            <div className="cart-line cart-total">
              <strong>Total</strong>
              <strong>{money(cart.total)}</strong>
            </div>
            <button
              type="button"
              className="primary full"
              disabled={busy || !!cart.validation_issues.length}
              onClick={() => {
                setOpen(false);
                checkout();
              }}
            >
              Preview checkout
            </button>
            {clearing ? (
              <div className="notice">
                <p>Remove all items from this cart?</p>
                <div className="actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        await mutate("/cart", "DELETE", {
                          confirm_clear: true,
                          cart_version: cart.cart_version,
                        })
                      )
                        setClearing(false);
                    }}
                  >
                    Clear cart
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setClearing(false)}
                  >
                    Keep items
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={() => setClearing(true)}
              >
                Clear cart
              </button>
            )}
          </>
        )}
        <div className="cart-limit">
          <h3>Order preferences</h3>
          <div className="cart-line">
            <span>Budget</span>
            <strong>
              {money(cap)}
              {cart?.constraints.max_total_exclusive &&
              cart.constraints.max_total === cap
                ? " (exclusive)"
                : ""}
            </strong>
          </div>
          <div className="cart-line">
            <span>Left to spend</span>
            <strong>{cart ? money(cart.remaining_budget) : "—"}</strong>
          </div>
          <div className="chips">
            <span className="tag">
              {dietLabels[cart?.constraints.diet ?? profile.diet]}
            </span>
            {exclusions.map((value) => (
              <span className="tag" key={value}>
                No {allergenLabel(value)}
              </span>
            ))}
            {cart?.constraints.max_eta_minutes !== undefined && (
              <span className="tag">
                ≤ {cart.constraints.max_eta_minutes} min
              </span>
            )}
            {cart?.constraints.max_price !== undefined && (
              <span className="tag">
                {money(cart.constraints.max_price)} per item
              </span>
            )}
            {(cart?.constraints.spice_min !== undefined ||
              cart?.constraints.spice_max !== undefined) && (
              <span className="tag">
                Spice {cart.constraints.spice_min ?? 0}–
                {cart.constraints.spice_max ?? 5} / 5
              </span>
            )}
          </div>
        </div>
        <p className="fine">Simulation only. No payment or delivery.</p>
      </section>
    </aside>
  );
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  allergenLabel,
  errorText,
  money,
  type Cart,
  type Dish,
  type Menu,
  type Profile,
  type Search,
} from "./api.ts";

type Filters = {
  include_closed?: boolean;
  query?: string;
  cuisine?: string;
  diet?: string;
  min_rating?: number;
  max_total?: number;
  max_eta_minutes?: number;
};
type Addition = { dish: Dish; restaurant: Menu["restaurant"] };

function Eligibility({ dish }: { dish: Dish }) {
  return (
    <div className="chips">
      <span className={"tag " + (dish.veg_type === "veg" ? "tag-veg" : "")}>
        {dish.jain_friendly
          ? "Jain"
          : dish.veg_type === "veg"
            ? "Vegetarian"
            : dish.veg_type === "egg"
              ? "Contains egg"
              : "Non-vegetarian"}
      </span>
      <span className="tag">Spice {dish.spice_level}/5</span>
    </div>
  );
}

export function Catalogue({
  profile,
  cart,
  busy,
  onAdd,
  onSwitch,
}: {
  profile: Profile;
  cart: Cart | null;
  busy: boolean;
  onAdd: (dish: Dish) => Promise<boolean>;
  onSwitch: (dish: Dish, version: number) => Promise<boolean>;
}) {
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState<Search | null>(null);
  const [restaurant, setRestaurant] = useState<string | null>(null);
  const [selectedDish, setSelectedDish] = useState<string | null>(null);
  const menuHeading = useRef<HTMLHeadingElement>(null);
  const selectedDishCard = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [switching, setSwitching] = useState<
    (Addition & { version: number }) | null
  >(null);

  useEffect(() => {
    const abort = new AbortController();
    if (restaurant) {
      // Use complete menu records so users can see why catalogued items cannot be added.
      void api<Menu>(
        "/restaurants/" + restaurant + "/menu",
        "POST",
        { include_ineligible: true, limit: 25 },
        abort.signal,
      )
        .then((result) => {
          if (abort.signal.aborted) return;
          setMenu(result);
          setLoading(false);
        })
        .catch((e) => {
          if (!abort.signal.aborted) {
            setError(errorText(e));
            setLoading(false);
          }
        });
    } else {
      void api<Search>(
        "/restaurants/search",
        "POST",
        { ...filters, page, limit: 8 },
        abort.signal,
      )
        .then((result) => {
          if (abort.signal.aborted) return;
          setSearch(result);
          setLoading(false);
        })
        .catch((e) => {
          if (!abort.signal.aborted) {
            setError(errorText(e));
            setLoading(false);
          }
        });
    }
    return () => abort.abort();
  }, [filters, page, restaurant, retry, profile]);

  useEffect(() => {
    if (!loading && menu && !error) {
      (selectedDishCard.current ?? menuHeading.current)?.focus();
    }
  }, [loading, menu, error]);

  function load(next: () => void) {
    setError("");
    setLoading(true);
    next();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const str = (field: string) =>
      String(form.get(field) ?? "").trim() || undefined;
    const number = (field: string) =>
      str(field) === undefined ? undefined : Number(str(field));
    load(() => {
      setPage(1);
      setFilters({
        include_closed: form.has("include_closed"),
        query: str("query"),
        cuisine: str("cuisine"),
        diet: str("diet"),
        min_rating: number("min_rating"),
        max_total: number("max_total"),
        max_eta_minutes: number("max_eta_minutes"),
      });
    });
  }
  function add(addition: Addition) {
    if (
      cart?.restaurant &&
      cart.restaurant.restaurant_id !== addition.restaurant.restaurant_id
    ) {
      setSwitching({ ...addition, version: cart.cart_version });
    } else void onAdd(addition.dish);
  }
  function openMenu(restaurantId: string, dishId: string | null = null) {
    load(() => {
      setSelectedDish(dishId);
      setRestaurant(restaurantId);
    });
  }

  return (
    <section className="content-page catalogue">
      <h1 ref={menuHeading} tabIndex={-1}>
        {restaurant && menu ? menu.restaurant.name : "Explore menus"}
      </h1>
      {restaurant ? (
        <button
          type="button"
          className="secondary"
          onClick={() =>
            load(() => {
              setRestaurant(null);
              setSelectedDish(null);
              setMenu(null);
              setSwitching(null);
            })
          }
        >
          ← Back to results
        </button>
      ) : (
        <>
          <p>
            Find restaurants and dishes in {profile.city} that fit your
            preferences.
          </p>
          <form className="filters panel" onSubmit={submit}>
            <label className="search-field">
              Dish or restaurant
              <input
                name="query"
                defaultValue={filters.query}
                placeholder="Try dosa or Chaat Hub"
                maxLength={120}
              />
            </label>
            <label>
              Cuisine
              <input
                name="cuisine"
                defaultValue={filters.cuisine}
                placeholder="Any cuisine"
                maxLength={50}
              />
            </label>
            <label>
              Diet
              <select name="diet" defaultValue={filters.diet ?? ""}>
                <option value="">My profile</option>
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-vegetarian</option>
              </select>
            </label>
            <label>
              Max total (₹)
              <input
                name="max_total"
                type="number"
                min={0}
                max={100000}
                step=".01"
                defaultValue={filters.max_total}
              />
            </label>
            <label>
              Max ETA (min)
              <input
                name="max_eta_minutes"
                type="number"
                min={0}
                max={1440}
                defaultValue={filters.max_eta_minutes}
              />
            </label>
            <label>
              Min rating
              <select name="min_rating" defaultValue={filters.min_rating ?? ""}>
                <option value="">Any</option>
                <option>3.5</option>
                <option>4</option>
                <option>4.5</option>
              </select>
            </label>
            <label className="choice closed-filter">
              <input
                name="include_closed"
                type="checkbox"
                defaultChecked={filters.include_closed}
              />{" "}
              Include closed
            </label>
            <button className="primary">Search</button>
          </form>
        </>
      )}
      {loading && (
        <p role="status" className="fine">
          Checking the catalogue…
        </p>
      )}
      {error && (
        <div className="error" role="alert">
          {error}{" "}
          <button
            type="button"
            className="link"
            onClick={() => load(() => setRetry(retry + 1))}
          >
            Try again
          </button>
        </div>
      )}
      {switching && (
        <section
          className="notice switch-card"
          aria-label="Confirm restaurant switch"
        >
          <h2>Switch to {switching.restaurant.name}?</h2>
          <p>Replace the current cart with {switching.dish.name}.</p>
          {cart?.cart_version !== switching.version && (
            <p role="status">
              The cart changed. Review the latest cart and select the dish
              again.
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={busy || cart?.cart_version !== switching.version}
              onClick={async () => {
                if (await onSwitch(switching.dish, switching.version))
                  setSwitching(null);
              }}
            >
              Clear cart and add dish
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setSwitching(null)}
            >
              Keep cart
            </button>
          </div>
        </section>
      )}
      {!loading &&
        !error &&
        (restaurant && menu ? (
          <>
            <p>
              {menu.restaurant.cuisine} · ★ {menu.restaurant.rating} ·{" "}
              <span className={menu.restaurant.is_open ? "open" : "closed"}>
                {menu.restaurant.is_open ? "Open" : "Closed"}
              </span>{" "}
              · {menu.restaurant.open_hours}
            </p>
            {!menu.dishes.length && <p>No dishes are listed for this menu.</p>}
            <div className="record-grid">
              {menu.dishes.map((dish) => (
                <article
                  className={
                    "panel dish" +
                    (dish.dish_id === selectedDish ? " dish-match" : "")
                  }
                  key={dish.dish_id}
                  ref={
                    dish.dish_id === selectedDish ? selectedDishCard : undefined
                  }
                  tabIndex={dish.dish_id === selectedDish ? -1 : undefined}
                  aria-label={dish.name}
                >
                  <div className="cart-line">
                    <h2>{dish.name}</h2>
                    <strong>{money(dish.price)}</strong>
                  </div>
                  <Eligibility dish={dish} />
                  <p>
                    ★ {dish.rating} · {dish.prep_minutes} min prep ·{" "}
                    {dish.eta_minutes} min delivery
                  </p>
                  <p className="fine">
                    Listed allergens{" "}
                    {dish.listed_allergens === null
                      ? "unknown"
                      : dish.listed_allergens.length
                        ? dish.listed_allergens.map(allergenLabel).join(", ")
                        : "none listed"}
                  </p>
                  {!dish.eligible && !!dish.reasons.length && (
                    <p className="fine closed">
                      {dish.reasons
                        .map((reason) =>
                          reason.toLowerCase().replaceAll("_", " "),
                        )
                        .join(" · ")}
                    </p>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    disabled={
                      busy || !dish.eligible || !menu.restaurant.is_open
                    }
                    aria-label={"Add " + dish.name}
                    onClick={() => add({ dish, restaurant: menu.restaurant })}
                  >
                    Add to cart
                  </button>
                </article>
              ))}
            </div>
          </>
        ) : (
          search && (
            <>
              {!search.restaurants.length && (
                <div className="panel empty-list">
                  <h2>No matching restaurants</h2>
                  <p>Try a different dish or adjust your search filters.</p>
                </div>
              )}
              <div className="record-grid">
                {search.restaurants.map((entry) => (
                  <article className="panel dish" key={entry.restaurant_id}>
                    <div className="cart-line">
                      <h2>{entry.name}</h2>
                      <span className={entry.is_open ? "open" : "closed"}>
                        {entry.is_open ? "Open" : "Closed"}
                      </span>
                    </div>
                    <p>
                      {entry.cuisine} · ★ {entry.rating}
                    </p>
                    {entry.matching_dishes.slice(0, 2).map((dish) => (
                      <div className="sample-dish" key={dish.dish_id}>
                        <button
                          type="button"
                          className="link"
                          aria-label={`View ${dish.name} at ${entry.name}`}
                          onClick={() =>
                            openMenu(entry.restaurant_id, dish.dish_id)
                          }
                        >
                          {dish.name}
                        </button>
                        <span>
                          {money(dish.price)} · {dish.eta_minutes} min
                        </span>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="secondary"
                      aria-label={"View menu for " + entry.name}
                      onClick={() => openMenu(entry.restaurant_id)}
                    >
                      View menu
                    </button>
                  </article>
                ))}
              </div>
              {(page > 1 || search.pagination.has_more) && (
                <div className="actions pagination">
                  <button
                    type="button"
                    className="secondary"
                    disabled={page <= 1}
                    onClick={() => load(() => setPage(page - 1))}
                  >
                    Previous
                  </button>
                  <span>Page {page}</span>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!search.pagination.has_more}
                    onClick={() => load(() => setPage(page + 1))}
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )
        ))}
    </section>
  );
}

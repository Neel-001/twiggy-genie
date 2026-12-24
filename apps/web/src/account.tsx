import { useRef, useState, type FormEvent } from "react";
import {
  api,
  dietLabels,
  allergenLabel,
  errorText,
  type Profile,
} from "./api.ts";

const cities = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
const allergens = [
  "peanut",
  "dairy",
  "gluten",
  "soy",
  "tree_nut",
  "egg",
  "shellfish",
] as const;

export function Mark() {
  return (
    <span className="brand">
      <span className="brand-icon" aria-hidden="true">
        ✦
      </span>
      <span>
        Twiggy<span className="brand-light"> Genie</span>
      </span>
    </span>
  );
}

function ProfileFields({
  profile,
  signup,
}: {
  profile?: Profile;
  signup?: boolean;
}) {
  const [selected, setSelected] = useState<readonly string[]>(
    profile?.allergens ?? [],
  );
  return (
    <>
      <label>
        Name <span className="optional">(optional)</span>
        <input
          name="display_name"
          autoComplete="nickname"
          maxLength={100}
          defaultValue={profile?.display_name ?? ""}
        />
      </label>
      <label>
        Delivery address
        <input
          name="address"
          autoComplete="street-address"
          maxLength={300}
          required
          defaultValue={profile?.address ?? ""}
          placeholder="Enter an address for the simulation"
        />
      </label>
      <div className="form-row">
        <label>
          City
          <select name="city" defaultValue={profile?.city ?? "Bengaluru"}>
            {cities.map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select name="diet" defaultValue={profile?.diet ?? "veg"}>
            {Object.entries(dietLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Default order budget (₹)
        <input
          type="number"
          name="budget"
          min={0}
          max={100000}
          step=".01"
          inputMode="decimal"
          defaultValue={profile?.budget ?? 500}
          required
        />
      </label>
      <fieldset>
        <legend>Exclude listed allergens</legend>
        <div className="chips">
          {allergens.map((value) => (
            <label className="choice" key={value}>
              <input
                name="allergens"
                type="checkbox"
                value={value}
                checked={selected.includes(value)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, value]
                      : selected.filter((label) => label !== value),
                  )
                }
              />
              {allergenLabel(value)}
            </label>
          ))}
        </div>
      </fieldset>
      {!signup && (
        <details className="coordinates">
          <summary>Delivery coordinates (optional)</summary>
          <div className="form-row">
            <label>
              Latitude
              <input
                name="latitude"
                type="number"
                min={-90}
                max={90}
                step="any"
                defaultValue={profile?.latitude ?? ""}
              />
            </label>
            <label>
              Longitude
              <input
                name="longitude"
                type="number"
                min={-180}
                max={180}
                step="any"
                defaultValue={profile?.longitude ?? ""}
              />
            </label>
          </div>
          <p className="fine">
            Leave both blank to estimate travel from your city centre.
          </p>
        </details>
      )}
    </>
  );
}

function readProfile(form: FormData) {
  const latitude = form.get("latitude");
  const longitude = form.get("longitude");
  if (Boolean(latitude) !== Boolean(longitude))
    throw new Error("Enter both latitude and longitude, or leave both empty.");
  return {
    display_name: String(form.get("display_name")).trim() || null,
    address: String(form.get("address")).trim(),
    city: form.get("city"),
    diet: form.get("diet"),
    allergens: form.getAll("allergens"),
    budget: Number(form.get("budget")),
    ...(form.has("latitude") && {
      latitude: latitude ? Number(latitude) : null,
      longitude: longitude ? Number(longitude) : null,
    }),
  };
}

export function Auth({
  onAccount,
  message,
}: {
  onAccount: (profile: Profile) => void;
  message: string;
}) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  async function authenticate(path: string, form?: FormData) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const { profile } = await api<{ profile: Profile }>(
        path,
        "POST",
        form && {
          email: form.get("email"),
          password: form.get("password"),
          ...(signup && { profile: readProfile(form) }),
        },
      );
      onAccount(profile);
    } catch (error) {
      setError(errorText(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void authenticate(
      signup ? "/auth/signup" : "/auth/login",
      new FormData(event.currentTarget),
    );
  }

  return (
    <main className="auth-layout">
      <div className="auth-visual">
        <Mark />
        <div className="auth-headline">
          <p>AI food ordering</p>
          <h1>
            Good food.
            <br />
            Just ask.
          </h1>
          <p>
            Find meals that fit your tastes, budget and dietary preferences.
          </p>
        </div>
        <small>Illustrative food photography · Orders are simulated</small>
      </div>
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-form">
          <h2 id="auth-title">
            {signup ? "Create your account" : "Welcome back"}
          </h2>
          <p>
            {signup
              ? "Set your preferences to get started."
              : "Log in to continue with Twiggy Genie."}
          </p>
          {message && (
            <p role="status" className="notice">
              {message}
            </p>
          )}
          <form onSubmit={submit} key={String(signup)}>
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                required
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete={signup ? "new-password" : "current-password"}
                minLength={signup ? 12 : undefined}
                maxLength={128}
                required
              />
              {signup && <small>At least 12 characters.</small>}
            </label>
            {signup && <ProfileFields signup />}
            <button className="primary" disabled={busy}>
              {busy ? "Please wait…" : signup ? "Create account" : "Log in"}
            </button>
          </form>
          <div className="account-switch">
            {signup ? "Already have an account?" : "New to Twiggy Genie?"}{" "}
            <button
              className="link"
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                setSignup(!signup);
              }}
            >
              {signup ? "Log in" : "Create an account"}
            </button>
          </div>
          <div className="demo-entry">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void authenticate("/auth/demo")}
            >
              Try demo
            </button>
            <small>
              Bengaluru · Vegetarian · Excludes peanuts · ₹800 budget · 2-hour
              session
            </small>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      </section>
    </main>
  );
}

export function ProfilePage({
  profile,
  onSave,
}: {
  profile: Profile;
  onSave: (profile: Profile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const submitted = readProfile(new FormData(event.currentTarget));
      // Let the server reset old coordinates when the address or city changes.
      const { latitude, longitude, ...fields } = submitted;
      const location =
        latitude !== profile.latitude || longitude !== profile.longitude
          ? { latitude, longitude }
          : {};
      const { profile: updated } = await api<{ profile: Profile }>(
        "/profile",
        "PATCH",
        { ...fields, ...location },
      );
      onSave(updated);
      setFeedback({ text: "Preferences saved. Your cart has been rechecked." });
    } catch (error) {
      setFeedback({ text: errorText(error), error: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="content-page profile-page">
      <h1>Your profile</h1>
      <p>
        Manage delivery details, dietary preferences and your default order
        budget.
      </p>
      <form className="panel profile-form" onSubmit={(e) => void submit(e)}>
        <ProfileFields key={JSON.stringify(profile)} profile={profile} />
        <p className="fine">
          Dietary and allergen labels come from the catalogue. They do not cover
          cross-contact. Delivery times are simulated estimates from preparation
          and distance.
        </p>
        {feedback && (
          <p
            role={feedback.error ? "alert" : "status"}
            className={feedback.error ? "error" : "notice"}
          >
            {feedback.text}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? "Saving…" : "Save preferences"}
        </button>
      </form>
    </section>
  );
}

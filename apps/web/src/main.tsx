import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  const [status, setStatus] = useState("Checking API connection…");
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/health", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Health check failed");
        const body: unknown = await response.json();
        if (!(
          body &&
          typeof body === "object" &&
          "status" in body &&
          body.status === "ok"
        )) {
          throw new Error("Unexpected health response");
        }
        setStatus("API connected");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("API unavailable");
      });
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>Twiggy Genie</h1>
      <p>Food ordering simulation</p>
      <p role="status">{status}</p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing React root");
createRoot(root).render(<App />);

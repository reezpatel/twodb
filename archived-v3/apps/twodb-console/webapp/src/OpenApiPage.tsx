import { lazy, Suspense, useEffect, useState } from "react";
import { MemoryRouter } from "react-router";
import { BookOpen, RefreshCw } from "lucide-react";
import { Button } from "@twodb/blocks";

const RedocStandalone = lazy(() => import("redoc").then((module) => ({ default: module.RedocStandalone })));

export function OpenApiPage() {
  const [spec, setSpec] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetch("/api/openapi.json", { credentials: "include" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Unable to generate OpenAPI specification");
        if (active) setSpec(body);
      })
      .catch((cause) => active && setError(cause instanceof Error ? cause.message : "Unable to generate OpenAPI specification"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [generation]);

  return (
    <main className="openapi-document" aria-label="Combined plugin API documentation">
      {loading ? (
        <div className="plugin-info-state" role="status">
          <RefreshCw size={17} className="spin" /> Generating OpenAPI documentation…
        </div>
      ) : error ? (
        <div className="plugin-info-state error" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => setGeneration((value) => value + 1)}>
            Try again
          </Button>
        </div>
      ) : spec && Object.keys(spec.paths ?? {}).length ? (
        <Suspense
          fallback={
            <div className="plugin-info-state">
              <RefreshCw size={17} className="spin" /> Loading documentation viewer…
            </div>
          }
        >
          <MemoryRouter initialEntries={["/"]}>
            <RedocStandalone
              spec={spec}
              basePath="/"
              options={{ hideDownloadButtons: false, hideLoading: false, requiredPropsFirst: true, disableTelemetry: true }}
            />
          </MemoryRouter>
        </Suspense>
      ) : (
        <div className="plugin-info-state">
          <BookOpen size={20} />
          <h2>No HTTP APIs installed</h2>
          <p>
            Install a plugin with declared <code>http.routes</code> to generate its documentation.
          </p>
        </div>
      )}
    </main>
  );
}

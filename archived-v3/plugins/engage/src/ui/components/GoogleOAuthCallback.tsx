import { useEffect, useRef, useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@twodb/blocks";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import type { EngageClient } from "../lib/engage-client";

/** Completes the Console-hosted Google redirect without asking the user to copy credentials. */
export function GoogleOAuthCallback({ host, client }: { host: ConsolePluginContext; client: EngageClient }) {
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const providerError = url.searchParams.get("error");
    // Authorization codes belong in the exchange request only, never in history, bookmarks, or subsequent navigation.
    window.history.replaceState({}, "", `${host.basePath ?? "/engage"}/oauth/callback`);
    if (providerError || !state || !code) {
      setError(providerError ? `Google sign-in was not completed: ${providerError}` : "The Google callback is missing its state or authorization code.");
      return;
    }
    client
      .completeGoogle(state, url.toString())
      .then(() => {
        setDone(true);
        host.navigate("/engage?google=connected");
      })
      .catch((cause) => setError((cause as Error).message));
  }, [client, host]);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>{done ? "Google account connected" : error ? "Google connection failed" : "Completing Google sign-in…"}</CardTitle>
        </CardHeader>
        <CardContent>
          {error ? (
            <div className="grid gap-4">
              <p role="alert" className="text-destructive">
                {error}
              </p>
              <Button onClick={() => host.navigate("/engage")}>Return to Engage Settings</Button>
            </div>
          ) : (
            <p className="text-ink-muted">{done ? "Returning to Engage." : "Engage is securely exchanging the authorization code. Keep this page open."}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

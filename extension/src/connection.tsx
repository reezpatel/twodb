import { useEffect, useState } from "react";
import type { InkeepExtensionConnectViewProps } from "@twodb/blocks";
import { allowConsoleAccess, prepareSignIn, type Identity, type PreparedSignIn } from "./auth/console.js";
import { send, type BackgroundStatus } from "./browser.js";
import { machineName } from "./machine.js";

export interface ConnectFormProps {
  initialBase?: string;
  initialPendingAuthorization?: boolean;
  onConnected: () => void;
  /** Test seam for PKCE preparation; OAuth itself always runs in the worker. */
  identity?: Pick<Identity, "getRedirectURL">;
  sendMessage?: typeof send;
  permissions?: Pick<typeof chrome.permissions, "contains" | "request">;
}

type Busy = "oauth" | "manual" | "permission" | null;
type OAuthPreparation = InkeepExtensionConnectViewProps["oauthPreparation"];

export type ConnectionController = Omit<InkeepExtensionConnectViewProps, "onSubmit" | "onFinishConnection"> & {
  submit: () => void;
  finishConnection: () => void;
};

/**
 * Owns only disposable connection-form state. OAuth and the one-time grant remain
 * worker-owned; all external dependencies are injectable for gesture-focused tests.
 */
export function useConnectionController({
  initialBase = "",
  initialPendingAuthorization = false,
  onConnected,
  identity = globalThis.chrome?.identity,
  sendMessage = send,
  permissions = globalThis.chrome?.permissions,
}: ConnectFormProps): ConnectionController {
  const [base, setBase] = useState(initialBase);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState(false);
  const [prepared, setPrepared] = useState<PreparedSignIn | null>(null);
  const [oauthPreparation, setOauthPreparation] = useState<OAuthPreparation>(initialBase.trim() ? "preparing" : "empty");
  const [pendingAuthorization, setPendingAuthorization] = useState(initialPendingAuthorization);
  const [apiKey, setApiKey] = useState("");
  const [machine] = useState(() => machineName());

  useEffect(() => {
    if (!initialPendingAuthorization) return;
    setPendingAuthorization(true);
    if (initialBase) setBase(initialBase);
  }, [initialPendingAuthorization, initialBase]);

  useEffect(() => {
    let active = true;
    setPrepared(null);
    if (!base.trim()) {
      setOauthPreparation("empty");
      return () => {
        active = false;
      };
    }
    if (manual || pendingAuthorization) {
      setOauthPreparation("empty");
      return () => {
        active = false;
      };
    }

    // Digest PKCE and read the redirect before the click, never inside its handler.
    setOauthPreparation("preparing");
    void prepareSignIn(base, machine, identity)
      .then((next) => {
        if (!active) return;
        setPrepared(next);
        setOauthPreparation("prepared");
      })
      .catch((cause) => {
        if (!active) return;
        setPrepared(null);
        setOauthPreparation("invalid");
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [base, machine, identity, manual, pendingAuthorization]);

  const connected = (result: BackgroundStatus) => {
    if (!result.ok) throw new Error(result.error ?? "Unable to connect");
    if (result.state?.lastError) throw new Error(result.state.lastError);
    setApiKey("");
    setPendingAuthorization(false);
    onConnected();
  };

  const submit = () => {
    setBusy(manual ? "manual" : "oauth");
    setError("");
    void (async () => {
      try {
        if (manual) {
          // Capture the controlled input before React clears it after a successful connection.
          const submittedApiKey = apiKey;
          const submittedBase = base;
          await allowConsoleAccess(submittedBase, permissions);
          connected(await sendMessage({ type: "connectManual", base: submittedBase, apiKey: submittedApiKey }));
          return;
        }
        if (!prepared) throw new Error("Preparing Console sign-in. Please try again.");

        // A cancelled attempt must not reuse a PKCE pair or its one-time grant.
        setPrepared(null);
        void prepareSignIn(base, machine, identity)
          .then((next) => {
            setPrepared(next);
            setOauthPreparation("prepared");
          })
          .catch((cause) => {
            setOauthPreparation("invalid");
            setError(cause instanceof Error ? cause.message : String(cause));
          });

        // Calling sendMessage before this task's first await preserves the trusted
        // click gesture in the worker. The worker owns OAuth after this point.
        const result = await sendMessage({ type: "signIn", prepared });
        if (result.needsPermission) {
          setPendingAuthorization(true);
          return;
        }
        connected(result);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(null);
      }
    })();
  };

  const finishConnection = () => {
    setBusy("permission");
    setError("");
    void (async () => {
      try {
        // Only after host access is granted may the worker consume its saved grant.
        await allowConsoleAccess(base, permissions);
        connected(await sendMessage({ type: "finishConsoleSignIn" }));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(null);
      }
    })();
  };

  const changeMode = (next: "oauth" | "manual") => {
    const nextManual = next === "manual";
    if (nextManual === manual) return;
    if (pendingAuthorization) void sendMessage({ type: "cancelPendingSignIn" });
    setPendingAuthorization(false);
    setManual(nextManual);
    setError("");
  };

  const cancel = () => {
    setPrepared(null);
    void sendMessage({ type: "cancelPendingSignIn" }).then(
      (result) => {
        if (!result.ok) {
          setError(result.error ?? "Unable to cancel sign-in");
          return;
        }
        setPendingAuthorization(false);
        setError("");
      },
      (cause) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
  };

  return {
    mode: manual ? "manual" : "oauth",
    base,
    apiKey,
    oauthPreparation,
    pendingAuthorization,
    busy,
    error: error || undefined,
    onModeChange: changeMode,
    onBaseChange: (next) => {
      setBase(next);
      setError("");
    },
    onApiKeyChange: (next) => {
      setApiKey(next);
      setError("");
    },
    submit,
    finishConnection,
    onCancel: cancel,
  };
}

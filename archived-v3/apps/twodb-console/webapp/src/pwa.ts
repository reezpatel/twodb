import { useCallback, useEffect, useRef, useState } from "react";

export type InstallOutcome = "accepted" | "dismissed" | "unavailable";

/** Remove authenticated plugin code on logout, retaining only the public shell. */
export async function clearPluginCaches(): Promise<void> {
  const cachesApi = globalThis.caches;
  if (!cachesApi) return;
  await Promise.all((await cachesApi.keys()).filter((name) => name.startsWith("twodb-console-plugin-assets-")).map((name) => cachesApi.delete(name)));
  const registration = await navigator.serviceWorker?.getRegistration("/");
  registration?.active?.postMessage({ type: "CLEAR_PLUGIN_CACHE" });
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: InstallOutcome }>;
}

/** Install prompt and service-worker lifecycle are isolated from console data. */
export function usePwa() {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => window.matchMedia("(display-mode: standalone)").matches);
  const [updateRegistration, setUpdateRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const hadController = useRef(Boolean(navigator.serviceWorker?.controller));

  useEffect(() => {
    const media = window.matchMedia("(display-mode: standalone)");
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    const onDisplayChange = () => setInstalled(media.matches);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    media.addEventListener("change", onDisplayChange);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      media.removeEventListener("change", onDisplayChange);
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    let stopVisibilityChecks: (() => void) | undefined;
    let refreshing = false;
    let updateTimer: ReturnType<typeof setInterval> | undefined;
    const onControllerChange = () => {
      if (refreshing || disposed) return;
      // The first worker may claim an uncontrolled page. That is an install,
      // not an update, and must not interrupt passkey registration/sign-in.
      if (!hadController.current) {
        hadController.current = true;
        return;
      }
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    const watchInstalling = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        // A controller means an older worker is still serving this shell. Do
        // not activate the replacement until the user explicitly reloads it.
        if (!disposed && worker.state === "installed" && navigator.serviceWorker.controller) {
          setUpdateRegistration(registration ?? null);
        }
      });
    };

    void navigator.serviceWorker
      .register("/assets/sw.js", { scope: "/" })
      .then((value) => {
        if (disposed) return;
        registration = value;
        value.addEventListener("updatefound", () => watchInstalling(value.installing));
        watchInstalling(value.installing);
        // Register resolves before the first install necessarily finishes, so
        // also catch an already-waiting replacement on a later page visit.
        if (value.waiting && navigator.serviceWorker.controller) setUpdateRegistration(value);
        const checkForUpdate = () => {
          if (document.visibilityState === "visible") void value.update().catch(() => undefined);
        };
        updateTimer = setInterval(checkForUpdate, 60 * 60 * 1000);
        document.addEventListener("visibilitychange", checkForUpdate);
        stopVisibilityChecks = () => document.removeEventListener("visibilitychange", checkForUpdate);
      })
      .catch(() => {
        // The console remains fully usable online if PWA registration is blocked.
      });

    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      if (updateTimer) clearInterval(updateTimer);
      stopVisibilityChecks?.();
    };
  }, []);

  const install = useCallback(async (): Promise<InstallOutcome> => {
    if (!installPrompt) return "unavailable";
    const prompt = installPrompt;
    setInstallPrompt(null);
    await prompt.prompt();
    return (await prompt.userChoice).outcome;
  }, [installPrompt]);

  const applyUpdate = useCallback(() => {
    if (!updateRegistration?.waiting) return;
    setApplyingUpdate(true);
    updateRegistration.waiting.postMessage({ type: "SKIP_WAITING" });
  }, [updateRegistration]);

  return {
    online,
    canInstall: Boolean(installPrompt) && !installed,
    installed,
    updateAvailable: Boolean(updateRegistration?.waiting),
    applyingUpdate,
    install,
    applyUpdate,
  };
}

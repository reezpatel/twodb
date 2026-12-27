import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Alert, Page, Text } from "@twodb/blocks";
import { ApiError } from "@twodb/session";
import { Component, Suspense, useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePluginStore } from "react-pluggable";
import { codeOf } from "../lib/index.ts";
import { ToastProvider } from "../toasts.tsx";
import { contentIn, type ContentProps } from "./plugin.ts";

const UPDATED = "Renderer.componentUpdated";
const code = (e: unknown) => codeOf(e) ?? (e instanceof ApiError ? e.code : undefined);

export interface PluginContentProps extends ContentProps {
  id: string;
  /** The session is over. */
  onEnded: () => void;
}
/** Shows what a plugin has registered as `main:content:<id>`. `Renderer` of react-pluggable cannot give it any props. */
export function PluginContent({ id, onEnded, ...props }: PluginContentProps) {
  const store = usePluginStore();
  const watch = useCallback(
    (tell: () => void) => {
      store.addEventListener(UPDATED, tell);
      return () => store.removeEventListener(UPDATED, tell);
    },
    [store],
  );
  const Content = useSyncExternalStore(watch, () => contentIn(store, id));
  if (!Content) return null;
  // The key: nothing that was read or typed goes to another workspace or plugin.
  return (
    <Alone key={`${id} ${props.workspace}`} onEnded={onEnded}>
      <Content {...props} />
    </Alone>
  );
}

/** With its own memory and messages, and if it breaks, the rest still works. */
function Alone({ onEnded, children }: { onEnded: () => void; children: ReactNode }) {
  const [client] = useState(() => {
    const onError = (e: unknown) => void (code(e) === "session.ended" && onEnded());
    return new QueryClient({
      queryCache: new QueryCache({ onError }),
      mutationCache: new MutationCache({ onError }),
      defaultOptions: { queries: { retry: (n, e) => n < 2 && code(e) === "offline", staleTime: 5_000 } },
    });
  });
  return (
    <Broken>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Suspense
            fallback={
              <Page>
                <Text variant="muted">Loading…</Text>
              </Page>
            }
          >
            {children}
          </Suspense>
        </ToastProvider>
      </QueryClientProvider>
    </Broken>
  );
}

/** Also when its files are gone, because the server was updated meanwhile. */
class Broken extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <Page width="narrow">
        <Alert tone="danger" icon action={{ label: "Load again", onClick: () => location.reload() }}>
          This page could not be shown.
        </Alert>
      </Page>
    );
  }
}

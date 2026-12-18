import { useEffect, useMemo, useState } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { Alert, EmptyState, SegmentedControl, Stack } from "@twodb/blocks";
import { ChatView } from "./ChatView";
import { SettingsView } from "./SettingsView";
import { createClient, listVisibleSpaces, type SpaceInfo } from "./client";

const SETTINGS = "settings";
/** `/` → first space, `/s/<spaceId>` → that space's Zia, `/settings` → primary Zia settings. */
const routeOf = (route?: string): string | null => {
  const path = (route ?? "").replace(/^\/+/, "");
  if (path.startsWith(SETTINGS)) return SETTINGS;
  return path.startsWith("s/") ? decodeURIComponent(path.slice(2)) : null;
};

export function App({ context }: { context: ConsolePluginContext }) {
  const scope = `${context.workspaceId}|${context.spaceIds.join(",")}`;
  const [spaces, setSpaces] = useState<SpaceInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSpaces(null);
    listVisibleSpaces(context).then(setSpaces, (e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const route = routeOf(context.routePath);
  const active = route === SETTINGS ? SETTINGS : (spaces?.find((s) => s.id === route)?.id ?? spaces?.[0]?.id);
  const client = useMemo(() => (active && active !== SETTINGS ? createClient(context, active) : null), [scope, active]); // eslint-disable-line react-hooks/exhaustive-deps
  const settingsClient = useMemo(() => createClient(context, ""), [scope]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Stack fill>
      <Stack direction="row" inset="bar" divider="bottom" wrap>
        <SegmentedControl<string>
          aria-label="Membrain"
          value={active ?? SETTINGS}
          onChange={(next) => context.navigate(next === SETTINGS ? "/settings" : `/s/${encodeURIComponent(next)}`)}
          options={[...(spaces ?? []).map((s) => ({ value: s.id, label: s.name })), { value: SETTINGS, label: "Settings" }]}
        />
      </Stack>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {active === SETTINGS ? (
        <SettingsView client={settingsClient} />
      ) : client ? (
        <ChatView key={client.spaceId} client={client} />
      ) : spaces && spaces.length === 0 ? (
        <EmptyState size="fill" title="No Spaces selected" description="Select a Space in the console to chat with its Zia." />
      ) : null}
    </Stack>
  );
}

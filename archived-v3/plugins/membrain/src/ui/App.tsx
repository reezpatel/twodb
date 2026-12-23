import { useMemo } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { SegmentedControl, Stack } from "@twodb/blocks";
import { ChatView } from "./ChatView";
import { SettingsView } from "./SettingsView";
import { WidgetsView } from "./WidgetsView";
import { createClient } from "./client";

type Tab = "chat" | "widgets" | "settings";
const tabOf = (route?: string): Tab => {
  const path = (route ?? "").replace(/^\/+/, "");
  return path.startsWith("widgets") ? "widgets" : path.startsWith("settings") ? "settings" : "chat";
};
const pathOf = (tab: Tab) => (tab === "chat" ? "/" : `/${tab}`);

/** MemBrain: one Zia per workspace — a single conversation, widgets and its settings. */
export function App({ context }: { context: ConsolePluginContext }) {
  const client = useMemo(() => createClient(context), [context]); // eslint-disable-line react-hooks/exhaustive-deps
  const tab = tabOf(context.routePath);
  return (
    <Stack fill>
      <Stack direction="row" inset="bar" divider="bottom">
        <SegmentedControl<Tab>
          aria-label="MemBrain"
          value={tab}
          onChange={(next) => context.navigate(pathOf(next))}
          options={[
            { value: "chat", label: "Chat" },
            { value: "widgets", label: "Widgets" },
            { value: "settings", label: "Settings" },
          ]}
        />
      </Stack>
      {tab === "chat" ? <ChatView client={client} /> : tab === "widgets" ? <WidgetsView /> : <SettingsView client={client} />}
    </Stack>
  );
}

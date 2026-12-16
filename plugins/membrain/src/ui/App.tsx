import { useMemo } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { SegmentedControl, Stack } from "@twodb/blocks";
import { ChatView } from "./ChatView";
import { SettingsView } from "./SettingsView";
import { createClient } from "./client";

type Tab = "chat" | "settings";
const tabOf = (route?: string): Tab => (route?.replace(/^\//, "").startsWith("settings") ? "settings" : "chat");

export function App({ context }: { context: ConsolePluginContext }) {
  const scope = `${context.workspaceId}|${context.spaceIds.join(",")}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const client = useMemo(() => createClient(context), [scope]);
  const tab = tabOf(context.routePath);
  return (
    <Stack fill>
      <Stack direction="row" inset="bar" divider="bottom">
        <SegmentedControl<Tab>
          aria-label="Membrain"
          value={tab}
          onChange={(next) => context.navigate(next === "chat" ? "/" : "/settings")}
          options={[
            { value: "chat", label: "Zia" },
            { value: "settings", label: "Settings" },
          ]}
        />
      </Stack>
      {tab === "chat" ? <ChatView client={client} /> : <SettingsView client={client} />}
    </Stack>
  );
}

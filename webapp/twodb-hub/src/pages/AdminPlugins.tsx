import { Badge, EmptyState, PageHeader, Row, Rows, Switch } from "@twodb/blocks";
import { Plug } from "lucide-react";
import { useState } from "react";
import { call } from "../api/client.ts";
import type { PluginInfo } from "../api/kernel.ts";
import { useAccount, useQuickAction, useRead } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";

export function AdminPlugins() {
  // The list is the same in every workspace, but only their members may read it.
  const workspace = useAccount().workspaces[0]?.id;
  const plugins = useRead("kernel.plugins", {}, workspace, !!workspace);
  const [off, setOff] = useState<PluginInfo>();
  const on = useQuickAction((plugin: string) => call("kernel.admin.set_plugin", { plugin, enabled: true }));
  return (
    <>
      <PageHeader title="Plugins" description="They are part of the server program. Switching one off is for everybody." />
      {workspace ? (
        <Loaded of={plugins}>
          {(all) =>
            all.length ? (
              <Rows>
                {all.map((p) => (
                  <Row
                    key={p.id}
                    media={<Plug />}
                    title={p.id}
                    badges={<Badge size="sm" font="mono">{p.version}</Badge>}
                    description={p.enabled ? "On" : "Off. Its data stays."}
                    actions={<Switch aria-label={p.id} checked={p.enabled} disabled={on.busy} onCheckedChange={(yes) => (yes ? on.run(p.id) : setOff(p))} />}
                  />
                ))}
              </Rows>
            ) : (
              <EmptyState icon={<Plug />} title="This server has no plugins yet" />
            )
          }
        </Loaded>
      ) : (
        <EmptyState icon={<Plug />} title="Create a workspace first" />
      )}
      {off ? (
        <AskDialog title={`Switch off ${off.id}?`} submit="Switch off" onClose={() => setOff(undefined)} run={() => call("kernel.admin.set_plugin", { plugin: off.id, enabled: false })}>
          It stops for all workspaces. Its data stays, and its background work waits until it is on again.
        </AskDialog>
      ) : null}
    </>
  );
}

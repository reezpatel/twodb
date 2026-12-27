import { contentIn, PluginContent, usePluginStore } from "@twodb/app-kit/hub";
import { EmptyState, Page } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Plug } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import { useRead } from "./data.ts";
import { Loaded } from "./Loaded.tsx";
import { OpenWorkspace } from "./Shell.tsx";

/** A plugin inside the hub. It gets all of the room beside the ribbon, and what follows its address. */
export function PluginPage() {
  const { plugin = "" } = useParams();
  const store = usePluginStore();
  const client = useQueryClient();
  return (
    <OpenWorkspace alone>
      {(me) => (
        <Installed id={contentIn(store, plugin) ? plugin : undefined} workspace={me.workspace}>
          <PluginContent
            id={plugin}
            workspace={me.workspace}
            me={me}
            base={`/w/${me.workspace}/${plugin}`}
            keysPage={`/w/${me.workspace}/keys`}
            // Reading the account again leads to the sign-in page.
            onEnded={() => void client.invalidateQueries({ queryKey: ["", "kernel.account"] })}
          />
        </Installed>
      )}
    </OpenWorkspace>
  );
}

function Installed({ id, workspace, children }: { id?: string; workspace: string; children: ReactNode }) {
  const plugins = useRead("kernel.plugins", {}, workspace);
  if (plugins.data && id && plugins.data.some((p) => p.id === id && p.enabled)) return children;
  return (
    <Page width="narrow">
      <Loaded of={plugins}>{() => <EmptyState icon={<Plug />} title="There is no such app here" description="It may be switched off on this server." action={<Link to={`/w/${workspace}`}>Everything in this workspace</Link>} />}</Loaded>
    </Page>
  );
}

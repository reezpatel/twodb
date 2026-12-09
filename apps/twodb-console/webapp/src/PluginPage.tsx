import { Button, Card, CardHeader, CardContent, Input } from "@twodb/blocks";
import { PluginOutlet } from "./PluginOutlet";
import type { PluginSummary as Plugin } from "./plugins/types";

export type DemoControls = {
  notes: any[];
  title: string;
  body: string;
  busy: boolean;
  setTitle: (value: string) => void;
  setBody: (value: string) => void;
  setSpaceId: (value: string) => void;
  createNote: (event: React.FormEvent) => void;
};

export function PluginPage({
  plugin,
  routePath,
  workspaceId,
  spaceIds,
  spaces,
  userId,
  call,
  navigatePlugin,
  demo,
}: {
  routePath: string;
  plugin: Plugin;
  workspaceId: string;
  spaceIds: string[];
  spaces: any[];
  userId: string;
  call: (pluginId: string, method: string, payload: unknown) => Promise<any>;
  navigatePlugin: (plugin: Plugin, path: string) => void;
  demo: DemoControls;
}) {
  const basePath = plugin.ui!.route.replace(/\/+$/, "");
  /** First selected space for the demo form's single-space picker. */
  const spaceId = spaceIds[0] ?? "";
  return (
    <section className={plugin.id === "demo" ? "content-grid" : "plugin-page"}>
      {plugin.id === "demo" && (
        <Card>
          <CardHeader>
            <h2>{plugin.name}</h2>
            <p>Process-isolated plugin · Effect RPC · workspace + Space scoped data.</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={demo.createNote} className="note-form">
              <select value={spaceId} onChange={(event) => demo.setSpaceId(event.target.value)}>
                {spaces.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </select>
              <Input placeholder="Note title" required value={demo.title} onChange={(event) => demo.setTitle(event.target.value)} />
              <textarea placeholder="Write a note…" value={demo.body} onChange={(event) => demo.setBody(event.target.value)} />
              <Button type="submit" disabled={demo.busy || !spaceId}>
                {demo.busy ? "Saving…" : "Create note"}
              </Button>
            </form>
            <div className="notes">
              {demo.notes.map((note) => (
                <article key={note.id}>
                  <h3>{note.title}</h3>
                  <p>{note.body}</p>
                  <small>
                    {note.spaceId} · {new Date(note.createdAt).toLocaleString()}
                  </small>
                </article>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
      <PluginOutlet
        pluginId={plugin.id}
        workspaceId={workspaceId}
        spaceIds={spaceIds}
        userId={userId}
        basePath={basePath}
        routePath={routePath}
        assetVersion={plugin.assetVersion}
        styles={plugin.ui!.styles}
        call={(method, payload) => call(plugin.id, method, payload)}
        navigate={(path) => navigatePlugin(plugin, path)}
      />
    </section>
  );
}

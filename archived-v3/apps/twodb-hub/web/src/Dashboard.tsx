import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeBlock,
  EmptyState,
  Field,
  Input,
  PageHeader,
  ProgressBar,
} from "@twodb/blocks";
import { Activity, Database, Globe2, LogOut, Plus, Server, ShieldCheck } from "lucide-react";
import { CreatedWorkbench, HubClient, Resource, Session, SystemStatus, Usage, Workbench, bytes } from "./client";
import { SecretDialog } from "./SecretDialog";
import { ApiKeyManager, Applications } from "./Applications";
import { useWorkbenchEvents } from "./useWorkbenchEvents";

export function Dashboard({
  client,
  session,
  status,
  onLogout,
}: {
  client: HubClient;
  session: Session;
  status: SystemStatus | null;
  onLogout: () => Promise<void>;
}) {
  const [workbenches, setWorkbenches] = useState<Workbench[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [resources, setResources] = useState<Resource[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [newWorkbenchName, setNewWorkbenchName] = useState("");
  const [newResource, setNewResource] = useState("mail");
  const [secret, setSecret] = useState<{ title: string; value: string; detail: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [resourceKey, setResourceKey] = useState("");
  const [section, setSection] = useState("data");
  const selected = useMemo(() => workbenches.find((workbench) => workbench.id === selectedId) ?? null, [workbenches, selectedId]);

  const loadWorkbenches = useCallback(async () => {
    try {
      const result = await client.workbenches();
      setWorkbenches(result);
      setSelectedId((current) => (current && result.some((workbench) => workbench.id === current) ? current : (result[0]?.id ?? null)));
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load workbenches");
    } finally {
      setLoading(false);
    }
  }, [client]);

  const loadSelected = useCallback(async () => {
    if (!selectedId) {
      setResources([]);
      setUsage(null);
      return;
    }
    try {
      const [resourceResult, usageResult] = await Promise.all([client.resources(selectedId), client.usage(selectedId)]);
      setResources(resourceResult);
      setUsage(usageResult);
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load this workbench");
    }
  }, [client, selectedId]);

  useEffect(() => {
    void loadWorkbenches();
  }, [loadWorkbenches]);
  useEffect(() => {
    void loadSelected();
  }, [loadSelected]);
  useEffect(() => {
    setResourceKey("");
  }, [selectedId]);
  const eventStatus = useWorkbenchEvents(client, selectedId, resourceKey || null, () => {
    void loadSelected();
    void loadWorkbenches();
  });

  const createWorkbench = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created: CreatedWorkbench = await client.createWorkbench(newWorkbenchName.trim() || undefined);
      setNewWorkbenchName("");
      await loadWorkbenches();
      setSelectedId(created.workbench.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not create workbench");
    } finally {
      setBusy(false);
    }
  };

  const createResource = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await client.createResource(selected.id, newResource);
      setNewResource("");
      await loadSelected();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not create resource");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-outline bg-paper">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg border border-outline bg-ion">
              <Database className="size-5 text-ink" />
            </div>
            <div>
              <h1 className="font-sans text-lg font-semibold text-ink">TwoDB Hub</h1>
              <p className="font-mono text-[11px] text-ink-muted">offline-first application platform</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={status?.tursoSyncEnabled ? "success" : "warning"}>
              <span className="flex items-center gap-1">
                <Server className="size-3" />
                Turso {status?.tursoSyncEnabled ? "configured" : "not configured"}
              </span>
            </Badge>
            <Badge tone="neutral">
              <span className="flex items-center gap-1">
                <Activity className="size-3" />
                Events {eventStatus}
              </span>
            </Badge>
            <Button variant="ghost" size="sm" onClick={onLogout}>
              <LogOut />
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto grid max-w-7xl gap-6 p-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <aside className="grid content-start gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Workbenches</CardTitle>
              <CardDescription>Your isolated application data environments.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2">
              {workbenches.map((workbench) => (
                <Button
                  key={workbench.id}
                  variant={workbench.id === selectedId ? "secondary" : "ghost"}
                  width="full"
                  onClick={() => setSelectedId(workbench.id)}
                >
                  <Database />
                  {workbench.displayName}
                </Button>
              ))}
              {loading ? <p className="text-sm text-ink-muted">Loading workbenches…</p> : null}
              <form className="grid gap-2 border-t border-outline pt-3" onSubmit={createWorkbench}>
                <Field label="New workbench">
                  <Input
                    value={newWorkbenchName}
                    onChange={(event) => setNewWorkbenchName(event.target.value)}
                    placeholder="Personal projects"
                    maxLength={80}
                  />
                </Field>
                <Button type="submit" variant="outline" loading={busy} width="full">
                  <Plus />
                  Create workbench
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4" />
                {session.user.email}
              </CardTitle>
              <CardDescription>Development bootstrap identity · email is not verified.</CardDescription>
            </CardHeader>
          </Card>
        </aside>
        <section className="min-w-0">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <PageHeader
              title={selected?.displayName ?? "TwoDB Hub"}
              description={selected ? `${selected.id} · ${selected.role}` : "Create a workbench to get started."}
            />
            <div className="flex gap-2">
              <Button variant={section === "data" ? "secondary" : "outline"} onClick={() => setSection("data")}>
                <Database />
                Data & keys
              </Button>
              <Button variant={section === "applications" ? "secondary" : "outline"} onClick={() => setSection("applications")}>
                <Globe2 />
                Applications
              </Button>
            </div>
          </div>
          {error ? (
            <Alert tone="danger" title="Request failed" className="mb-5">
              {error}
            </Alert>
          ) : null}
          {section === "applications" ? (
            <Applications
              client={client}
              status={status}
              workbenches={workbenches}
              onError={setError}
              onSecret={(title, value, detail) => setSecret({ title, value, detail })}
            />
          ) : (
            <>
              {!selected && !loading ? (
                <EmptyState
                  icon={<Database />}
                  title="Create your first workbench"
                  description="A workbench owns databases, events and independent API keys. Create a key explicitly when you are ready to connect an app."
                />
              ) : null}
              {selected ? (
                <div className="grid gap-5">
                  <div className="grid gap-5 lg:grid-cols-2">
                    <Card>
                      <CardHeader>
                        <CardTitle>Database usage</CardTitle>
                        <CardDescription>Quota is scoped to this workbench.</CardDescription>
                      </CardHeader>
                      <CardContent className="grid gap-4">
                        <div className="flex justify-between text-sm">
                          <span>Application databases</span>
                          <span className="font-mono">
                            {usage?.databaseCount ?? 0} / {usage?.databaseCountLimit ?? "unlimited"}
                          </span>
                        </div>
                        <ProgressBar value={usage?.databaseCountLimit ? ((usage?.databaseCount ?? 0) / usage.databaseCountLimit) * 100 : 0} />
                        <div className="flex justify-between text-sm">
                          <span>Database bytes</span>
                          <span className="font-mono">
                            {bytes(usage?.databaseBytes ?? 0)} / {usage?.databaseBytesLimit == null ? "unlimited" : bytes(usage.databaseBytesLimit)}
                          </span>
                        </div>
                        <div className="flex justify-between text-sm">
                          <span>Storage</span>
                          <span className="font-mono">
                            {bytes(usage?.storageBytes ?? 0)} / {usage?.storageBytesLimit == null ? "unlimited" : bytes(usage.storageBytesLimit)}
                          </span>
                        </div>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader>
                        <CardTitle>New application database</CardTitle>
                        <CardDescription>SQL runs locally; the resource name is not a file path.</CardDescription>
                      </CardHeader>
                      <CardContent>
                        <form className="grid gap-3" onSubmit={createResource}>
                          <Field label="Resource name" hint="Lowercase letters, digits and single hyphens.">
                            <Input value={newResource} onChange={(event) => setNewResource(event.target.value)} required />
                          </Field>
                          <Button type="submit" loading={busy}>
                            <Plus />
                            Create database
                          </Button>
                        </form>
                      </CardContent>
                    </Card>
                  </div>
                  <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
                    <Card>
                      <CardHeader>
                        <CardTitle>Application databases</CardTitle>
                        <CardDescription>Authenticated Turso sync endpoints and resource status.</CardDescription>
                      </CardHeader>
                      <CardContent>
                        {resources.length ? (
                          <div className="grid gap-3">
                            {resources.map((resource) => (
                              <div key={resource.id} className="border-t border-outline pt-3">
                                <div className="flex items-center justify-between gap-3">
                                  <strong className="text-sm">{resource.resource}</strong>
                                  <Badge tone={resource.status === "active" ? "success" : "warning"}>{resource.status}</Badge>
                                </div>
                                <div className="mt-3">
                                  <CodeBlock
                                    code={`Sync URL\n${status?.publicUrl ?? location.origin}/api/v1/sync/databases/${resource.internalName}\n\nAuthorization\nBearer <workbench-api-key>`}
                                    lang="shell"
                                    copyable
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <EmptyState
                            icon={<Database />}
                            title="No application databases"
                            description="Create a resource, then use its local Turso SDK connection in your application."
                          />
                        )}
                      </CardContent>
                    </Card>
                    <div className="grid content-start gap-5">
                      <Card>
                        <CardHeader>
                          <CardTitle>Connection settings</CardTitle>
                          <CardDescription>All application endpoints live under /api/.</CardDescription>
                        </CardHeader>
                        <CardContent className="grid gap-3">
                          <Field label="Live event access" hint="The key is held only in memory for this page. It is never stored in localStorage.">
                            <Input
                              type="password"
                              value={resourceKey}
                              onChange={(event) => setResourceKey(event.target.value)}
                              placeholder="Paste the saved workbench API key"
                              autoComplete="off"
                            />
                          </Field>
                          <div className="text-xs text-ink-muted">
                            Events use a short-lived, single-use WebSocket ticket issued through RPC. A new ticket is obtained on reconnect.
                          </div>
                        </CardContent>
                      </Card>
                      <Card>
                        <CardHeader>
                          <CardTitle>Local-first SDK</CardTitle>
                          <CardDescription>Use SQL locally, then explicitly or periodically push and pull.</CardDescription>
                        </CardHeader>
                        <CardContent>
                          <CodeBlock
                            lang="shell"
                            code={`// Resource name: mail\nlet db = turso::sync::Builder::new_remote("mail.db")\n  .with_remote_url(&sync_url)\n  .with_auth_token_fn(load_workbench_key)\n  .build().await?;\n\n// Local SQL also works offline.\nlet conn = db.connect().await?;\nconn.query("SELECT * FROM messages", ()).await?;\n\n// Synchronize when connectivity is available.\ndb.push().await?;\ndb.pull().await?;`}
                          />
                        </CardContent>
                      </Card>
                    </div>
                  </div>
                  <ApiKeyManager
                    client={client}
                    workbench={selected}
                    onError={setError}
                    onSecret={(title, value, detail) => setSecret({ title, value, detail })}
                  />
                </div>
              ) : null}
            </>
          )}
        </section>
      </main>
      {secret ? <SecretDialog title={secret.title} secret={secret.value} detail={secret.detail} onClose={() => setSecret(null)} /> : null}
    </div>
  );
}

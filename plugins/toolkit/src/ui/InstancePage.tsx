import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Globe, Loader2, Radio, Wrench } from "lucide-react";
import {
  AgentAccessPicker,
  Alert,
  BroadcastsFeed,
  BrowserSpaces,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  RemoteDesktop,
  type BrowserSpaceRow,
  EmptyState,
  InstancePageHeader,
  InstanceSettingsForm,
  InstanceToolsList,
  Page,
  QueuesPanel,
  ScopePicker,
  Stack,
  type BroadcastItem,
  type InstanceSectionTab,
} from "@twodb/blocks";
import { type BroadcastEvent, type ConnectorInstance, type QueueInfo } from "./lib/toolkit-client.js";
import { useToolkit } from "./lib/toolkit-context.js";
import { instanceStatus } from "./lib/instance-status.js";
import type { ToolkitData } from "./hooks/useToolkitData.js";

type Section = "tools" | "settings" | "events" | "queues" | "browsers";
const SECTIONS: InstanceSectionTab<Section>[] = [
  { id: "tools", label: "Tools", icon: <Wrench /> },
  { id: "events", label: "Broadcasts", icon: <Radio /> },
  { id: "queues", label: "Queues", icon: <Activity /> },
  { id: "settings", label: "Settings" },
];

/**
 * The connected-instance page: everything one instance offers — its tools
 * (invocable), recent broadcasts (live stream), requested queues, settings.
 * Shown in the main area when an instance is selected in the sidebar.
 */
export function InstancePage({ data, instance, onEdit, onDelete }: { data: ToolkitData; instance: ConnectorInstance; onEdit: () => void; onDelete: () => void }) {
  const { client: toolkitClient } = useToolkit();
  const [section, setSection] = useState<Section>("tools");
  const [full, setFull] = useState<Awaited<ReturnType<typeof toolkitClient.getInstance>> | null>(null);

  useEffect(() => {
    setFull(null);
    toolkitClient
      .getInstance(instance.id)
      .then(setFull)
      .catch(() => setFull(null));
  }, [instance.id, instance.updatedAt, toolkitClient]);

  const st = instanceStatus(instance);
  const sections = instance.templateId === "chrome-host" ? [{ id: "browsers" as const, label: "Browsers", icon: <Globe /> }, ...SECTIONS] : SECTIONS;
  return (
    <Stack fill>
      <InstancePageHeader
        templateName={full?.template.name ?? instance.templateId}
        state={{ label: st.label, tone: st.tone, dot: st.dot }}
        enabled={instance.enabled}
        healthError={instance.healthError}
        healthNeedsAction={instance.healthStatus === "action_required"}
        pollEverySeconds={full?.template.pollIntervalMs ? Math.round(full.template.pollIntervalMs / 1000) : null}
        sections={sections}
        section={section}
        onSection={setSection}
        onEdit={onEdit}
        onCheckHealth={async () => {
          await toolkitClient.checkHealth(instance.id).catch(() => null);
          await data.refreshInstances();
        }}
        onPollNow={full?.template.pollIntervalMs ? () => void toolkitClient.runPoll(instance.id).catch(() => null) : undefined}
        onDelete={onDelete}
      />
      <Page padding="md">
        {!full ? (
          <EmptyState size="fill" icon={<Loader2 className="animate-spin" />} title="Loading…" />
        ) : section === "tools" ? (
          <InstanceToolsList tools={full.tools} onRun={async (tool, params) => (await toolkitClient.invokeTool(tool.id, params)).output} />
        ) : section === "browsers" ? (
          <BrowsersSection data={data} instance={instance} />
        ) : section === "events" ? (
          <EventsSection instance={instance} />
        ) : section === "queues" ? (
          <QueuesSection instance={instance} />
        ) : (
          <SettingsSection data={data} instance={instance} full={full} />
        )}
      </Page>
    </Stack>
  );
}

// --- browsers (chrome-host) ----------------------------------------------------

interface BrowserStatusRow {
  space: string;
  state: string;
  error: string | null;
  viewer: "novnc" | "screen-sharing";
  novnc?: { runner: string; port: number; password: string };
}

/** The wss URL of a Linux browser's noVNC relay through Dispatch (cookie-authenticated by the console). */
function viewerUrl(context: { workspaceId: string; spaceIds: string[] }, v: NonNullable<BrowserStatusRow["novnc"]>): string {
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const q = new URLSearchParams({ workspaceId: context.workspaceId, spaceIds: context.spaceIds.join(","), port: String(v.port), path: "/websockify" });
  return `${proto}://${window.location.host}/api/plugin-ws/dispatch/runners/${encodeURIComponent(v.runner)}/proxy-ws?${q}`;
}

function BrowsersSection({ data, instance }: { data: ToolkitData; instance: ConnectorInstance }) {
  const { client: toolkitClient, context } = useToolkit();
  const [rows, setRows] = useState<BrowserStatusRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<BrowserStatusRow | null>(null);
  const [vnc, setVnc] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const out = (await toolkitClient.invokeTool(`${instance.id}.status`, {})).output as { instances?: BrowserStatusRow[] };
      setRows(out.instances ?? []);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setRows((r) => r ?? []);
    }
  }, [instance.id, toolkitClient]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  const names = new Map(data.spaces.map((s) => [s.id, s.name]));
  const view: BrowserSpaceRow[] = (rows ?? []).map((r) => ({ space: r.space, name: names.get(r.space), state: r.state, error: r.error, viewer: r.viewer }));

  return (
    <Stack>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {rows === null ? (
        <EmptyState size="fill" icon={<Loader2 className="animate-spin" />} title="Loading…" />
      ) : (
        <BrowserSpaces
          rows={view}
          busySpace={busy}
          onOpenViewer={(row) => {
            const found = rows.find((r) => r.space === row.space);
            if (!found?.novnc) return;
            setVnc(viewerUrl(context, found.novnc));
            setViewing(found);
          }}
          onRestart={(row) => {
            setBusy(row.space);
            void toolkitClient
              .invokeTool(`${instance.id}.restart`, { space: row.space })
              .then(load)
              .catch((e: Error) => setError(e.message))
              .finally(() => setBusy(null));
          }}
        />
      )}
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent size="xl">
          <DialogHeader>
            <DialogTitle>{viewing ? (names.get(viewing.space) ?? viewing.space) : ""}</DialogTitle>
          </DialogHeader>
          {viewing?.novnc ? <RemoteDesktop url={vnc} password={viewing.novnc.password} size="lg" /> : null}
        </DialogContent>
      </Dialog>
    </Stack>
  );
}

// --- events -------------------------------------------------------------------

function EventsSection({ instance }: { instance: ConnectorInstance }) {
  const { client: toolkitClient } = useToolkit();
  const [events, setEvents] = useState<BroadcastEvent[] | null>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cursor = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await toolkitClient.listEvents({ instanceId: instance.id, limit: 100 });
      setEvents(r.events);
      cursor.current = r.events[0]?.createdAt ?? null;
    } catch (e) {
      setError((e as Error).message);
    }
  }, [instance.id, toolkitClient]);

  useEffect(() => {
    void load();
    // Live tail: poll the backlog past the newest cursor every 5s (the raw SSE stream
    // remains available to API-key consumers at /apps/toolkit/events/stream).
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const r = await toolkitClient.listEvents({ instanceId: instance.id, since: cursor.current ?? undefined, limit: 100 } as Parameters<typeof toolkitClient.listEvents>[0] & { since?: string });
        if (!stopped && r.events.length) {
          cursor.current = r.events[0]?.createdAt ?? cursor.current;
          setEvents((prev) => [...r.events.slice().reverse(), ...(prev ?? [])].slice(0, 200));
        }
        if (!stopped) setLive(true);
      } catch {
        if (!stopped) setLive(false);
      }
    };
    const timer = setInterval(() => void tick(), 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [load, instance.id]);

  return <BroadcastsFeed events={events as BroadcastItem[] | null} live={live} error={error} />;
}

// --- queues -------------------------------------------------------------------

function QueuesSection({ instance }: { instance: ConnectorInstance }) {
  const { client: toolkitClient } = useToolkit();
  const [queues, setQueues] = useState<QueueInfo[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drained, setDrained] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await toolkitClient.listQueues(instance.id);
      setQueues(r.queues);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [instance.id]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      await toolkitClient.createQueue(instance.id, name.trim());
      setName("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <QueuesPanel
      queues={queues}
      name={name}
      onNameChange={setName}
      busy={busy}
      error={err}
      onCreate={() => void create()}
      drained={drained}
      onNext={async (queueName) => {
        const r = await toolkitClient.nextQueueItem(instance.id, queueName).catch(() => null);
        setDrained(r?.item ? { queue: queueName, item: r.item } : null);
        await load();
      }}
      onDelete={async (queueName) => {
        if (confirm(`Delete queue "${queueName}" and its items?`)) {
          await toolkitClient.deleteQueue(instance.id, queueName);
          await load();
        }
      }}
    />
  );
}

// --- settings -----------------------------------------------------------------

function SettingsSection({
  data,
  instance,
  full,
}: {
  data: ToolkitData;
  instance: ConnectorInstance;
  full: NonNullable<Awaited<ReturnType<ReturnType<typeof import("./lib/toolkit-context.js").useToolkit>["client"]["getInstance"]>>>;
}) {
  const { client: toolkitClient } = useToolkit();
  const [scope, setScope] = useState(instance.scope);
  const [agentIds, setAgentIds] = useState<string[]>(instance.agentIds);
  const [enabled, setEnabled] = useState(instance.enabled);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const dirty =
    scope.all !== instance.scope.all ||
    JSON.stringify(scope.ids) !== JSON.stringify(instance.scope.ids) ||
    JSON.stringify(agentIds) !== JSON.stringify(instance.agentIds) ||
    enabled !== instance.enabled;

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await toolkitClient.updateInstance(instance.id, { scope, agentIds, enabled });
      await data.refreshInstances();
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <InstanceSettingsForm
      templateName={full.template.name}
      templateDescription={full.template.description}
      instanceId={instance.id}
      toolPrefix={slug(instance.name)}
      scopePicker={<ScopePicker spaces={data.spaces} value={scope} onChange={setScope} />}
      agentPicker={<AgentAccessPicker agents={data.agents} value={agentIds} onChange={setAgentIds} />}
      enabled={enabled}
      onEnabledChange={setEnabled}
      dirty={dirty}
      busy={busy}
      saved={saved}
      error={err}
      onSave={() => void save()}
    />
  );
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/['"]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "tool"
  );
}

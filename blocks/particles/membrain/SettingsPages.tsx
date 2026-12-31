import {
  Activity,
  Bot,
  KeyRound,
  Laptop,
  MessageSquareText,
  Pencil,
  Plug,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  WandSparkles,
  Wrench,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  Alert,
  Badge,
  BarChart,
  Button,
  CheckRow,
  CheckRows,
  Disclosure,
  EmptyState,
  Field,
  Figure,
  Figures,
  FormDialog,
  Grid,
  IconButton,
  Input,
  ItemCard,
  Label,
  ModelPicker,
  Page,
  PageHeader,
  Row,
  Rows,
  Section,
  Select,
  Stack,
  StateDot,
  Switch,
  Text,
  Textarea,
  Tile,
} from "../../src";
import { formatCount, pluginTools, recentToolCalls, root, usageByModel, usageDays } from "./mock";
import { MODEL_GROUPS, modelLabel } from "./show";
import { useMembrain } from "./store";
import type { Effort, McpServer, NiriTemplate, PluginTool, SavedPrompt, Skill } from "./types";

export interface SettingsEntry {
  id: string;
  name: string;
  about: string;
  icon: ReactNode;
  narrow?: boolean;
}

export const SETTINGS_PAGES: SettingsEntry[] = [
  { id: "nora", name: "Nora", about: "Model, thinking effort, instructions, and notifications", icon: <SlidersHorizontal />, narrow: true },
  { id: "machine", name: "Command machine", about: "Where Nora and Niris run shell commands", icon: <Laptop />, narrow: true },
  { id: "prompts", name: "Prompts", about: "Reusable /slash messages", icon: <MessageSquareText />, narrow: true },
  { id: "skills", name: "Skills", about: "Instructions loaded on demand for specialized work", icon: <WandSparkles />, narrow: true },
  { id: "servers", name: "MCP servers", about: "External tool servers and secrets", icon: <Plug />, narrow: true },
  { id: "templates", name: "Niri templates", about: "Recipes Nora uses when starting background workers", icon: <Bot />, narrow: true },
  { id: "tools", name: "Plugin tools", about: "Control which TwoDB plugin methods agents may call", icon: <Wrench />, narrow: true },
  { id: "usage", name: "Usage", about: "Tokens, models, and recent plugin call audit", icon: <Activity />, narrow: false },
];

export function SettingsOverviewPage() {
  const { preference, machines, prompts, skills, servers, templates, go } = useMembrain();
  const chosenMachine = machines.find((m) => m.id === preference.machine);
  const missingSecrets = servers.filter((s) => s.missingSecret).length;

  const summary: Record<string, string> = {
    nora: modelLabel(preference.model),
    machine: chosenMachine ? `${chosenMachine.name}${chosenMachine.online ? "" : " · offline"}` : "No machine chosen",
    prompts: `${prompts.length} prompts`,
    skills: `${skills.length} skills`,
    servers: `${servers.length} servers${missingSecrets ? `, ${missingSecrets} missing secret` : ""}`,
    templates: `${templates.filter((t) => t.enabled).length} of ${templates.length} active`,
    tools: preference.closedTools.length ? `${preference.closedTools.length} restricted` : "All plugin tools enabled",
    usage: `${formatCount(usageDays.reduce((sum, d) => sum + d.noraInput + d.noraOutput + d.niriInput + d.niriOutput, 0))} tokens · 7d`,
  };

  return (
    <Page as="div" width="wide">
      <PageHeader
        title="Settings"
        description="Private to you in this workspace. New Niris inherit your defaults; running Niris keep what they began with."
      />
      <Grid columns="cards" gap="lg">
        {SETTINGS_PAGES.map((entry) => (
          <ItemCard
            key={entry.id}
            media={<Tile name={entry.name} icon={entry.icon} />}
            title={entry.name}
            description={entry.about}
            href={`#${root}/settings/${entry.id}`}
            onOpen={() => go(`${root}/settings/${entry.id}`)}
            footer={summary[entry.id]}
          />
        ))}
      </Grid>
    </Page>
  );
}

export function SettingsSubPage({ id }: { id: string }) {
  const entry = SETTINGS_PAGES.find((p) => p.id === id);
  if (!entry) {
    return (
      <Page as="div" width="narrow">
        <EmptyState title="Settings page not found" />
      </Page>
    );
  }
  return (
    <Page as="div" width={entry.narrow ? "narrow" : "wide"}>
      {id === "nora" ? <NoraSettings /> : null}
      {id === "machine" ? <MachineSettings /> : null}
      {id === "prompts" ? <PromptsSettings /> : null}
      {id === "skills" ? <SkillsSettings /> : null}
      {id === "servers" ? <ServersSettings /> : null}
      {id === "templates" ? <TemplatesSettings /> : null}
      {id === "tools" ? <ToolsSettings /> : null}
      {id === "usage" ? <UsageSettings /> : null}
    </Page>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  on,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  on: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Row
      title={<Label htmlFor={id}>{label}</Label>}
      description={hint}
      actions={<Switch id={id} checked={on} onCheckedChange={onChange} />}
    />
  );
}

const TIMEZONES = ["UTC", "America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Tokyo"].map((z) => ({ value: z, label: z }));

function NoraSettings() {
  const { preference, savePreference, state, dialog, setQuery } = useMembrain();
  const [instructions, setInstructions] = useState(preference.instructions);
  const [language, setLanguage] = useState(preference.language);

  return (
    <Stack gap="xl">
      <PageHeader title="Nora" description="Model, thinking effort, instructions, and browser notifications." />

      <Section level={2} title="Model" description="Niris without a model of their own inherit this choice.">
        {state === "no-models" ? (
          <Alert tone="warning" icon title="No models available">
            Add a provider account in TwoRouter to pick a model for Nora.
          </Alert>
        ) : (
          <Field label="Default model and thinking effort">
            <ModelPicker
              groups={MODEL_GROUPS}
              value={preference.model}
              effort={preference.effort ?? ""}
              open={dialog === "model" ? true : undefined}
              onOpenChange={(open) => !open && dialog === "model" && setQuery({ dialog: null })}
              onChange={(model) => savePreference({ model })}
              onEffortChange={(effort) => savePreference({ effort: (effort || null) as Effort | null })}
            />
          </Field>
        )}
      </Section>

      <Section level={2} title="Instructions" description="Always included for Nora and every new Niri.">
        <Stack gap="md">
          <Field label="About you and how agents should work">
            <Textarea
              rows={6}
              placeholder="Such as: I lead the Atlas launch. Keep answers concise."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              onBlur={() => instructions !== preference.instructions && savePreference({ instructions })}
            />
          </Field>
          <Stack direction="row" gap="md" wrap>
            <Stack grow="wide">
              <Field label="Language" hint="Leave empty to reply in the language of each message.">
                <Input
                  value={language}
                  placeholder="Match my message"
                  onChange={(e) => setLanguage(e.target.value)}
                  onBlur={() => language.trim() !== preference.language && savePreference({ language: language.trim() })}
                />
              </Field>
            </Stack>
            <Stack grow="wide">
              <Field label="Time zone">
                <Select
                  aria-label="Time zone"
                  searchable
                  value={preference.zone}
                  options={TIMEZONES}
                  onValueChange={(zone) => savePreference({ zone })}
                />
              </Field>
            </Stack>
          </Stack>
        </Stack>
      </Section>

      <Section level={2} title="Notifications" description="Sent when Membrain is closed or in the background.">
        <Stack gap="md">
          {state === "push-refused" ? (
            <Alert tone="warning" icon>
              This browser blocks notifications for this site. Allow them in your browser settings to receive alerts.
            </Alert>
          ) : null}
          <Rows>
            {state !== "push-refused" ? (
              <ToggleRow
                id="notify-device"
                label="Notifications on this device"
                hint="Receive alerts even while Membrain is closed."
                on={preference.notifyDevice}
                onChange={(notifyDevice) => savePreference({ notifyDevice })}
              />
            ) : null}
            <ToggleRow
              id="notify-waiting"
              label="When a question waits for you"
              on={preference.notifyWaiting}
              onChange={(notifyWaiting) => savePreference({ notifyWaiting })}
            />
            <ToggleRow
              id="notify-done"
              label="When a Niri finishes"
              on={preference.notifyDone}
              onChange={(notifyDone) => savePreference({ notifyDone })}
            />
            <ToggleRow
              id="notify-failed"
              label="When something fails"
              on={preference.notifyFailed}
              onChange={(notifyFailed) => savePreference({ notifyFailed })}
            />
          </Rows>
        </Stack>
      </Section>
    </Stack>
  );
}

function MachineSettings() {
  const { machines, preference, savePreference, state } = useMembrain();
  const [confirmShared, setConfirmShared] = useState<string | null>(state === "shared-warning" ? "m-studio" : null);
  const [folder, setFolder] = useState(preference.folder);
  const [seconds, setSeconds] = useState(String(preference.commandSeconds));

  const list = state === "empty" ? [] : machines;
  const pendingShared = list.find((m) => m.id === confirmShared);
  const chosen = list.find((m) => m.id === preference.machine);

  return (
    <Stack gap="xl">
      <PageHeader
        title="Command machine"
        description="Nora and Niris run shell commands on the selected worker. Without one, plugin tools and Glance still work."
      />

      <Section level={2} title="Machines">
        <Stack gap="md">
          {list.length ? (
            <Rows>
              {list.map((m) => (
                <Row
                  key={m.id}
                  media={<StateDot state={m.online ? "done" : "seen"} label={m.online ? "Online" : "Offline"} />}
                  title={m.name}
                  badges={
                    <>
                      {m.id === preference.machine ? <Badge size="sm" tone="success">Chosen</Badge> : null}
                      {!m.commands ? <Badge size="sm" tone="warning">Commands off</Badge> : null}
                    </>
                  }
                  description={`${m.mine ? "Yours" : `Owned by ${m.owner}`} · ${m.system} · ${m.online ? "Online" : "Offline"}`}
                  actions={
                    m.id === preference.machine ? (
                      <Button size="sm" variant="ghost" onClick={() => savePreference({ machine: null })}>
                        Stop using
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => (m.mine ? savePreference({ machine: m.id }) : setConfirmShared(m.id))}
                      >
                        Choose
                      </Button>
                    )
                  }
                />
              ))}
            </Rows>
          ) : (
            <EmptyState
              icon={<Laptop />}
              title="No machines connected"
              description="Start a TwoDB worker on one of your machines from Workspace settings in the hub."
            />
          )}

          {pendingShared ? (
            <Alert
              tone="warning"
              icon
              title={`${pendingShared.name} belongs to ${pendingShared.owner}`}
              action={{
                label: "Use it anyway",
                onClick: () => {
                  savePreference({ machine: pendingShared.id });
                  setConfirmShared(null);
                },
              }}
            >
              The machine owner can inspect commands executed by your agents and their output.
            </Alert>
          ) : chosen && !chosen.mine ? (
            <Alert tone="info" icon>
              {chosen.owner} can read commands run on {chosen.name} and their output.
            </Alert>
          ) : null}

          {chosen && !chosen.commands ? (
            <Alert tone="warning" icon>
              The owner of {chosen.name} has switched shell commands off.
            </Alert>
          ) : null}
        </Stack>
      </Section>

      <Section level={2} title="Command policy">
        <Stack gap="md">
          <Rows>
            <ToggleRow
              id="allow-commands"
              label="Allow Nora and Niris to run commands"
              on={preference.commands}
              onChange={(commands) => savePreference({ commands })}
            />
          </Rows>
          <Field
            label="Starting folder"
            hint="Created if missing. Commands run as the worker user and are not sandboxed to this directory."
          >
            <Input
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              onBlur={() => folder !== preference.folder && savePreference({ folder })}
            />
          </Field>
          <Field
            label="Command timeout (seconds)"
            hint="Longer commands move to the background and notify the agent when finished (5–600s)."
          >
            <Input
              type="number"
              min={5}
              max={600}
              span="xs"
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
              onBlur={() => {
                const n = Math.round(Number(seconds));
                if (n >= 5 && n <= 600 && n !== preference.commandSeconds) savePreference({ commandSeconds: n });
                else setSeconds(String(preference.commandSeconds));
              }}
            />
          </Field>
        </Stack>
      </Section>
    </Stack>
  );
}

function PromptsSettings() {
  const { prompts, savePrompt, deletePrompt, state, dialog, query, setQuery } = useMembrain();
  const list = state === "empty" ? [] : prompts;
  const itemId = query.get("item");
  const initialEdit = dialog === "edit" ? list.find((p) => p.id === itemId) ?? list[0] : dialog === "new" ? { id: "", name: "", description: "", text: "" } : undefined;
  const [editing, setEditing] = useState<SavedPrompt | undefined>(initialEdit);
  const [deleting, setDeleting] = useState<SavedPrompt | undefined>(dialog === "delete" ? list.find((p) => p.id === itemId) ?? list[0] : undefined);

  const close = () => {
    setEditing(undefined);
    setDeleting(undefined);
    setQuery({ dialog: null, item: null });
  };

  return (
    <Stack gap="lg">
      <PageHeader
        title="Prompts"
        description="Reusable messages triggered with /name in Nora."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setEditing({ id: "", name: "", description: "", text: "" })}>
            <Plus /> New prompt
          </Button>
        }
      />
      {list.length ? (
        <Rows>
          {list.map((p) => (
            <Row
              key={p.id}
              title={`/${p.name}`}
              description={p.description}
              actions={
                <>
                  <IconButton label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil /></IconButton>
                  <IconButton label={`Delete ${p.name}`} variant="danger" onClick={() => setDeleting(p)}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState
          icon={<MessageSquareText />}
          title="No saved prompts yet"
          description="Save messages you write often and invoke them with / in Nora."
          action={<Button variant="secondary" onClick={() => setEditing({ id: "", name: "", description: "", text: "" })}><Plus /> New prompt</Button>}
        />
      )}

      {editing ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="lg"
          title={editing.id ? `Edit /${editing.name}` : "New prompt"}
          description="Use $ARGUMENTS for everything typed after the command, or $1, $2 for individual words."
          submitLabel="Save"
          submitDisabled={!editing.name.trim() || !editing.text.trim()}
          onSubmit={() => {
            savePrompt(editing);
            close();
          }}
        >
          <Field label="Command name" hint="Without spaces, such as weekly:digest.">
            <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
          </Field>
          <Field label="Description">
            <Input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
          </Field>
          <Field label="Prompt text">
            <Textarea rows={6} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
          </Field>
        </FormDialog>
      ) : null}

      {deleting ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="sm"
          title={`Delete /${deleting.name}?`}
          submitLabel="Delete"
          submitVariant="danger"
          onSubmit={() => {
            deletePrompt(deleting.id);
            close();
          }}
        >
          <Text type="body-muted">This saved prompt will be permanently removed.</Text>
        </FormDialog>
      ) : null}
    </Stack>
  );
}

function SkillsSettings() {
  const { skills, saveSkill, deleteSkill, state, dialog, query, setQuery } = useMembrain();
  const list = state === "empty" ? [] : skills;
  const itemId = query.get("item");
  const [editing, setEditing] = useState<Skill | undefined>(
    dialog === "edit" ? list.find((s) => s.id === itemId) ?? list[0] : dialog === "new" ? { id: "", name: "", description: "", text: "" } : undefined,
  );
  const [deleting, setDeleting] = useState<Skill | undefined>();

  const close = () => {
    setEditing(undefined);
    setDeleting(undefined);
    setQuery({ dialog: null, item: null });
  };

  return (
    <Stack gap="lg">
      <PageHeader
        title="Skills"
        description="Playbooks loaded by Nora and Niris only when a task matches."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setEditing({ id: "", name: "", description: "", text: "" })}>
            <Plus /> New skill
          </Button>
        }
      />
      {list.length ? (
        <Rows>
          {list.map((s) => (
            <Row
              key={s.id}
              title={s.name}
              description={s.description}
              actions={
                <>
                  <IconButton label={`Edit ${s.name}`} onClick={() => setEditing(s)}><Pencil /></IconButton>
                  <IconButton label={`Delete ${s.name}`} variant="danger" onClick={() => setDeleting(s)}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState
          icon={<WandSparkles />}
          title="No skills yet"
          description="Add specialized checklists or formatting playbooks for Nora and Niris."
        />
      )}

      {editing ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="lg"
          title={editing.id ? editing.name : "New skill"}
          submitLabel="Save"
          submitDisabled={!editing.name.trim()}
          onSubmit={() => {
            saveSkill(editing);
            close();
          }}
        >
          <Field label="Name">
            <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
          </Field>
          <Field label="When to load it">
            <Input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
          </Field>
          <Field label="Instructions">
            <Textarea rows={7} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
          </Field>
        </FormDialog>
      ) : null}

      {deleting ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="sm"
          title={`Delete ${deleting.name}?`}
          submitLabel="Delete"
          submitVariant="danger"
          onSubmit={() => {
            deleteSkill(deleting.id);
            close();
          }}
        >
          <Text type="body-muted">This skill cannot be recovered after deletion.</Text>
        </FormDialog>
      ) : null}
    </Stack>
  );
}

function ServersSettings() {
  const { servers, saveServer, deleteServer, dialog, query, setQuery, toast } = useMembrain();
  const itemId = query.get("item");
  const [editing, setEditing] = useState<McpServer | undefined>(
    dialog === "new" ? { id: "", name: "", address: "", tools: 0, connected: true } : undefined,
  );
  const [secretsFor, setSecretsFor] = useState<McpServer | undefined>(
    dialog === "secrets" ? servers.find((s) => s.id === itemId) ?? servers.find((s) => s.missingSecret) ?? servers[0] : undefined,
  );
  const [secretValue, setSecretValue] = useState("");

  const close = () => {
    setEditing(undefined);
    setSecretsFor(undefined);
    setSecretValue("");
    setQuery({ dialog: null, item: null });
  };

  return (
    <Stack gap="lg">
      <PageHeader
        title="MCP servers"
        description="External tools exposed to Nora and Niris over Model Context Protocol."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setEditing({ id: "", name: "", address: "", tools: 0, connected: true })}>
            <Plus /> Add server
          </Button>
        }
      />
      <Rows>
        {servers.map((s) => (
          <Row
            key={s.id}
            media={<StateDot state={s.connected ? "done" : "failed"} label={s.connected ? "Connected" : "Needs secret"} />}
            title={s.name}
            badges={
              s.missingSecret ? (
                <Badge size="sm" tone="warning">Missing secret</Badge>
              ) : (
                <Badge size="sm" tone="success">{s.tools} tools</Badge>
              )
            }
            description={s.address}
            actions={
              <>
                <IconButton label={`Secrets for ${s.name}`} onClick={() => setSecretsFor(s)}><KeyRound /></IconButton>
                <IconButton label={`Delete ${s.name}`} variant="danger" onClick={() => deleteServer(s.id)}><Trash2 /></IconButton>
              </>
            }
          />
        ))}
      </Rows>

      {editing ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="md"
          title="Add MCP server"
          submitLabel="Add"
          submitDisabled={!editing.name.trim() || !editing.address.trim()}
          onSubmit={() => {
            saveServer(editing);
            close();
          }}
        >
          <Field label="Name">
            <Input value={editing.name} placeholder="e.g. PostHog" onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
          </Field>
          <Field label="Server URL">
            <Input value={editing.address} placeholder="https://mcp.example.com/sse" onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
          </Field>
        </FormDialog>
      ) : null}

      {secretsFor ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="md"
          title={`Secrets · ${secretsFor.name}`}
          description="Encrypted in TwoDB. Never shown back after saving."
          submitLabel="Save secret"
          submitDisabled={!secretValue.trim()}
          onSubmit={() => {
            saveServer({ ...secretsFor, connected: true, missingSecret: undefined });
            toast(`Saved secret for ${secretsFor.name}`);
            close();
          }}
        >
          <Field label={secretsFor.missingSecret ?? "API_KEY"}>
            <Input type="password" placeholder="Paste secret value…" value={secretValue} onChange={(e) => setSecretValue(e.target.value)} autoFocus />
          </Field>
        </FormDialog>
      ) : null}
    </Stack>
  );
}

function TemplatesSettings() {
  const { templates, saveTemplate, deleteTemplate, dialog, query, setQuery } = useMembrain();
  const itemId = query.get("item");
  const fresh = (): NiriTemplate => ({
    id: "",
    name: "",
    description: "",
    instructions: "",
    model: "",
    effort: null,
    rounds: 30,
    minutes: 20,
    commands: true,
    tools: [],
    enabled: true,
  });

  const [editing, setEditing] = useState<NiriTemplate | undefined>(
    dialog === "edit" ? templates.find((t) => t.id === itemId) ?? templates[0] : dialog === "new" ? fresh() : undefined,
  );

  const close = () => {
    setEditing(undefined);
    setQuery({ dialog: null, item: null });
  };

  return (
    <Stack gap="lg">
      <PageHeader
        title="Niri templates"
        description="Recipes Nora chooses from when launching background workers."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setEditing(fresh())}>
            <Plus /> New template
          </Button>
        }
      />
      <Rows>
        {templates.map((t) => (
          <Row
            key={t.id}
            title={t.name}
            badges={
              <>
                {!t.enabled ? <Badge size="sm">Off</Badge> : null}
                {t.model ? <Badge size="sm" variant="outline">{modelLabel(t.model)}</Badge> : null}
              </>
            }
            description={t.description}
            actions={
              <>
                <IconButton label={`Edit ${t.name}`} onClick={() => setEditing(t)}><Pencil /></IconButton>
                <IconButton label={`Delete ${t.name}`} variant="danger" onClick={() => deleteTemplate(t.id)}><Trash2 /></IconButton>
              </>
            }
          />
        ))}
      </Rows>

      {editing ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && close()}
          size="xl"
          title={editing.id ? editing.name : "New Niri template"}
          description="Already running Niris keep the template they started with."
          submitLabel="Save template"
          submitDisabled={!editing.name.trim()}
          onSubmit={() => {
            saveTemplate(editing);
            close();
          }}
        >
          <Field label="Name" hint="Such as Researcher or Triage engineer.">
            <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
          </Field>
          <Field label="When Nora should use it">
            <Input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
          </Field>
          <Field label="Instructions">
            <Textarea rows={5} value={editing.instructions} onChange={(e) => setEditing({ ...editing, instructions: e.target.value })} />
          </Field>
          <Field label="Model override" hint="Leave as default to inherit Nora's model.">
            <ModelPicker
              groups={MODEL_GROUPS}
              value={editing.model || "anthropic/claude-sonnet-4-6"}
              effort={editing.effort ?? ""}
              onChange={(model) => setEditing({ ...editing, model })}
              onEffortChange={(effort) => setEditing({ ...editing, effort: (effort || null) as Effort | null })}
            />
          </Field>
          <Stack direction="row" gap="md" wrap>
            <Stack grow="wide">
              <Field label="Max rounds" hint="Model turns per task (up to 100).">
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={editing.rounds ?? ""}
                  onChange={(e) => setEditing({ ...editing, rounds: e.target.value ? Number(e.target.value) : null })}
                />
              </Field>
            </Stack>
            <Stack grow="wide">
              <Field label="Max minutes" hint="Stops automatically afterwards.">
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  value={editing.minutes ?? ""}
                  onChange={(e) => setEditing({ ...editing, minutes: e.target.value ? Number(e.target.value) : null })}
                />
              </Field>
            </Stack>
          </Stack>
          <Rows>
            <ToggleRow
              id="tpl-commands"
              label="May run shell commands"
              on={editing.commands}
              onChange={(commands) => setEditing({ ...editing, commands })}
            />
            <ToggleRow
              id="tpl-enabled"
              label="Template enabled"
              on={editing.enabled}
              onChange={(enabled) => setEditing({ ...editing, enabled })}
            />
          </Rows>
        </FormDialog>
      ) : null}
    </Stack>
  );
}

function ToolsSettings() {
  const { preference, savePreference } = useMembrain();
  const [search, setSearch] = useState("");
  const closed = useMemo(() => new Set(preference.closedTools), [preference.closedTools]);

  const grouped = useMemo(() => {
    const map = new Map<string, { id: string; name: string; tools: PluginTool[] }>();
    const q = search.trim().toLowerCase();
    for (const t of pluginTools) {
      if (q && !`${t.name} ${t.about} ${t.pluginName}`.toLowerCase().includes(q)) continue;
      const group = map.get(t.pluginId) ?? { id: t.pluginId, name: t.pluginName, tools: [] };
      group.tools.push(t);
      map.set(t.pluginId, group);
    }
    return [...map.values()];
  }, [search]);

  const toggleOne = (name: string, enabled: boolean) => {
    const next = new Set(closed);
    if (enabled) next.delete(name);
    else next.add(name);
    savePreference({ closedTools: [...next] });
  };

  const togglePlugin = (tools: PluginTool[], enabled: boolean) => {
    const next = new Set(closed);
    for (const t of tools) {
      if (enabled) next.delete(t.name);
      else next.add(t.name);
    }
    savePreference({ closedTools: [...next] });
  };

  return (
    <Stack gap="lg">
      <PageHeader
        title="Plugin tools"
        description="Agents call enabled tools with your permissions and without asking. Turning one off blocks it for Nora and all Niris immediately."
      />
      <Input
        aria-label="Search plugin tools"
        placeholder="Search tools or plugins…"
        startIcon={<Search />}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {grouped.length ? (
        <Stack gap="md">
          {grouped.map((g) => {
            const onCount = g.tools.filter((t) => !closed.has(t.name)).length;
            return (
              <Stack key={g.id} gap="xs">
                <CheckRows label={g.name}>
                  <CheckRow
                    label={`All of ${g.name}`}
                    done={onCount > 0}
                    onDone={(to) => togglePlugin(g.tools, to)}
                    actions={
                      <Text as="span" type="caption">
                        {onCount === g.tools.length ? "All enabled" : `${onCount} of ${g.tools.length}`}
                      </Text>
                    }
                  >
                    <Text as="span" type="body-bold">{g.name}</Text>
                  </CheckRow>
                </CheckRows>
                <Disclosure label={`${g.tools.length} tools`} defaultOpen={!!search.trim() || onCount < g.tools.length}>
                  <CheckRows label={`Tools of ${g.name}`}>
                    {g.tools.map((t) => (
                      <CheckRow
                        key={t.name}
                        whole
                        label={t.name}
                        done={!closed.has(t.name)}
                        onDone={(to) => toggleOne(t.name, to)}
                        actions={t.reads ? <Badge size="sm">Reads</Badge> : <Badge size="sm" tone="warning">Writes</Badge>}
                      >
                        <Stack gap="none">
                          <Text as="code" type="code" wrap="anywhere">{t.name}</Text>
                          <Text as="div" type="caption" wrap="anywhere">{t.about}</Text>
                        </Stack>
                      </CheckRow>
                    ))}
                  </CheckRows>
                </Disclosure>
              </Stack>
            );
          })}
        </Stack>
      ) : (
        <EmptyState size="sm" title="No matching tools" />
      )}
    </Stack>
  );
}

function UsageSettings() {
  const { state } = useMembrain();
  const [period, setPeriod] = useState("7");
  const factor = period === "1" ? 1 / 7 : period === "30" ? 3.8 : period === "90" ? 10.5 : 1;

  const days = useMemo(
    () => (period === "1" ? usageDays.slice(-1) : usageDays),
    [period],
  );
  const scale = (n: number) => Math.round(n * (period === "1" ? 1 : factor));
  const noraTokens = scale(days.reduce((s, d) => s + d.noraInput + d.noraOutput, 0));
  const niriTokens = scale(days.reduce((s, d) => s + d.niriInput + d.niriOutput, 0));
  const requests = scale(days.reduce((s, d) => s + d.requests, 0));
  const cached = scale(days.reduce((s, d) => s + d.cached, 0));

  return (
    <Stack gap="xl">
      <PageHeader
        title="Usage"
        description="Token consumption across Nora and Niris, plus a log of recent plugin calls made with your rights."
        actions={
          <Select
            aria-label="Time window"
            span="md"
            value={period}
            onValueChange={setPeriod}
            options={[
              { value: "1", label: "Today" },
              { value: "7", label: "Last 7 days" },
              { value: "30", label: "Last 30 days" },
              { value: "90", label: "Last 90 days" },
            ]}
          />
        }
      />

      {state === "empty" ? (
        <EmptyState icon={<Activity />} title="No usage recorded" description="Token counts and plugin calls appear here once Nora starts working." />
      ) : (
        <Stack gap="xl">
          <Figures>
            <Figure label="Nora" value={formatCount(noraTokens)} hint="tokens" />
            <Figure label="Niris" value={formatCount(niriTokens)} hint="tokens" />
            <Figure label="Requests" value={formatCount(requests)} hint="model calls" />
            <Figure label="Cached" value={formatCount(cached)} hint="prompt cache hits" />
          </Figures>

          {days.length > 1 ? (
            <Section level={2} title="Daily tokens">
              <BarChart
                label="Tokens per day"
                labels="all"
                bars={days.map((d) => {
                  const total = scale(d.noraInput + d.noraOutput + d.niriInput + d.niriOutput);
                  return { label: d.day, value: total, title: `${d.day}: ${formatCount(total)} tokens` };
                })}
              />
            </Section>
          ) : null}

          <Section level={2} title="By model">
            <Rows>
              {usageByModel.map((m) => (
                <Row
                  key={m.model}
                  title={modelLabel(m.model)}
                  description={`${formatCount(scale(m.input))} read · ${formatCount(scale(m.output))} written · ${scale(m.requests)} requests`}
                />
              ))}
            </Rows>
          </Section>

          <Section level={2} title="Recent plugin calls" description="Actions executed with your workspace permissions.">
            <Rows>
              {recentToolCalls.map((c) => (
                <Row
                  key={c.id}
                  title={<Text as="code" type="code">{c.method}</Text>}
                  badges={c.error ? <Badge size="sm" tone="danger">Failed</Badge> : undefined}
                  description={`${c.by} · ${c.at} · ${c.ms} ms${c.error ? ` · ${c.error}` : ""}`}
                />
              ))}
            </Rows>
          </Section>
        </Stack>
      )}
    </Stack>
  );
}

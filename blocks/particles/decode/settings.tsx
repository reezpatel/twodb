import { Bot, Brain, Ellipsis, FileText, Folder, FolderCog, KeyRound, Laptop, MessageSquareText, Pencil, Plug, Plus, Search, SlidersHorizontal, Trash2, WandSparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Alert, Button, Card, CardContent, Chip, CopyField, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Fact, Facts, Field, FormDialog, Grid, IconButton, Input, ItemCard, Label, PageHeader, Row, Rows, Section, Select, Stack, Switch, Text, Textarea, Tile,
} from "../../src";
import { useMockCall } from "../parts/loaded";
import type { ScreenProps } from "./index";
import { folders, instructions, memory, prompts, servers, skills, spaces, subagents, workers } from "./mock";
import { AgentIcon, ago, date, useMockSave } from "./show";
import type { Shared, Worker } from "./types";

interface SettingsPage {
  id: string;
  name: string;
  about: string;
  icon: ReactNode;
  /** Below it on the card. */
  sum?: string;
  View: (p: ScreenProps) => ReactNode;
}
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export const settingsPages: SettingsPage[] = [
  { id: "you", name: "You", about: "Away mode and notifications", icon: <SlidersHorizontal />, sum: "Only for you", View: YouPage },
  { id: "workers", name: "Workers", about: "Machines on which agents work", icon: <Laptop />, sum: `${many(workers.length, "machine")}, 1 not reachable`, View: WorkersPage },
  { id: "folders", name: "Folders", about: "Their names and spaces", icon: <FolderCog />, sum: many(folders.length, "folder"), View: FoldersPage },
  { id: "instructions", name: "Instructions", about: "What every agent is told", icon: <FileText />, sum: "Changed 4 days ago", View: InstructionsPage },
  { id: "prompts", name: "Prompts", about: "Messages to use again, as /name", icon: <MessageSquareText />, sum: many(prompts.length, "prompt"), View: PromptsPage },
  { id: "skills", name: "Skills", about: "Loaded by agents when they need them", icon: <WandSparkles />, sum: many(skills.length, "skill"), View: SkillsPage },
  { id: "servers", name: "MCP servers", about: "Tools from other programs", icon: <Plug />, sum: `${many(servers.length, "server")}, 1 without a secret`, View: ServersPage },
  { id: "agents", name: "Sub-agents", about: "Agents that another one can start", icon: <Bot />, sum: many(subagents.length, "sub-agent"), View: SubagentsPage },
  { id: "memory", name: "Memory", about: "What agents remember", icon: <Brain />, sum: `${memory.length} entries`, View: MemoryPage },
];

export function SettingsOverview() {
  return (
    <>
      <PageHeader title="Settings" description="All but “You” is shared by the members of the workspace and used on all of their machines." />
      <Grid columns="cards" gap="lg">
        {settingsPages.map((p) => (
          <ItemCard key={p.id} media={<Tile name={p.name} icon={p.icon} />} title={p.name} href={`#/decode/settings/${p.id}`} description={p.about} footer={p.sum} />
        ))}
      </Grid>
    </>
  );
}

function YouPage() {
  const [away, setAway] = useState(false);
  const [told, setTold] = useState(true);
  return (
    <>
      <PageHeader title="You" description="Only for you, in all sessions." />
      <Rows>
        <Row title={<Label htmlFor="away">Away mode</Label>} description="No question waits for you: the first answer is taken, and the agent is told that you did not choose it." actions={<Switch id="away" checked={away} onCheckedChange={setAway} />} />
        <Row title={<Label htmlFor="told">Notifications in this browser</Label>} description="When a session has a question, is done or failed, and you have not looked at it. They have its title, but nothing of the chat." actions={<Switch id="told" checked={told} onCheckedChange={setTold} />} />
      </Rows>
    </>
  );
}

const LinkChip = ({ of: w }: { of: Worker }) => (w.link === "open" ? <Chip readOnly dot size="sm" tone="success">Connected</Chip> : <Chip readOnly dot size="sm">Not reachable</Chip>);
function WorkersPage({ item, dialog, go }: ScreenProps) {
  const w = workers.find((w) => w.id === item);
  if (w) return <WorkerPage of={w} dialog={dialog} go={go} />;
  return (
    <>
      <PageHeader title="Workers" description="A worker is a program on a machine. Agents, terminals and conversations are there, and go on when this window is closed." actions={<Button size="sm" variant="secondary" onClick={() => go({ dialog: "add" })}>Add a machine</Button>} />
      <Grid columns="cards" gap="lg">
        {workers.map((w) => (
          <ItemCard
            key={w.id}
            hatched
            media={<Tile name={w.name} icon={<Laptop />} />}
            title={w.name}
            href={`#/decode/settings/workers?item=${w.id}`}
            description={`${w.system}, ${w.version}`}
            badge={<LinkChip of={w} />}
            footer={
              <>
                <span role="presentation">{many(w.agents.filter((a) => !a.problem).length, "agent")} ready</span>
                <span role="presentation">{w.link === "open" ? (w.commands ? "Runs commands" : "Without commands") : `Seen ${ago(w.seen)}`}</span>
              </>
            }
          />
        ))}
      </Grid>
      {dialog === "add" ? <AddMachine onClose={() => go({ dialog: null })} /> : null}
    </>
  );
}
function WorkerPage({ of: w, dialog, go }: { of: Worker } & Pick<ScreenProps, "dialog" | "go">) {
  const check = useMockCall();
  const close = () => go({ dialog: null });
  return (
    <>
      <PageHeader
        media={<Tile name={w.name} icon={<Laptop />} size="lg" />}
        title={w.name}
        badges={<LinkChip of={w} />}
        description={w.system}
        actions={
          <>
            <Button variant="secondary" onClick={() => go({ dialog: "rename" })}><Pencil /> Rename</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {w.home ? <DropdownMenuItem>Sign out</DropdownMenuItem> : null}
                <DropdownMenuItem variant="destructive" onSelect={() => go({ dialog: "remove" })}><Trash2 /> Remove</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <Stack gap="xl">
        {w.link === "lost" ? <Alert tone="warning" icon title="It cannot be reached" action={{ label: "Try again", onClick: () => {} }}>Seen {ago(w.seen)}. It has to be on, and in the same private network as this device.</Alert> : null}
        <Grid columns="main-side" gap="xl" align="start">
          <Section title="Agents" actions={<Button size="sm" variant="secondary" loading={check.busy} onClick={check.run}>Check again</Button>}>
            <Rows>
              {w.agents.map((a) => (
                <Row key={a.id} media={<AgentIcon id={a.id} />} title={a.name} description={a.problem?.replaceAll("`", "") ?? a.version} actions={a.problem ? <Chip readOnly dot size="sm" tone="warning">Not ready</Chip> : <Chip readOnly dot size="sm" tone="success">Ready</Chip>} />
              ))}
            </Rows>
          </Section>
          <Section title="Details">
            <Facts label="Details">
              <Fact name="Version">{w.version}</Fact>
              <Fact name="Commands">{w.commands ? "Can be run" : "Switched off"}</Fact>
              <Fact name="Signed in">{w.home ? `As ${w.home}` : "Not known"}</Fact>
              <Fact name="Folders">{folders.filter((f) => f.worker === w.id).map((f) => f.name).join(", ") || "None"}</Fact>
            </Facts>
          </Section>
        </Grid>
      </Stack>
      {dialog === "rename" ? <Edit title="Rename the worker" submit="Rename" onClose={close}><Field label="Name"><Input defaultValue={w.name} autoFocus /></Field></Edit> : null}
      {dialog === "remove" ? <Edit title={`Remove ${w.name}?`} submit="Remove" danger onClose={close}><Text variant="muted">It leaves the list with its folders, and no app can connect to it any more. Nothing is deleted on the machine.</Text></Edit> : null}
    </>
  );
}
function AddMachine({ onClose }: { onClose: () => void }) {
  return (
    <FormDialog open onOpenChange={onClose} title="Add a machine" submitLabel="" hideSubmit cancelLabel="Close" onSubmit={() => {}}>
      <Text>On a Mac, install the Decode app and choose “Set up”.</Text>
      <Text>On Linux, start twodb-worker and sign it in with:</Text>
      <CopyField font="mono" label="Command" value="twodb-worker login app.twodb.io" />
      <Text variant="hint">It appears here by itself.</Text>
    </FormDialog>
  );
}

function FoldersPage({ state, dialog, item, go }: ScreenProps) {
  const f = folders.find((f) => f.id === item);
  const close = () => go({ dialog: null, item: null });
  return (
    <>
      <PageHeader title="Folders" description="Where your agents work. A folder is in one space, and its sessions with it. Folders with the same name share their memory." />
      {state === "empty" ? (
        <EmptyState icon={<Folder />} title="No folders yet" description="They are added when you start a session." />
      ) : (
        <Rows>
          {folders.map((f) => (
            <Row
              key={f.id}
              media={<Folder />}
              title={f.name}
              description={`${f.path} on ${f.worker}`}
              actions={
                <>
                  <Select aria-label={`Space of ${f.name}`} size="sm" span="xs" defaultValue={f.space} options={spaces.map((s) => ({ value: s, label: s }))} />
                  <IconButton label={`Rename ${f.name}`} onClick={() => go({ dialog: "rename", item: f.id })}><Pencil /></IconButton>
                  <IconButton label={`Remove ${f.name}`} variant="danger" onClick={() => go({ dialog: "remove", item: f.id })}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      )}
      {f && dialog === "rename" ? <Edit title="Rename the folder" submit="Rename" onClose={close}><Field label="Name"><Input defaultValue={f.name} autoFocus /></Field></Edit> : null}
      {f && dialog === "remove" ? <Edit title={`Remove ${f.name}?`} submit="Remove" danger onClose={close}><Text variant="muted">Only from the list. Its files and sessions stay on the machine.</Text></Edit> : null}
    </>
  );
}

function InstructionsPage() {
  const [text, setText] = useState(instructions);
  const save = useMockSave(() => {});
  return (
    <>
      <PageHeader title="Instructions" description="Every agent gets this at the start of every session, on all machines. What belongs to one project goes into AGENTS.md in its folder." actions={<Button size="sm" disabled={text === instructions} loading={save.busy} onClick={save.run}>Save</Button>} />
      <Stack gap="sm">
        <Textarea aria-label="Instructions" rows={18} value={text} onChange={(e) => setText(e.target.value)} />
        <Text variant="hint">Changed by Reez, 4 days ago</Text>
      </Stack>
    </>
  );
}

interface ListProps<T extends Shared> extends ScreenProps {
  title: string;
  one: string;
  about: string;
  icon: ReactNode;
  items: T[];
  /** The fields of the dialog, below the name. */
  fields: (t: T | undefined) => ReactNode;
  badge?: (t: T) => ReactNode;
  more?: (t: T) => ReactNode;
  /** Without it, it is always used. */
  switches?: boolean;
}
/** What the workspace shares, as cards. A card opens its dialog. */
function ListPage<T extends Shared>({ title, one, about, icon, items, fields, badge, more, switches = true, state, dialog, item, go }: ListProps<T>) {
  const t = items.find((x) => x.id === item);
  const close = () => go({ dialog: null, item: null });
  const all = state === "empty" ? [] : items;
  const add = <Button size="sm" variant="secondary" onClick={() => go({ dialog: "new" })}>New {one}</Button>;
  return (
    <>
      <PageHeader title={title} description={about} actions={all.length ? add : null} />
      {all.length ? (
        <Grid columns="cards" gap="lg">
          {all.map((x) => (
            <ItemCard
              key={x.id}
              media={<Tile name={x.name} icon={icon} />}
              title={x.name}
              href={`${window.location.hash.split("?")[0]}?dialog=edit&item=${x.id}`}
              description={x.about}
              badge={x.enabled ? badge?.(x) : <Chip readOnly dot size="sm">Off</Chip>}
              footer={
                <>
                  <span role="presentation">{x.by}</span>
                  <span role="presentation">{ago(x.at)}</span>
                </>
              }
            >
              {more?.(x)}
            </ItemCard>
          ))}
        </Grid>
      ) : (
        <EmptyState icon={icon} title={`No ${title.toLowerCase()} yet`} action={add} />
      )}
      {dialog === "new" || (dialog === "edit" && t) ? (
        <Edit size="lg" title={t ? `Edit ${t.name}` : `New ${one}`} submit={t ? "Save" : "Create"} onClose={close} onDelete={t && (() => go({ dialog: "delete" }))}>
          <Field label="Name" hint="Small letters, digits and -"><Input defaultValue={t?.name} autoFocus={!t} /></Field>
          {fields(t)}
          {switches ? (
            <Stack direction="row" gap="sm" align="center">
              <Switch id="on" defaultChecked={t?.enabled ?? true} />
              <Label htmlFor="on">Agents can use it</Label>
            </Stack>
          ) : null}
        </Edit>
      ) : null}
      {dialog === "delete" && t ? <Edit title={`Delete “${t.name}”?`} submit="Delete" danger onClose={close}><Text variant="muted">It is gone for all members and on all workers.</Text></Edit> : null}
    </>
  );
}
function PromptsPage(p: ScreenProps) {
  return (
    <ListPage {...p} title="Prompts" one="prompt" about="Messages to use again. Written as /name, with any agent." icon={<MessageSquareText />} items={prompts} switches={false}
      fields={(t) => (
        <>
          <Field label="What it is for"><Input defaultValue={t?.about} /></Field>
          <Field label="Text" hint="$ARGUMENTS is what is typed after the name, $1 to $9 are its words."><Textarea rows={8} defaultValue={t?.text} /></Field>
        </>
      )}
    />
  );
}
function SkillsPage(p: ScreenProps) {
  return (
    <ListPage {...p} title="Skills" one="skill" about="Agents see the name and the description, and load the rest when it fits. Written as /name, it is loaded at once." icon={<WandSparkles />} items={skills}
      fields={(t) => (
        <>
          <Field label="When to use it" hint="The model decides by this."><Textarea rows={2} defaultValue={t?.about} /></Field>
          <Field label="Instructions"><Textarea rows={10} defaultValue={t?.text} /></Field>
          <Field label="Files" hint="They lie beside SKILL.md on every worker."><Button type="button" variant="dashed"><Plus /> Add files</Button></Field>
        </>
      )}
    />
  );
}
function ServersPage(p: ScreenProps) {
  const s = servers.find((s) => s.id === p.item);
  const [kind, setKind] = useState("address");
  return (
    <>
      <ListPage {...p} title="MCP servers" one="server" about="Tools from other programs. A command runs on the worker of the agent; an address is called from there." icon={<Plug />} items={servers}
        badge={(t) => (t.missing.length ? <Chip readOnly dot size="sm" tone="warning">Secret missing</Chip> : null)}
        fields={(t) => {
          const remote = t ? t.about.startsWith("http") : kind === "address";
          return (
            <>
              {t ? null : <Field label="Kind"><Select value={kind} onValueChange={setKind} options={[{ value: "address", label: "An address" }, { value: "command", label: "A command on the worker" }]} /></Field>}
              <Field label={remote ? "Address" : "Command"}><Input defaultValue={t?.about} placeholder={remote ? "https://example.com/mcp" : "npx …"} /></Field>
              <Field label={remote ? "Headers" : "Environment"} hint={`${remote ? "Name: value" : "NAME=value"}, one in each line. \${NAME} stands for a secret.`}><Textarea rows={3} /></Field>
              {t ? <Field label="Secrets"><Button type="button" variant="secondary" onClick={() => p.go({ dialog: "secrets" })}><KeyRound /> {t.missing.length ? `${t.missing.length} without a value` : many(t.secrets.length, "secret")}</Button></Field> : null}
            </>
          );
        }}
      />
      {p.dialog === "secrets" && s ? (
        <Edit title={`Secrets of ${s.name}`} description="They are encrypted and can never be read here again. Only workers get them, to start the server." submit="Save" onClose={() => p.go({ dialog: null, item: null })}>
          {s.secrets.length ? <Rows>{s.secrets.map((n) => <Row key={n} title={n} actions={<IconButton type="button" label={`Delete ${n}`} variant="danger"><Trash2 /></IconButton>} />)}</Rows> : null}
          <Field label="Name"><Input defaultValue={s.missing[0]} placeholder="TOKEN" /></Field>
          <Field label="Value"><Input type="password" autoComplete="off" /></Field>
        </Edit>
      ) : null}
    </>
  );
}
function SubagentsPage(p: ScreenProps) {
  return (
    <ListPage {...p} title="Sub-agents" one="sub-agent" about="Decode’s own agent can hand a task to one of these. It sees only the task, not the conversation." icon={<Bot />} items={subagents}
      fields={(t) => (
        <>
          <Field label="When to use it" hint="The other agent chooses by this."><Input defaultValue={t?.about} /></Field>
          <Field label="Instructions"><Textarea rows={6} defaultValue={t?.text} /></Field>
          <Field label="Model" hint="Empty: that of the agent which starts it."><Input /></Field>
          <Field label="Tools" hint="One in each line. Empty: all tools of the agent which starts it."><Textarea rows={3} /></Field>
        </>
      )}
    />
  );
}

function MemoryPage({ state, dialog, item, go }: ScreenProps) {
  const [find, setFind] = useState("");
  const m = memory.find((m) => m.id === item);
  const close = () => go({ dialog: null, item: null });
  const shown = state === "empty" ? [] : memory.filter((m) => `${m.title} ${m.of}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      <PageHeader title="Memory" description="What agents remember. All agents read what is for everybody; the rest belongs to a folder name or to an agent of a plugin." actions={<Button size="sm" variant="secondary" onClick={() => go({ dialog: "new" })}>New entry</Button>} />
      <Stack gap="md">
        <Input startIcon={<Search />} aria-label="Search in titles" placeholder="Search in titles" value={find} onChange={(e) => setFind(e.target.value)} />
        {shown.length ? (
          <Rows>
            {shown.map((m) => (
              <Row
                key={m.id}
                title={m.title}
                badges={<Chip readOnly size="sm">{m.of}</Chip>}
                description={`${m.by}, ${date(m.at)}`}
                actions={
                  <>
                    <IconButton label={`Edit ${m.title}`} onClick={() => go({ dialog: "edit", item: m.id })}><Pencil /></IconButton>
                    <IconButton label={`Delete ${m.title}`} variant="danger" onClick={() => go({ dialog: "delete", item: m.id })}><Trash2 /></IconButton>
                  </>
                }
              />
            ))}
          </Rows>
        ) : (
          <Card><CardContent><EmptyState size="sm" icon={<Brain />} title={find ? "Nothing fits" : "Nothing is remembered yet"} /></CardContent></Card>
        )}
      </Stack>
      {dialog === "new" || (dialog === "edit" && m) ? (
        <Edit size="lg" title={m ? "Edit entry" : "New entry"} submit="Save" onClose={close}>
          {m ? <Text variant="hint">For: {m.of}</Text> : <Field label="Folder" hint="Its name, such as twodb. Empty: for all agents."><Input /></Field>}
          <Field label="Title" hint="Agents see all titles, and read the rest when they need it."><Input defaultValue={m?.title} /></Field>
          <Field label="Text"><Textarea rows={8} defaultValue={m?.text} /></Field>
        </Edit>
      ) : null}
      {dialog === "delete" && m ? <Edit title={`Delete “${m.title}”?`} submit="Delete" danger onClose={close}><Text variant="muted">No agent remembers it after that.</Text></Edit> : null}
    </>
  );
}

function Edit({ title, description, submit, danger, size, onClose, onDelete, children }: { title: string; description?: string; submit: string; danger?: boolean; size?: "lg"; onClose: () => void; onDelete?: () => void; children: ReactNode }) {
  const save = useMockSave(onClose);
  return (
    <FormDialog open size={size} onOpenChange={onClose} title={title} description={description} submitLabel={submit} submitVariant={danger ? "danger" : "primary"} busy={save.busy} onSubmit={save.run}>
      {children}
      {onDelete ? (
        <Stack direction="row">
          <Button type="button" size="sm" variant="outlineDanger" onClick={onDelete}><Trash2 /> Delete</Button>
        </Stack>
      ) : null}
    </FormDialog>
  );
}

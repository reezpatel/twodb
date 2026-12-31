import { useState } from "react";
import { Alert, Badge, Button, Dialog, DialogContent, DialogHeader, DialogTitle, Field, FormDialog, Input, JsonView, Kbd, OpenRow, OpenRows, SchemaForm, Select, Stack, Text, Textarea } from "../../src";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useToast } from "../parts/toasts";
import { nameOfPart } from "./EditorScreen";
import { Json, Lasts, One } from "./fields";
import { credentials, folders, graphOf, kindsOfCredential, me, problems, projects, spaces, templates, versions, workflows } from "./mock";
import { Count, Tell } from "./StepSettings";
import { wayTo } from "./Shell";
import type { Credential, Project, ScreenProps } from "./types";

/** The dialog that the path names, if it is one of these. Those that add to the canvas are in `EditorScreen`. */
export function Dialogs({ dialog, state, item, go, workflow, project, folder: at }: ScreenProps & { workflow?: string; /** Where new ones go. */ project: string; folder?: string }) {
  const toast = useToast();
  const w = workflows.find((x) => x.id === (workflow ?? item)) ?? workflows[0]!;
  const folder = folders.find((f) => f.id === item)?.name ?? "Phone";
  const chosen = projects.find((p) => p.id === item) ?? projects[0]!;
  const credential = credentials.find((c) => c.id === item) ?? credentials[0]!;
  // In the editor, `item` is the open step, which stays open.
  const close = () => go((workflow && !dialog?.includes("project")) || dialog === "again" || dialog === "go-on" ? { dialog: null } : { dialog: null, item: null });
  const done = () => (close(), toast("This is a mock, nothing was saved."));
  const ends = { close, done };
  const ask = (title: string, description: string, confirmLabel: string, danger = true) => <ConfirmDialog open onOpenChange={close} title={title} description={description} confirmLabel={confirmLabel} tone={danger ? "danger" : "primary"} onConfirm={done} />;
  const name = (title: string, label: string, submitLabel: string, start = "") => (
    <FormDialog open onOpenChange={close} title={title} submitLabel={submitLabel} onSubmit={done}>
      <Field label={label}>
        <Input autoFocus defaultValue={start} />
      </Field>
    </FormDialog>
  );
  switch (dialog) {
    case "new":
      return <NewWorkflow project={project} folder={folders.find((f) => f.id === item)?.id ?? at} {...ends} />;
    case "new-project":
      return <ProjectDialog {...ends} />;
    case "project":
      return <ProjectDialog project={chosen} {...ends} />;
    case "delete-project":
      return ask(`Delete “${chosen.name}”?`, `All its folders and workflows are deleted too, with their versions and runs. The ${chosen.space} space itself stays. This cannot be undone.`, "Delete project");
    case "name":
      return (
        <FormDialog open onOpenChange={close} title="Name and place" submitLabel="Save" onSubmit={done}>
          <Field label="Name">
            <Input autoFocus defaultValue={w.name} />
          </Field>
          <Field label="Description">
            <Textarea rows={2} defaultValue={w.description} />
          </Field>
          <Place project={w.project} folder={w.folder} />
        </FormDialog>
      );
    case "template":
      return name("Save as template", "Name of the template", "Save", w.name);
    case "folder":
      return name("New folder", "Name", "Create");
    case "rename-folder":
      return name("Rename folder", "Name", "Save", folder);
    case "delete-folder":
      return ask(`Delete “${folder}”?`, "Only the folder is deleted. What is in it goes one level up.", "Delete folder");
    case "delete":
      return ask(`Delete “${w.name}”?`, "All its versions and runs are deleted too, and runs that have begun are stopped. This cannot be undone.", "Delete");
    case "address":
      return ask("Make a new address?", "The old one stops working at once. The other service has to be told the new one.", "New address");
    case "again":
      return ask("Run it again?", "Every step is done again with the same start, so what it did before happens a second time.", "Run again", false);
    case "go-on":
      return ask("Go on from the failed step?", "Results of the steps that worked are taken over. The failed step and everything after it are done.", "Go on", false);
    case "delete-credential":
      return ask(`Delete “${credential.name}”?`, credential.usedBy.length ? `It is used by ${credential.usedBy.join(" and ")}. Their steps will fail.` : "No workflow uses it.", "Delete");
    case "new-credential":
      return <CredentialDialog {...ends} />;
    case "credential":
      return <CredentialDialog credential={credential} {...ends} />;
    case "publish":
      return <Publish workflow={w.id} version={w.version} runsAs={w.runsAs} blocked={state === "problems"} go={go} {...ends} />;
    case "versions":
      return <Versions none={!w.version} workflow={w.id} {...ends} />;
    case "rules":
      return <Rules {...ends} />;
    case "input":
      return <RunIt workflow={w.id} {...ends} />;
    case "pin":
      return (
        <FormDialog open size="lg" onOpenChange={close} title="Pinned data of sort" description="Runs of the draft take this instead of doing the step. Published runs never do. All members can see it." submitLabel="Pin" onSubmit={done}>
          <Json label="Data" height="md" value={{ kind: "question", summary: "Asks how to export all boards" }} />
        </FormDialog>
      );
    case "keys":
      return <Keys close={close} />;
    default:
      return null;
  }
}
interface Ends {
  close: () => void;
  done: () => void;
}

/** Where a workflow is. The space follows from the project. */
function Place({ project: first, folder: start }: { project: string; folder?: string }) {
  const [project, setProject] = useState(first);
  const [folder, setFolder] = useState(start ?? "none");
  const space = projects.find((p) => p.id === project)?.space;
  return (
    <>
      <Field label="Project" hint={`Whoever is in the ${space} space sees the workflow and its runs.`}>
        <Select value={project} onValueChange={(p) => (setProject(p), setFolder("none"))} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
      </Field>
      <Field label="Folder">
        <Select value={folder} onValueChange={setFolder} options={[{ value: "none", label: "None" }, ...folders.filter((f) => f.project === project).map((f) => ({ value: f.id, label: wayTo(project, f.id).slice(1).map((c) => c.label).join(" / ") }))]} />
      </Field>
    </>
  );
}

function ProjectDialog({ project: p, close, done }: Ends & { project?: Project }) {
  const [name, setName] = useState(p?.name ?? "");
  const [space, setSpace] = useState(p?.space ?? "");
  return (
    <FormDialog open onOpenChange={close} title={p ? "Name and space" : "New project"} submitLabel={p ? "Save" : "Create"} submitDisabled={!name.trim() || !space} onSubmit={done}>
      <Field label="Name">
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Space" hint="Whoever is in this space sees the project, all its workflows and their runs.">
        <Select value={space} placeholder="Choose a space" onValueChange={setSpace} options={spaces.map((s) => ({ value: s, label: s }))} />
      </Field>
      {p && space !== p.space ? (
        <Alert tone="warning" icon>
          Members of {p.space} who are not in {space} no longer see this project.
        </Alert>
      ) : null}
    </FormDialog>
  );
}

/** It is made where the user is. */
function NewWorkflow({ close, done, project, folder }: Ends & { project: string; folder?: string }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("none");
  return (
    <FormDialog open onOpenChange={close} title="New workflow" description={`In ${wayTo(project, folder).map((c) => c.label).join(" / ")}`} submitLabel="Create" submitDisabled={!name.trim()} onSubmit={done}>
      <Field label="Name">
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Begin with" hint={templates.find((t) => t.value === from)?.about}>
        <Select value={from} onValueChange={setFrom} options={templates.map(({ value, label }) => ({ value, label }))} />
      </Field>
    </FormDialog>
  );
}

function CredentialDialog({ credential: c, close, done }: Ends & { credential?: Credential }) {
  const [kind, setKind] = useState<Credential["kind"]>(c?.kind ?? "bearer");
  return (
    <FormDialog open onOpenChange={close} title={c?.name ?? "New credential"} submitLabel="Save" onSubmit={done}>
      <Field label="Name">
        <Input autoFocus defaultValue={c?.name} />
      </Field>
      <Field label="Kind" hint={kindsOfCredential[kind].about}>
        <Select value={kind} onValueChange={(k) => setKind(k as Credential["kind"])} options={Object.entries(kindsOfCredential).map(([value, k]) => ({ value, label: k.label }))} />
      </Field>
      {kind === "header" ? (
        <Field label="Name of the header">
          <Input defaultValue="X-Api-Key" />
        </Field>
      ) : null}
      {kind === "basic" ? (
        <Field label="User">
          <Input autoComplete="off" />
        </Field>
      ) : null}
      {kind === "plain" ? (
        <Alert tone="warning" icon>
          Everybody who can write the code of a step can read this value.
        </Alert>
      ) : (
        <Field label="Servers that may get it" hint="Such as api.github.com. It is never sent anywhere else.">
          <Input defaultValue={c?.hosts.join(", ")} placeholder="api.example.com" />
        </Field>
      )}
      <Field label={kind === "basic" ? "Password" : "Secret"} hint={c ? (kind === c.kind ? "Leave it empty to keep the old one." : "Enter it again, as something else changed.") : undefined}>
        <Input type="password" autoComplete="new-password" />
      </Field>
    </FormDialog>
  );
}

const CHANGES = [
  { what: "New", tone: "success", name: "check", about: "Approval" },
  { what: "Changed", tone: "info", name: "draft_answer", about: "instructions, skills" },
  { what: "Deleted", tone: "danger", name: "log", about: "Request" },
] as const;
function Publish({ workflow, version, runsAs, blocked, go, close, done }: Ends & { workflow: string; version?: number; runsAs?: string; blocked: boolean; go: ScreenProps["go"] }) {
  const other = runsAs && runsAs !== me ? runsAs : undefined;
  return (
    <FormDialog open size="lg" onOpenChange={close} title={version ? `Publish version ${version + 1}` : "Publish"} submitLabel="Publish" submitDisabled={blocked} onSubmit={done}>
      {blocked ? (
        <Alert tone="danger" icon title="This has to be solved first">
          {problems.filter((p) => p.stops).map((p) => (
            <Stack key={p.text} direction="row" gap="xs" align="center" wrap>
              <Button type="button" variant="link" size="xs" onClick={() => go({ dialog: null, item: p.step, tab: null })}>
                {nameOfPart(graphOf(workflow), p)}
              </Button>
              <Text as="span">{p.text}</Text>
            </Stack>
          ))}
        </Alert>
      ) : null}
      <Alert tone={other ? "warning" : "info"} icon title="From now on it runs with your access">
        {other ? `Until now it had the access of ${other}, who gets a notice. ` : ""}It can do what you can do, and see what you can see. All members can look at its runs with all their data.
      </Alert>
      <Field label="What changes" role="group" aria-label="What changes">
        <Stack gap="xs">
          {CHANGES.map((c) => (
            <Stack key={c.name} direction="row" gap="sm" align="center" wrap>
              <Badge size="sm" tone={c.tone}>
                {c.what}
              </Badge>
              <Text as="span">{c.name}</Text>
              <Text as="span" type="caption">
                {c.about}
              </Text>
            </Stack>
          ))}
        </Stack>
      </Field>
      <Field label="Note" hint="Optional. It is shown in the list of versions.">
        <Textarea rows={2} />
      </Field>
    </FormDialog>
  );
}

function Versions({ none, workflow, close, done }: Ends & { none: boolean; workflow: string }) {
  const [chosen, setChosen] = useState<number>();
  return (
    <FormDialog open size="lg" onOpenChange={close} title="Versions" description="Bringing one back changes the draft. It has to be published again." submitLabel={chosen ? `Bring back version ${chosen}` : "Bring back"} submitDisabled={!chosen} onSubmit={done}>
      {none ? (
        <Text type="body-muted">It was never published.</Text>
      ) : (
        <OpenRows label="Versions">
          {versions.map((v, i) => (
            <OpenRow key={v.number} title={`Version ${v.number}`} description={[v.by, v.note].filter(Boolean).join(" · ")} time={v.at} active={v.number === chosen} actions={i ? undefined : <Badge size="sm" tone="success">Published</Badge>} onOpen={() => setChosen(v.number)} />
          ))}
        </OpenRows>
      )}
      {chosen ? <JsonView label={`Version ${chosen}`} height="limited" levels={2} value={{ steps: Object.fromEntries(graphOf(workflow).steps.map((s) => [s.name, s.does])) }} /> : null}
    </FormDialog>
  );
}

function Rules({ close, done }: Ends) {
  const [machine, setMachine] = useState("divine");
  const [chat, setChat] = useState("Support");
  return (
    <FormDialog open size="lg" onOpenChange={close} title="Settings of this workflow" description="They count as soon as it is published." submitLabel="Done" onSubmit={done}>
      <One label="Machine" what="machine" optional value={machine} onChange={setMachine} hint="For code and commands, unless a step has its own." />
      <Lasts label="Wait for a machine that is offline" count={1} hint="At most 7 days. Then the step fails." />
      <Count label="Runs at the same time" value={3} least={1} most={20} />
      <Field label="If there are more">
        <Select defaultValue="wait" options={[{ value: "wait", label: "They wait in line" }, { value: "leave_out", label: "They are left out" }]} />
      </Field>
      <Lasts label="Time limit of a run" count={7} unit="d" hint="Waiting counts too. At most 90 days." />
      <Count label="Keep runs for" value={30} least={1} most={365} hint="Days." />
      <Tell label="Who gets a notice if a run fails" on={[me]} />
      <One label="Chat for failed runs" what="chat" optional value={chat} onChange={setChat} hint="A message in Cord." />
    </FormDialog>
  );
}

function RunIt({ workflow, close, done }: Ends & { workflow: string }) {
  const [value, setValue] = useState<unknown>({ deploy: false });
  return (
    <FormDialog open size="lg" onOpenChange={close} title="Run the draft" description="It really does everything, with your access. Only you see this run." submitLabel="Run" onSubmit={done}>
      {workflow === "release-check" ? (
        <SchemaForm schema={{ type: "object", required: ["deploy"], properties: { tag: { type: "string", title: "Tag", description: "Only this release" }, deploy: { type: "boolean", title: "Deploy", description: "Roll it out too" } } }} value={value} onChange={setValue} />
      ) : (
        <Json label="What started it" height="md" value={{ message: { from: "mira@northwind.example", subject: "Export of all boards" } }} hint="JSON. Steps read it as {{ trigger }}. It can be empty." />
      )}
    </FormDialog>
  );
}

const KEYS: [string, [string, string][]][] = [
  ["Anywhere", [["C", "New workflow"], ["G P", "Projects"], ["G R", "Runs"], ["G A", "Approvals"], ["?", "These keys"]]],
  ["In the editor", [["A", "Add a step"], ["Ctrl Z", "Undo"], ["Ctrl Shift Z", "Do it again"], ["Ctrl Enter", "Run the draft"], ["Ctrl C", "Copy the selected steps"], ["Ctrl V", "Paste them, also in another workflow"], ["Del", "Delete the selected step"], ["Esc", "Close the settings"]]],
];
function Keys({ close }: Pick<Ends, "close">) {
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Keys</DialogTitle>
        </DialogHeader>
        {KEYS.map(([title, keys]) => (
          <Stack key={title} gap="sm">
            <Text type="body-bold">{title}</Text>
            {keys.map(([key, what]) => (
              <Stack key={key} direction="row" gap="xs" align="center">
                <Text grow>{what}</Text>
                {key.split(" ").map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </Stack>
            ))}
          </Stack>
        ))}
      </DialogContent>
    </Dialog>
  );
}


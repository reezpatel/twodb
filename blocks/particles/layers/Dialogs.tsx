import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, CheckRow, CheckRows, CopyField, Field, FormDialog, IconButton, Input, Select, SidebarTabs, Spacer, Stack, Switch, Text, Textarea } from "../../src";
import { ModelPicker } from "../../compound/model-picker";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useToast } from "../parts/toasts";
import { boards, choices, diagrams, links, models } from "./mock";
import type { ScreenProps } from "./types";

/** The dialog that the path names, if it is one of these. */
export function Dialogs({ dialog, board, go }: ScreenProps & { board?: string }) {
  const toast = useToast();
  const name = boards.find((b) => b.id === board)?.name ?? "Shop platform";
  const close = () => go({ dialog: null });
  const done = () => (close(), toast("This is a mock, nothing was saved."));
  if (dialog === "new" || dialog === "rename")
    return (
      <FormDialog open onOpenChange={close} title={dialog === "new" ? "New board" : "Rename the board"} submitLabel={dialog === "new" ? "Create" : "Rename"} onSubmit={done}>
        <Field label="Name">
          <Input autoFocus defaultValue={dialog === "rename" ? name : ""} />
        </Field>
      </FormDialog>
    );
  if (dialog === "delete")
    return (
      <ConfirmDialog open onOpenChange={close} title={`Delete “${name}”?`} description="All its diagrams, texts and comments are gone for good. To only put it away, archive it." confirmLabel="Delete" tone="danger" onConfirm={done} />
    );
  if (dialog === "clear")
    return (
      <ConfirmDialog open onOpenChange={close} title="Forget this conversation?" description="It is removed for everybody. The diagrams and comments stay." confirmLabel="Forget" tone="danger" onConfirm={done} />
    );
  if (dialog === "spaces") return <Spaces close={close} done={done} />;
  if (dialog === "share") return <Share close={close} done={done} />;
  if (dialog === "export") return <Export close={close} done={done} />;
  if (dialog === "agent") return <Agent name={name} close={close} done={done} />;
  return null;
}
type Ends = { close: () => void; done: () => void };

function Spaces({ close, done }: Ends) {
  const [on, setOn] = useState(["Work"]);
  return (
    <FormDialog open onOpenChange={close} title="Spaces" description="The board is listed in all of them." submitLabel="Save" submitDisabled={!on.length} onSubmit={done}>
      <CheckRows label="Spaces">
        {["Work", "Home", "Side projects"].map((s) => (
          <CheckRow key={s} label={s} done={on.includes(s)} onDone={(yes) => setOn(yes ? [...on, s] : on.filter((x) => x !== s))} whole>
            {s}
          </CheckRow>
        ))}
      </CheckRows>
    </FormDialog>
  );
}

function Share({ close, done }: Ends) {
  return (
    <FormDialog open onOpenChange={close} title="Share with a link" description="Whoever has the link sees this board without an account. They see no comments, chat or names, and cannot change anything." submitLabel="Make a link" cancelLabel="Close" onSubmit={done}>
      <Alert tone="success" title="Copy it now, it is shown only once">
        <CopyField label="Link" value="https://app.twodb.io/layers/shared#4f9a.kV2c81xQm7" />
      </Alert>
      <Stack direction="row" gap="sm" wrap>
        <Stack grow="wide">
          <Field label="For whom">
            <Input placeholder="Only members see this" />
          </Field>
        </Stack>
        <Field label="Ends">
          <Select aria-label="Ends" defaultValue="30" options={[{ value: "7", label: "In a week" }, { value: "30", label: "In 30 days" }, { value: "", label: "Never" }]} />
        </Field>
      </Stack>
      <Stack gap="xs">
        {links.map((l) => (
          <Stack key={l.id} direction="row" gap="sm" align="center">
            <Text grow truncate>
              {l.name}
            </Text>
            <Text variant="caption">
              {l.by}, {l.ends}
            </Text>
            <IconButton label={`Remove the link ${l.name}`} onClick={done}>
              <Trash2 />
            </IconButton>
          </Stack>
        ))}
      </Stack>
      <Stack direction="row" gap="sm" align="center">
        <Switch id="allowed" defaultChecked />
        <label htmlFor="allowed">
          <Text>Links are allowed in this workspace</Text>
        </label>
        <Spacer />
      </Stack>
    </FormDialog>
  );
}

function Export({ close, done }: Ends) {
  const [kind, setKind] = useState("png");
  return (
    <FormDialog open onOpenChange={close} title="Export" submitLabel={kind === "pdf" ? "Print or save" : "Download"} onSubmit={done}>
      <Field label="What">
        <Select aria-label="What" defaultValue="all" options={[{ value: "all", label: "The whole board" }, ...diagrams.map((d) => ({ value: d.id, label: d.title }))]} />
      </Field>
      <Field label="As" hint={kind === "pdf" ? "The print view of the browser opens. Choose “Save as PDF” there." : undefined}>
        <Select aria-label="As" value={kind} onValueChange={setKind} options={[{ value: "png", label: "PNG, a picture" }, { value: "svg", label: "SVG, sharp at any size" }, { value: "pdf", label: "PDF, a page for each diagram" }, { value: "markdown", label: "Markdown, only the texts" }, { value: "json", label: "JSON, the data" }]} />
      </Field>
    </FormDialog>
  );
}

type Section = "general" | "skills" | "servers" | "tools";
/** For all boards, or for one, which takes from all boards what it does not set itself. */
function Agent({ name, close, done }: Ends & { name: string }) {
  const [level, setLevel] = useState("workspace");
  const [section, setSection] = useState<Section>("general");
  const [model, setModel] = useState("claude/claude-sonnet-5");
  const [effort, setEffort] = useState("medium");
  const [off, setOff] = useState<string[]>([]);
  const own = level === "board";
  const count = (s: Exclude<Section, "general">) => `${choices[s].filter(([n]) => !off.includes(`${s} ${n}`)).length}/${choices[s].length}`;
  return (
    <FormDialog open onOpenChange={close} size="lg" title="The agent" description="It draws on your boards. What a board does not set, it takes from all boards." submitLabel="Save" onSubmit={done}>
      <Field label="Set up for">
        <Select aria-label="Set up for" value={level} onValueChange={setLevel} options={[{ value: "workspace", label: "All boards of the workspace" }, { value: "board", label: `Only “${name}”` }]} />
      </Field>
      <SidebarTabs
        label="Settings of the agent"
        value={section}
        onChange={(v) => setSection(v as Section)}
        tabs={[
          { value: "general", label: "General" },
          { value: "skills", label: "Skills", badge: count("skills") },
          { value: "servers", label: "MCP servers", badge: count("servers") },
          { value: "tools", label: "Tools", badge: count("tools") },
        ]}
      />
      {section === "general" ? (
        <>
          <Field label="Model">
            <ModelPicker label="Model" groups={models} value={model} onChange={setModel} effort={effort} onEffortChange={setEffort} />
          </Field>
          <Field label="Instructions" hint={own ? "Left empty, those for all boards count." : "What it should keep to, such as names, language or style."}>
            <Textarea aria-label="Instructions" height="content" minLines={4} maxLines={10} defaultValue={own ? "" : "Name systems as the team does. Keep labels short."} />
          </Field>
        </>
      ) : (
        <Stack gap="xs">
          <CheckRows label={section}>
            {choices[section].map(([n, about]) => {
              const key = `${section} ${n}`;
              return (
                <CheckRow key={key} label={n} done={!off.includes(key)} onDone={(on) => setOff(on ? off.filter((x) => x !== key) : [...off, key])} whole>
                  <Stack>
                    <Text>{n}</Text>
                    <Text variant="caption">{about}</Text>
                  </Stack>
                </CheckRow>
              );
            })}
          </CheckRows>
          {section === "tools" ? null : <Text variant="hint">They are made in the settings of Decode. There, choose “Layers” for one that only this agent gets.</Text>}
        </Stack>
      )}
    </FormDialog>
  );
}

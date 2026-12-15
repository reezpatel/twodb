import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ArrowLeft, Bot, Braces, GitBranch, Play, Save, Send, Unplug, Workflow as WorkflowIcon } from "lucide-react";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { IconButton } from "../ui/icon-button/icon-button";
import { Stack } from "../ui/layout/layout";
import { Select } from "../design-elements/atoms/select/select";
import { Sidebar } from "../compounds/sidebar";
import type { WorkflowNodeKind } from "./workflow-types";

/* ---------- Editor toolbar ---------- */

export interface WorkflowEditorToolbarProps {
  name: string;
  onNameChange: (name: string) => void;
  spaces: { id: string; name: string }[];
  spaceId: string;
  onSpaceChange: (id: string) => void;
  draftVersion: number;
  publishedVersion: number | null;
  busy?: boolean;
  onBack: () => void;
  onSave: () => void;
  onPublish: () => void;
  onRun: () => void;
  /** Name/space are shown but not editable and the Save / Publish / Run actions are hidden (history view). */
  readOnly?: boolean;
}

function WorkflowEditorToolbar({
  name,
  onNameChange,
  spaces,
  spaceId,
  onSpaceChange,
  draftVersion,
  publishedVersion,
  busy,
  onBack,
  onSave,
  onPublish,
  onRun,
  readOnly = false,
}: WorkflowEditorToolbarProps) {
  return (
    <Stack as="header" direction="row" gap="md" align="center" divider="bottom" padding="md" className="min-h-16">
      <IconButton label="Back" onClick={onBack}>
        <ArrowLeft />
      </IconButton>
      <Input
        appearance="bare"
        size="lg"
        span="md"
        className="font-semibold"
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        readOnly={readOnly}
        aria-label="Workflow name"
      />
      <div className="w-40">
        <Select size="sm" aria-label="Space" disabled={readOnly} value={spaceId} onValueChange={onSpaceChange} options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
      </div>
      <Badge>
        Draft v{draftVersion}
        {publishedVersion ? ` · Published v${publishedVersion}` : ""}
      </Badge>
      {readOnly ? null : (
        <Stack direction="row" gap="sm" className="ml-auto">
          <Button variant="secondary" disabled={busy} onClick={onSave}>
            <Save /> Save
          </Button>
          <Button variant="secondary" onClick={onPublish}>
            <Send /> Publish
          </Button>
          <Button onClick={onRun}>
            <Play /> Run
          </Button>
        </Stack>
      )}
    </Stack>
  );
}

/* ---------- "Add step" palette ---------- */

const STEP_TYPES: { type: Exclude<WorkflowNodeKind, "trigger">; label: string; icon: typeof Braces }[] = [
  { type: "script", label: "Script", icon: Braces },
  { type: "agent", label: "Agent", icon: Bot },
  { type: "connector", label: "Connector", icon: Unplug },
  { type: "subworkflow", label: "Subworkflow", icon: GitBranch },
  { type: "output", label: "Output", icon: WorkflowIcon },
];

/** MIME type carried by a palette drag; the canvas reads it on drop. */
const STEP_DRAG_TYPE = "application/x-workflow-step";

/** Palette of step types. Drag one onto the canvas to place it; `onAdd` additionally enables click-to-add. */
function WorkflowStepPalette({ onAdd }: { onAdd?: (type: Exclude<WorkflowNodeKind, "trigger">) => void }) {
  return (
    <Sidebar
      title="Add step"
      defaultWidth={160}
      minWidth={160}
      maxWidth={240}
      items={STEP_TYPES.map(({ type, label, icon: Icon }) => ({
        id: type,
        label,
        icon: <Icon />,
        onSelect: onAdd ? () => onAdd(type) : undefined,
        rowProps: {
          draggable: true,
          title: `Drag ${label} onto the canvas`,
          className: "cursor-grab active:cursor-grabbing",
          onDragStart: (event: React.DragEvent) => {
            event.dataTransfer.setData(STEP_DRAG_TYPE, type);
            event.dataTransfer.effectAllowed = "copy";
          },
        },
      }))}
      footer={<p className="px-1 text-xs leading-5 text-ink-muted">Drag a step onto the canvas, then drag between handles to connect steps. Select a step to configure it.</p>}
    />
  );
}

/* ---------- Side panel + error banner ---------- */

const sidePanelVariants = cva("shrink-0 overflow-y-auto border-l border-outline bg-paper", {
  variants: { width: { md: "w-80", lg: "w-[30rem]" } },
  defaultVariants: { width: "md" },
});

function WorkflowSidePanel({ width, ...props }: React.ComponentProps<"aside"> & VariantProps<typeof sidePanelVariants>) {
  return <aside className={sidePanelVariants({ width })} {...props} />;
}

function WorkflowErrorBar({ children }: { children: React.ReactNode }) {
  return (
    <Alert tone="danger" className="rounded-none border-x-0">
      {children}
    </Alert>
  );
}

export { STEP_DRAG_TYPE, WorkflowEditorToolbar, WorkflowStepPalette, WorkflowSidePanel, WorkflowErrorBar };

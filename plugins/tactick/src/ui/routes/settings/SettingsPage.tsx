import { Navigate, useNavigate, useParams } from "react-router";
import { Sidebar, SidebarRow } from "@twodb/blocks";
import { GeneralSettings } from "./GeneralSettings";
import { LabelsSettings, FieldsSettings } from "./LabelsFieldsSettings";
import { StatusesSettings, TypesSettings } from "./WorkflowSettings";
import { TodoGeneralSettings } from "./TodoGeneralSettings";
import { useBoardCtx } from "../../lib/board-context";

const SECTIONS = [
  ["general", "General", GeneralSettings],
  [
    "workflow",
    "Workflow",
    () => (
      <>
        <StatusesSettings />
        <TypesSettings />
      </>
    ),
  ],
  ["labels", "Labels", LabelsSettings],
  ["fields", "Custom fields", FieldsSettings],
] as const;

export function SettingsPage() {
  const { board } = useBoardCtx();
  const { section } = useParams();
  const nav = useNavigate();
  if (board.mode === "todo") return <div className="mx-auto w-full max-w-2xl px-6 py-6"><TodoGeneralSettings /></div>;
  const current = SECTIONS.find(([id]) => id === section);
  if (!section) return <Navigate to="general" replace />;
  if (!current) return <Navigate to="../general" replace />;
  const Body = current[2];
  return (
    <div className="mx-auto flex w-full max-w-5xl gap-8 px-6 py-6">
      <Sidebar title="Board settings" defaultWidth={192} minWidth={192} maxWidth={192} resizable={false} className="self-start border-r-0 bg-transparent">
        {SECTIONS.map(([id, label]) => (
          <SidebarRow key={id} label={label} active={id === section} onSelect={() => nav(`../${id}`, { relative: "path" })} />
        ))}
      </Sidebar>
      <div className="min-w-0 flex-1">
        <Body />
      </div>
    </div>
  );
}

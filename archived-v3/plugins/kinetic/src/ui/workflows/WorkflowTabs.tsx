import { History, Workflow as WorkflowIcon } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@twodb/blocks";
import { paths } from "../lib/routes";

/** Editor | Executions switcher shown under every workflow toolbar; the active tab lives in the URL. */
export function WorkflowTabs({ workflowId, active, navigate }: { workflowId: string; active: "editor" | "executions"; navigate: (path: string) => void }) {
  return (
    <Tabs value={active} onValueChange={(tab) => navigate(tab === "executions" ? paths.executions(workflowId) : paths.editor(workflowId))} className="shrink-0 px-4">
      <TabsList variant="line" size="sm">
        <TabsTrigger value="editor">
          <WorkflowIcon /> Editor
        </TabsTrigger>
        <TabsTrigger value="executions">
          <History /> Executions
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

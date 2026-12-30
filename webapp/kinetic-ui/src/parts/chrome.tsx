import { Stack, Tabs } from "@twodb/blocks";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import type { ProjectInfo } from "../api/kinetic.ts";
import { workflowPath } from "../lib/projects.ts";

export type FrameDialog = { add: { project?: string; folder?: string | null } } | "new project" | { change: ProjectInfo } | { remove: ProjectInfo };
/** What the frame around all pages gives them. It stays when the page changes. */
interface Chrome {
  /** At the right of the header. */
  actions: HTMLElement | null;
  /** Beside the page and its header, from the top to the bottom. */
  aside: HTMLElement | null;
  /** Of a workflow that is not in the lists, as its space is not selected. */
  setName: (name: string) => void;
  ask: (dialog: FrameDialog) => void;
}
export const ChromeContext = createContext<Chrome>({ actions: null, aside: null, setName: () => {}, ask: () => {} });
export const useAsk = () => useContext(ChromeContext).ask;

export function HeaderActions({ children }: { children: ReactNode }) {
  const { actions } = useContext(ChromeContext);
  return actions ? createPortal(children, actions) : null;
}
export function Aside({ children }: { children: ReactNode }) {
  const { aside } = useContext(ChromeContext);
  return aside ? createPortal(children, aside) : null;
}
export function useName(name: string | undefined) {
  const { setName } = useContext(ChromeContext);
  useEffect(() => void (name && setName(name)), [name, setName]);
}

/** Below the header of a workflow: its two sides, and a word about what is shown. */
export function WorkflowBar({ workflow, active, children }: { workflow: string; active: "editor" | "runs"; children?: ReactNode }) {
  const navigate = useNavigate();
  const path = workflowPath(workflow);
  return (
    <Stack direction="row" gap="md" align="center" inset="bar" divider="bottom">
      {/* The tabs are as wide as their place, which here is only what they need. */}
      <div className="shrink-0">
        <Tabs variant="segment" label="This workflow" value={active} onValueChange={(to) => void navigate(to === "runs" ? `${path}/runs` : path)} items={[{ value: "editor", label: "Editor" }, { value: "runs", label: "Runs" }]} />
      </div>
      <Stack direction="row" gap="sm" align="center" justify="end" grow>
        {children}
      </Stack>
    </Stack>
  );
}

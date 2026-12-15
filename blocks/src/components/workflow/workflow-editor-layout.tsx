import * as React from "react";

export interface WorkflowCanvasLayoutProps {
  toolbar: React.ReactNode;
  /** View switcher (e.g. Editor | Executions) between the toolbar and the body. */
  tabs?: React.ReactNode;
  banner?: React.ReactNode;
  left?: React.ReactNode;
  right?: React.ReactNode;
  /** The canvas (e.g. `<ReactFlow>`). */
  children: React.ReactNode;
  onCanvasClick?: React.MouseEventHandler;
}

/** Toolbar over (left rail | canvas | right panel). */
function WorkflowCanvasLayout({ toolbar, tabs, banner, left, right, children, onCanvasClick }: WorkflowCanvasLayoutProps) {
  return (
    <div data-slot="workflow-canvas-layout" className="flex h-full min-h-0 flex-col bg-paper text-ink">
      {toolbar}
      {tabs}
      {banner}
      <div className="flex min-h-0 flex-1">
        {left}
        <main className="min-w-0 flex-1" onClick={onCanvasClick}>
          {children}
        </main>
        {right}
      </div>
    </div>
  );
}

export { WorkflowCanvasLayout };

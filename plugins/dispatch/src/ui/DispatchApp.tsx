import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { useState } from "react";
import { DispatchProvider, joinBasePath, useSharedDispatch } from "./lib/dispatch-context.js";
import { AddRunnerDialog } from "./components/AddRunnerDialog.js";
import { DispatchShell } from "./components/DispatchShell.js";
import { OverviewView } from "./routes/overview/OverviewView.js";
import { RunnersView } from "./routes/runners/RunnersView.js";
import { JobsView } from "./routes/jobs/JobsView.js";
import { JobDetailView } from "./routes/jobs/JobDetailView.js";
import { EnrollTokensView } from "./routes/enroll/EnrollTokensView.js";

type DispatchRoute = { name: "overview" } | { name: "runners"; nameFilter?: string } | { name: "jobs" } | { name: "job"; id: string } | { name: "enroll" };

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The host owns history and the router; this only maps its relative path. */
export function parseDispatchRoute(routePath = "/"): DispatchRoute {
  const pathOnly = routePath.split(/[?#]/, 1)[0] || "/";
  const segments = pathOnly.split("/").filter(Boolean);
  if (!segments.length) return { name: "overview" };
  if (segments[0] === "runners") return { name: "runners", nameFilter: segments[1] ? decodeSegment(segments[1]) : undefined };
  if (segments[0] === "jobs") return segments[1] ? { name: "job", id: decodeSegment(segments[1]) } : { name: "jobs" };
  if (segments[0] === "enroll") return { name: "enroll" };
  return { name: "overview" };
}

export function DispatchApp({ context }: { context: ConsolePluginContext }) {
  return (
    <DispatchProvider host={context}>
      <DispatchLayout route={parseDispatchRoute(context.routePath)} />
    </DispatchProvider>
  );
}

function DispatchLayout({ route }: { route: DispatchRoute }) {
  const { runners, navigate } = useSharedDispatch();
  const [addOpen, setAddOpen] = useState(false);
  const activeId = route.name === "job" ? "jobs" : route.name === "runners" && route.nameFilter ? `runners:${route.nameFilter}` : route.name;
  const title =
    route.name === "overview"
      ? "Overview"
      : route.name === "runners"
        ? route.nameFilter || "Runners"
        : route.name === "job"
          ? "Job"
          : route.name === "jobs"
            ? "Jobs"
            : "Enrollment keys";
  return (
    <div className="dispatch-plugin">
      <DispatchShell
        runners={runners.runners}
        activeId={activeId}
        title={title}
        onAddRunner={() => setAddOpen(true)}
        onSelect={(id) => {
          const [page, name] = id.split(":");
          navigate(page === "overview" ? "/" : name ? `/${page}/${encodeURIComponent(name)}` : `/${page}`);
        }}
      >
        {route.name === "overview" ? <OverviewView onAddRunner={() => setAddOpen(true)} /> : null}
        {route.name === "runners" ? <RunnersView name={route.nameFilter} /> : null}
        {route.name === "jobs" ? <JobsView /> : null}
        {route.name === "job" ? <JobDetailView key={route.id} id={route.id} /> : null}
        {route.name === "enroll" ? <EnrollTokensView /> : null}
      </DispatchShell>
      {addOpen ? <AddRunnerDialog onClose={() => setAddOpen(false)} onCreate={runners.create} /> : null}
    </div>
  );
}

export { joinBasePath };

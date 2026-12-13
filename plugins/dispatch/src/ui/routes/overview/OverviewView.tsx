import { Activity, AlertTriangle, CheckCircle2, KeyRound, Play, Plus, Server, Terminal } from "lucide-react";
import {
  Alert,
  Button,
  CapacityNote,
  DispatchPanel,
  Grid,
  HeroCard,
  QuickActions,
  RecentList,
  RunnerHealth,
  Stack,
  SummaryCard,
  type BadgeTone,
} from "@twodb/blocks";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { formatRelative } from "../../lib/format.js";

/** "38s", "4m 03s", "1h 12m". */
function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${String(sec % 60).padStart(2, "0")}s`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

const jobTone = (status: string): BadgeTone =>
  status === "running" ? "info" : status === "completed" ? "success" : status === "failed" ? "danger" : "neutral";

export function OverviewView({ onAddRunner }: { onAddRunner: () => void }) {
  const { runners, jobs, navigate } = useSharedDispatch();
  const online = runners.runners.filter((runner) => runner.status === "online").length;
  const activeJobs = jobs.jobs.filter((job) => job.status === "running").length;
  const DAY = 24 * 60 * 60 * 1000;
  const lastDay = jobs.jobs.filter((job) => Date.now() - new Date(job.startedAt).getTime() < DAY);
  const failed = lastDay.filter((job) => job.status === "failed").length;
  const finished = lastDay.filter((job) => job.status === "completed" || job.status === "failed");
  const successRate = finished.length ? `${Math.round((finished.filter((job) => job.status === "completed").length / finished.length) * 100)}%` : "—";
  const recent = jobs.jobs.slice(0, 5).map((job) => ({
    id: job.id,
    title: job.command,
    subtitle: formatRelative(job.startedAt),
    statusLabel: job.status,
    statusTone: jobTone(job.status),
    runner: job.runnerName ?? job.runnerId,
    duration: job.endedAt ? formatDuration(new Date(job.endedAt).getTime() - new Date(job.startedAt).getTime()) : undefined,
  }));
  const health = runners.runners.map((runner) => ({
    id: runner.name,
    name: runner.name,
    status: runner.status,
    lastSeen: runner.lastSeenAt ? formatRelative(runner.lastSeenAt) : "Never connected",
  }));

  return (
    <Stack gap="xl" as="section" aria-label="Overview">
      <HeroCard
        title="Your infrastructure, ready to dispatch."
        description="Run commands on connected machines, follow job output, and keep work moving from one workspace."
        actions={
          <>
            <Button size="sm" onClick={() => navigate("/jobs")}>
              <Play /> Run a job
            </Button>
            <Button size="sm" variant="secondary" onClick={onAddRunner}>
              <Plus /> Add runner
            </Button>
          </>
        }
      />
      {runners.error || jobs.error ? <Alert tone="danger">{runners.error || jobs.error}</Alert> : null}
      <Grid columns={4} className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          icon={<Server />}
          label="Runners online"
          value={online}
          detail={`${runners.runners.length} registered`}
          tone="success"
          onClick={() => navigate("/runners")}
        />
        <SummaryCard
          icon={<Activity />}
          label="Active jobs"
          value={activeJobs}
          detail={`${jobs.jobs.length} in recent history`}
          tone="info"
          onClick={() => navigate("/jobs")}
        />
        <SummaryCard
          icon={<AlertTriangle />}
          label="Failed (24h)"
          value={failed}
          detail={`of ${lastDay.length} job${lastDay.length === 1 ? "" : "s"}`}
          tone={failed ? "danger" : "neutral"}
          onClick={() => navigate("/jobs")}
        />
        <SummaryCard icon={<CheckCircle2 />} label="Success rate" value={successRate} detail="last 24 hours" tone="success" onClick={() => navigate("/jobs")} />
      </Grid>
      <Grid columns="split" align="start" className="md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <DispatchPanel
          title="Recent jobs"
          description="Latest activity across your runners."
          action={
            <Button size="sm" variant="ghost" onClick={() => navigate("/jobs")}>
              View all
            </Button>
          }
        >
          <RecentList
            items={recent}
            onOpen={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)}
            emptyTitle="No jobs yet"
            emptyText="Start a command on an online runner and watch its output here."
            emptyAction={
              <Button size="sm" variant="secondary" onClick={() => navigate("/jobs")}>
                <Terminal /> Create your first job
              </Button>
            }
          />
        </DispatchPanel>
        <Stack gap="lg">
          <DispatchPanel
            title="Runners"
            description="Live status of your machines."
            action={
              <Button size="sm" variant="ghost" onClick={() => navigate("/runners")}>
                Manage
              </Button>
            }
          >
            <RunnerHealth runners={health} onOpen={(name) => navigate(`/runners/${encodeURIComponent(name)}`)} />
            <CapacityNote ok={online > 0}>
              {online ? `${online} runner${online === 1 ? "" : "s"} ready to accept work` : "No runners online — connect a machine to get started"}
            </CapacityNote>
          </DispatchPanel>
          <DispatchPanel title="Quick actions" description="Common setup and execution tasks.">
            <QuickActions
              actions={[
                { id: "runner", icon: <Plus />, title: "Connect a machine", description: "Create a once-only runner key", onClick: onAddRunner },
                { id: "fleet", icon: <KeyRound />, title: "Enroll a fleet", description: "Issue a reusable bootstrap key", onClick: () => navigate("/enroll") },
              ]}
            />
          </DispatchPanel>
        </Stack>
      </Grid>
    </Stack>
  );
}

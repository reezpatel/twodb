import { Activity, KeyRound, Play, Plus, Server, Terminal } from "lucide-react";
import { Alert, Button, CapacityNote, DispatchPanel, Grid, HeroCard, QuickActions, RecentList, Stack, SummaryCard, type BadgeTone } from "@twodb/blocks";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { formatRelative } from "../../lib/format.js";

const jobTone = (status: string): BadgeTone =>
  status === "running" ? "info" : status === "completed" ? "success" : status === "failed" ? "danger" : "neutral";

export function OverviewView({ onAddRunner }: { onAddRunner: () => void }) {
  const { runners, jobs, navigate } = useSharedDispatch();
  const online = runners.runners.filter((runner) => runner.status === "online").length;
  const activeJobs = jobs.jobs.filter((job) => job.status === "running").length;
  const recent = jobs.jobs.slice(0, 5).map((job) => ({
    id: job.id,
    title: job.command,
    subtitle: `${job.runnerName ?? job.runnerId} · ${formatRelative(job.startedAt)}`,
    statusLabel: job.status,
    statusTone: jobTone(job.status),
  }));

  return (
    <Stack gap="xl" as="section" aria-label="Overview">
      <HeroCard
        eyebrow="Workspace execution"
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
      <Grid columns={2}>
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
      </Grid>
      <Grid columns="split" align="start">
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
        <DispatchPanel title="Quick actions" description="Common setup and execution tasks.">
          <QuickActions
            actions={[
              { id: "runner", icon: <Plus />, title: "Connect a machine", description: "Create a once-only runner key", onClick: onAddRunner },
              { id: "fleet", icon: <KeyRound />, title: "Enroll a fleet", description: "Issue a reusable bootstrap key", onClick: () => navigate("/enroll") },
            ]}
          />
          <CapacityNote ok={online > 0}>
            {online ? `${online} runner${online === 1 ? "" : "s"} ready to accept work` : "No runners online — connect a machine to get started"}
          </CapacityNote>
        </DispatchPanel>
      </Grid>
    </Stack>
  );
}

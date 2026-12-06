import type { ReactNode } from "react";
import { Activity, ArrowRight, KeyRound, Play, Plus, Server, Terminal } from "lucide-react";
import { Button } from "@twodb/blocks";
import { Badge } from "../../lib/badge.js";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { formatRelative } from "../../lib/format.js";

export function OverviewView({ onAddRunner }: { onAddRunner: () => void }) {
  const { runners, jobs, navigate } = useSharedDispatch();
  const online = runners.runners.filter((runner) => runner.status === "online").length;
  const activeJobs = jobs.jobs.filter((job) => job.status === "running").length;
  const recentJobs = jobs.jobs.slice(0, 5);

  return (
    <section className="dispatch-view dispatch-overview" aria-labelledby="dispatch-overview-title">
      <div className="dispatch-overview-hero">
        <div>
          <div className="dispatch-eyebrow">
            <Activity aria-hidden="true" /> Workspace execution
          </div>
          <h2 id="dispatch-overview-title">Your infrastructure, ready to dispatch.</h2>
          <p>Run commands on connected machines, follow job output, and keep work moving from one workspace.</p>
        </div>
        <div className="dispatch-hero-actions">
          <Button size="sm" variant="primary" onClick={() => navigate("/jobs")}>
            <Play className="size-3.5" /> Run a job
          </Button>
          <Button size="sm" variant="secondary" onClick={onAddRunner}>
            <Plus className="size-3.5" /> Add runner
          </Button>
        </div>
      </div>

      {runners.error || jobs.error ? (
        <p className="dispatch-error" role="alert">
          {runners.error || jobs.error}
        </p>
      ) : null}

      <div className="dispatch-summary-grid">
        <SummaryCard
          icon={<Server />}
          label="Runners online"
          value={online}
          detail={`${runners.runners.length} registered`}
          tone="green"
          onClick={() => navigate("/runners")}
        />
        <SummaryCard
          icon={<Activity />}
          label="Active jobs"
          value={activeJobs}
          detail={`${jobs.jobs.length} in recent history`}
          tone="blue"
          onClick={() => navigate("/jobs")}
        />
      </div>

      <div className="dispatch-overview-grid">
        <div className="dispatch-panel dispatch-recent-panel">
          <div className="dispatch-panel-heading">
            <div>
              <h3>Recent jobs</h3>
              <p>Latest activity across your runners.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => navigate("/jobs")}>
              View all <ArrowRight className="size-3.5" />
            </Button>
          </div>
          {recentJobs.length ? (
            <div className="dispatch-recent-list">
              {recentJobs.map((job) => (
                <button key={job.id} className="dispatch-recent-job" onClick={() => navigate(`/jobs/${encodeURIComponent(job.id)}`)}>
                  <span className="dispatch-recent-icon">
                    <Terminal aria-hidden="true" />
                  </span>
                  <span className="dispatch-recent-command">
                    <strong>{job.command}</strong>
                    <small>
                      {job.runnerName ?? job.runnerId} · {formatRelative(job.startedAt)}
                    </small>
                  </span>
                  <Badge tone={job.status === "running" ? "info" : job.status === "completed" ? "success" : job.status === "failed" ? "danger" : "neutral"}>
                    {job.status}
                  </Badge>
                  <ArrowRight className="dispatch-recent-arrow" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : (
            <div className="dispatch-panel-empty">
              <Terminal aria-hidden="true" />
              <strong>No jobs yet</strong>
              <p>Start a command on an online runner and watch its output here.</p>
              <Button size="sm" variant="secondary" onClick={() => navigate("/jobs")}>
                Create your first job
              </Button>
            </div>
          )}
        </div>

        <div className="dispatch-panel dispatch-quick-panel">
          <div className="dispatch-panel-heading">
            <div>
              <h3>Quick actions</h3>
              <p>Common setup and execution tasks.</p>
            </div>
          </div>
          <div className="dispatch-quick-actions">
            <button onClick={onAddRunner}>
              <span>
                <Plus />
              </span>
              <div>
                <strong>Connect a machine</strong>
                <small>Create a once-only runner key</small>
              </div>
              <ArrowRight />
            </button>
            <button onClick={() => navigate("/enroll")}>
              <span>
                <KeyRound />
              </span>
              <div>
                <strong>Enroll a fleet</strong>
                <small>Issue a reusable bootstrap key</small>
              </div>
              <ArrowRight />
            </button>
          </div>
          <div className="dispatch-capacity-note">
            <span className={online ? "dispatch-status-dot is-online" : "dispatch-status-dot"} />
            {online ? `${online} runner${online === 1 ? "" : "s"} ready to accept work` : "No runners online — connect a machine to get started"}
          </div>
        </div>
      </div>
    </section>
  );
}

function SummaryCard(props: { icon: ReactNode; label: string; value: number; detail: string; tone: string; onClick: () => void }) {
  return (
    <button className="dispatch-summary-card" onClick={props.onClick}>
      <span className={`dispatch-summary-icon is-${props.tone}`}>{props.icon}</span>
      <span className="dispatch-summary-copy">
        <small>{props.label}</small>
        <strong>{props.value}</strong>
        <span>{props.detail}</span>
      </span>
      <ArrowRight className="dispatch-summary-arrow" aria-hidden="true" />
    </button>
  );
}

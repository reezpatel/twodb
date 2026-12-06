import { useMemo, useState } from "react";
import { Play, Search } from "lucide-react";
import { Button, Input } from "@twodb/blocks";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { JobsTable } from "./partials/JobsTable.js";
import { NewJobDialog } from "./partials/NewJobDialog.js";

export function JobsView() {
  const { runners, jobs, navigate } = useSharedDispatch();
  const [newOpen, setNewOpen] = useState(false);
  const [runnerFilter, setRunnerFilter] = useState("");
  const [resourceFilter, setResourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const filteredJobs = useMemo(() => {
    const runner = runnerFilter.trim().toLowerCase();
    const resource = resourceFilter.trim().toLowerCase();
    return jobs.jobs.filter(
      (job) =>
        (!runner || `${job.runnerName ?? ""} ${job.runnerId}`.toLowerCase().includes(runner)) &&
        (!resource || (job.resourceId ?? "").toLowerCase().includes(resource)) &&
        (!statusFilter || job.status === statusFilter),
    );
  }, [jobs.jobs, runnerFilter, resourceFilter, statusFilter]);

  return (
    <section className="dispatch-view" aria-labelledby="dispatch-jobs-title">
      <div className="dispatch-view-heading">
        <div>
          <h2 id="dispatch-jobs-title" className="dispatch-view-title">
            Jobs
          </h2>
          <p className="dispatch-view-description">Track long-running commands and inspect their output in real time.</p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setNewOpen(true)}>
          <Play className="size-3.5" /> New job
        </Button>
      </div>
      <div className="dispatch-filters" aria-label="Job filters">
        <div className="dispatch-filter-search">
          <Search aria-hidden="true" />
          <Input value={runnerFilter} placeholder="Filter by runner" aria-label="Filter by runner" onChange={(event) => setRunnerFilter(event.target.value)} />
        </div>
        <Input
          value={resourceFilter}
          placeholder="Resource ID"
          aria-label="Filter by resource ID"
          onChange={(event) => setResourceFilter(event.target.value)}
        />
        <select value={statusFilter} aria-label="Filter by status" className="dispatch-select" onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="">All statuses</option>
          <option value="running">Running</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="terminated">Terminated</option>
        </select>
      </div>
      {jobs.error ? (
        <p className="dispatch-error" role="alert">
          {jobs.error}
        </p>
      ) : null}
      <JobsTable jobs={filteredJobs} onOpen={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)} />
      {newOpen ? (
        <NewJobDialog
          runners={runners.runners}
          busy={jobs.busy}
          onClose={() => setNewOpen(false)}
          onCreate={async (input) => {
            const job = await jobs.create(input);
            setNewOpen(false);
            navigate(`/jobs/${encodeURIComponent(job.id)}`);
          }}
        />
      ) : null}
    </section>
  );
}

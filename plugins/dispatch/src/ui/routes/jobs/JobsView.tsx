import { useMemo, useState } from "react";
import { Play, Search } from "lucide-react";
import { Alert, Button, Input, PageHeader, Select, Stack } from "@twodb/blocks";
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
    <section aria-label="Jobs">
      <PageHeader
        title="Jobs"
        description="Track long-running commands and inspect their output in real time."
        actions={
          <Button size="sm" onClick={() => setNewOpen(true)}>
            <Play /> New job
          </Button>
        }
      />
      <Stack direction="row" gap="sm" wrap className="mb-4" aria-label="Job filters">
        <div className="relative w-56">
          <Search aria-hidden className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-muted" />
          <Input className="pl-8" value={runnerFilter} placeholder="Filter by runner" aria-label="Filter by runner" onChange={(event) => setRunnerFilter(event.target.value)} />
        </div>
        <Input span="md" value={resourceFilter} placeholder="Resource ID" aria-label="Filter by resource ID" onChange={(event) => setResourceFilter(event.target.value)} />
        <div className="w-44">
          <Select value={statusFilter} aria-label="Filter by status" onValueChange={(v) => setStatusFilter(v)}
            options={[
              { value: "", label: "All statuses" },
              { value: "running", label: "Running" },
              { value: "completed", label: "Completed" },
              { value: "failed", label: "Failed" },
              { value: "terminated", label: "Terminated" },
            ]}
          />
        </div>
      </Stack>
      {jobs.error ? <Alert tone="danger" className="mb-4">{jobs.error}</Alert> : null}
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

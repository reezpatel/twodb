import { ArrowLeft } from "lucide-react";
import { Button } from "@twodb/blocks";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { useJobDetail } from "./hooks/useJobDetail.js";
import { JobDetailPanel } from "./partials/JobDetailPanel.js";

export function JobDetailView({ id }: { id: string }) {
  const { navigate } = useSharedDispatch();
  const detail = useJobDetail(id);
  return (
    <section className="dispatch-view" aria-label="Job detail">
      <div className="dispatch-back-row">
        <Button size="sm" variant="ghost" onClick={() => navigate("/jobs")}>
          <ArrowLeft className="size-3.5" /> Back to jobs
        </Button>
        <code className="dispatch-detail-id">{id}</code>
      </div>
      <JobDetailPanel {...detail} />
    </section>
  );
}

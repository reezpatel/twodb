import { ArrowLeft } from "lucide-react";
import { Button, Stack, Text } from "@twodb/blocks";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { useJobDetail } from "./hooks/useJobDetail.js";
import { JobDetailPanel } from "./partials/JobDetailPanel.js";

export function JobDetailView({ id }: { id: string }) {
  const { navigate } = useSharedDispatch();
  const detail = useJobDetail(id);
  return (
    <Stack as="section" gap="lg" aria-label="Job detail">
      <Stack direction="row" gap="md" align="center">
        <Button size="sm" variant="ghost" onClick={() => navigate("/jobs")}>
          <ArrowLeft /> Back to jobs
        </Button>
        <Text as="code" variant="mono">
          {id}
        </Text>
      </Stack>
      <JobDetailPanel {...detail} />
    </Stack>
  );
}

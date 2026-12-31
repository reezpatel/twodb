import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Meter, Page, Stack, Text } from "@twodb/blocks";
import { Archive, ArrowLeft, Download, X } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { useDrive, useActionError } from "../context.tsx";
import { formatBytes, formatDate, totalProgress } from "../domain.ts";
import { LoadingRows } from "../parts/Status.tsx";
import { openDownload } from "../downloads.ts";

export function ArchivePage() {
  const { archiveId } = useParams();
  const { host } = useDrive();
  const problem = useActionError();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["operations", "archive", archiveId],
    enabled: !!archiveId,
    queryFn: () => host.call("twodrive.archive.get", { archive_id: archiveId! }),
    refetchInterval: (query) => query.state.data && ["queued", "running"].includes(query.state.data.state) ? 1000 : false,
  });
  const archive = query.data;
  const download = async () => {
    await openDownload(host, "twodrive.archive.download", { archive_id: archiveId! });
  };
  return <Page width="narrow" padding="lg" className="td-page">
    <Stack gap="lg">
      <div><Button variant="ghost" size="compact" onClick={() => void navigate("/operations")}><ArrowLeft />Activity</Button></div>
      {!archive && query.error ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void query.refetch() }}>{query.error instanceof Error ? query.error.message : "Archive not available."}</Alert> : !archive ? <LoadingRows /> : <>
        <div className="td-page-heading"><div><Text variant="label">Server-made archive</Text><h1 className="td-page-title mt-2">{archive.name}</h1><p className="td-page-description">Created {formatDate(archive.created_at)}</p></div><Archive className="size-8 text-ink-muted" /></div>
        <div className="td-archive-state"><BadgeFor state={archive.state} /><Text variant="body">{archive.files_done} of {archive.files_total} files processed</Text></div>
        <Meter label="Archive progress" part={archive.state === "ready" ? 1 : totalProgress(archive.bytes_done, archive.bytes_total)} value={`${formatBytes(archive.bytes_done)} of ${formatBytes(archive.bytes_total)}`} hint={["queued", "running"].includes(archive.state) ? "The server is building the archive. You can leave this page and return to Activity." : undefined} />
        {archive.error ? <Alert tone="danger">{archive.error}</Alert> : null}
        {archive.state === "ready" ? <Button size="lg" onClick={() => void download().catch(problem)}><Download />Download ZIP</Button> : null}
        {["queued", "running"].includes(archive.state) ? <Button variant="outlineDanger" onClick={() => void host.call("twodrive.archive.cancel", { archive_id: archive.id }).then(() => query.refetch()).catch(problem)}><X />Cancel archive</Button> : null}
        {archive.state === "cancelled" ? <Alert tone="neutral">No further archive chunks will be started. Temporary bytes are removed when safe.</Alert> : null}
        {archive.state === "expired" ? <Alert tone="warning">This download has expired. Create a new ZIP from your files.</Alert> : null}
      </>}
    </Stack>
  </Page>;
}

function BadgeFor({ state }: { state: string }) {
  return <span className="td-state-badge" data-state={state}>{state}</span>;
}

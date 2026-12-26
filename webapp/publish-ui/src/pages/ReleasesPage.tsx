import { Badge, Button, Card, CardContent, EmptyState, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "@twodb/blocks";
import { FileClock, History, PackageCheck, RotateCcw } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";
import { useReleases } from "../hooks.ts";
import { bytes, relativeTime, withQuery } from "../presentation.ts";
import { PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, LoadingBlock, Problem, SourceBadge, StatusBadge } from "../parts/Status.tsx";
import type { ReleaseStatus } from "../types.ts";
import type { SiteScreenProps } from "./props.ts";

const PAGE_LABEL = "Releases";

export function ReleasesPage({ ref, siteQuery, sitePath }: SiteScreenProps) {
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") ?? "") as ReleaseStatus | "";
  const cursor = params.get("cursor") ?? undefined;
  const releases = useReleases(ref, status || undefined, cursor);
  const navigate = useNavigate();
  if (!siteQuery.data) return siteQuery.error ? <Problem error={siteQuery.error} retry={() => void siteQuery.refetch()} /> : <Loading label="Loading release history…" />;
  if (!releases.data && releases.error) return <Problem error={releases.error} retry={() => void releases.refetch()} />;
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Immutable releases" description="Every deployment or live configuration apply creates a new numbered snapshot. Retention may remove old history; this is not an audit log." actions={<Select aria-label="Filter releases by state" span="sm" value={status} onValueChange={(value) => setParams(withQuery(params.toString(), { status: value }), { replace: true })} options={[{ value: "", label: "All states" }, { value: "ready", label: "Ready" }, { value: "preparing", label: "Preparing" }, { value: "failed", label: "Failed" }]} />} />
    {!releases.data ? <LoadingBlock label="Loading retained releases…" /> : releases.data.items.length ? <Card className="min-w-0"><CardContent className="min-w-0"><Table><caption className="sr-only">Retained releases for this site</caption><TableHeader><TableRow><TableHead>Release</TableHead><TableHead>State</TableHead><TableHead>Source</TableHead><TableHead>Created</TableHead><TableHead>Files & size</TableHead><TableHead>Message</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader><TableBody>{releases.data.items.map((release) => <TableRow key={release.id}><TableCell><Button variant="link" onClick={() => navigate(sitePath(`releases/${release.id}`))}>#{release.number}</Button>{release.retention.keep ? <Badge size="sm">Kept</Badge> : null}</TableCell><TableCell><StatusBadge status={release.status} /></TableCell><TableCell><SourceBadge source={release.source} /></TableCell><TableCell><Stack gap="xs"><Text>{relativeTime(release.created_at)}</Text><Text variant="hint">{release.created_by_name}{release.api_key_name ? ` · ${release.api_key_name}` : ""}</Text></Stack></TableCell><TableCell>{release.file_count} · {bytes(release.original_bytes)}</TableCell><TableCell><span className="inline-block max-w-xs whitespace-normal">{release.message || "—"}</span></TableCell><TableCell><Button variant="ghost" size="sm" onClick={() => navigate(sitePath(`releases/${release.id}`))}>{release.status === "failed" ? <RotateCcw /> : <PackageCheck />} Inspect</Button></TableCell></TableRow>)}</TableBody></Table></CardContent></Card> : <EmptyState size="md" icon={<History />} title={status ? `No ${status} releases` : "No releases yet"} description={status ? "Change the state filter to inspect other retained releases." : "Deploy a finished folder or ZIP to create the first immutable release."} action={!status ? <Button onClick={() => navigate(sitePath("deploy"))}>Deploy a build</Button> : <Button variant="secondary" onClick={() => setParams(withQuery(params.toString(), { status: null }), { replace: true })}>Clear filter</Button>} />}
    <Stack direction="row" justify="between" align="center" wrap gap="md"><Stack direction="row" gap="md" align="center"><FileClock /><Text variant="hint">Newest site number first. Ready releases and their configuration never change.</Text></Stack>{releases.data?.next || cursor ? <Stack direction="row" gap="sm"><Button variant="secondary" size="sm" disabled={!cursor} onClick={() => setParams(withQuery(params.toString(), { cursor: null }), { replace: true })}>First page</Button><Button variant="secondary" size="sm" disabled={!releases.data?.next} onClick={() => setParams(withQuery(params.toString(), { cursor: releases.data?.next }), { replace: true })}>Next page</Button></Stack> : null}</Stack>
  </PublishPage>;
}

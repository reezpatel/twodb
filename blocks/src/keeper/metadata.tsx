import { CircleDashed, CircleX, ExternalLink, LoaderCircle, RefreshCw } from "lucide-react";
import * as React from "react";
import { Badge } from "../badge";
import { Button } from "../button";
import { Card, CardContent, CardHeader, CardTitle } from "../card";
import { Text } from "../text";

export interface KeeperLinkMetadataProps {
  resolvedTitle?: string;
  description?: string;
  siteName?: string;
  finalUrl?: string;
  state: "pending" | "fetching" | "ready" | "failed" | "stale" | "unsupported" | string;
  stateLabel: string;
  fetchedAt?: string;
  healthLabel?: string;
  healthTone?: "neutral" | "success" | "warning" | "danger";
  imageUrl?: string;
  imageAlt?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshError?: string;
}

/** Read-only server projection, visually separate from the editable user fields. */
export function KeeperLinkMetadata({ resolvedTitle, description, siteName, finalUrl, state, stateLabel, fetchedAt, healthLabel, healthTone = "neutral", imageUrl, imageAlt = "", onRefresh, refreshing, refreshError }: KeeperLinkMetadataProps) {
  const [imageFailed, setImageFailed] = React.useState(false);
  React.useEffect(() => setImageFailed(false), [imageUrl]);
  const pending = state === "pending" || state === "fetching";
  return (
    <Card data-slot="keeper-link-metadata">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div><CardTitle>Link metadata</CardTitle><Text variant="caption">Fetched by the server · separate from your title and notes</Text></div>
        {onRefresh ? <Button variant="outline" size="sm" loading={refreshing} onClick={onRefresh}><RefreshCw /> Request refresh</Button> : null}
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge size="sm" tone={state === "failed" ? "danger" : pending ? "info" : state === "ready" ? "success" : "warning"} icon={state === "failed" ? <CircleX /> : pending ? <LoaderCircle className={state === "fetching" ? "animate-spin" : undefined} /> : <CircleDashed />}>{stateLabel}</Badge>
          {healthLabel ? <Badge size="sm" tone={healthTone}>{healthLabel}</Badge> : null}
          <Text variant="tiny">{fetchedAt || "Not fetched yet"}</Text>
        </div>
        {refreshError ? <Text role="alert" variant="danger">{refreshError}</Text> : null}
        {imageUrl && !imageFailed ? <img src={imageUrl} alt={imageAlt} onError={() => setImageFailed(true)} className="max-h-52 w-full rounded-md border border-outline bg-paper object-cover" /> : null}
        {resolvedTitle || description || siteName || finalUrl ? (
          <dl className="grid gap-3">
            {resolvedTitle ? <Property name="Fetched title" value={resolvedTitle} /> : null}
            {description ? <Property name="Description" value={description} /> : null}
            {siteName ? <Property name="Site" value={siteName} /> : null}
            {finalUrl ? <Property name="Final URL" value={finalUrl} mono /> : null}
          </dl>
        ) : <Text variant="muted">No fetched text is available. Your saved link and edits remain usable.</Text>}
        {finalUrl ? <Button asChild variant="link" size="sm" align="start" className="w-fit"><a href={finalUrl} target="_blank" rel="noreferrer noopener">Open final URL <ExternalLink /></a></Button> : null}
      </CardContent>
    </Card>
  );
}
function Property({ name, value, mono }: { name: string; value: string; mono?: boolean }) {
  return <div className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3"><dt><Text variant="caption">{name}</Text></dt><dd className="typ-body m-0"><Text variant={mono ? "mono" : "body"} wrap="anywhere">{value}</Text></dd></div>;
}

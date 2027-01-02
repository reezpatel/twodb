import * as React from "react";
import { Disclosure } from "../disclosure";
import { KVField } from "../../elements/kv-field";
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
}

/** Read-only fetched properties, presented like the custom fields in Fincal. */
export function KeeperLinkMetadata({ resolvedTitle, description, siteName, finalUrl, stateLabel, fetchedAt, healthLabel, imageUrl, imageAlt = "" }: KeeperLinkMetadataProps) {
  const [imageFailed, setImageFailed] = React.useState(false);
  React.useEffect(() => setImageFailed(false), [imageUrl]);
  return <section data-slot="keeper-link-metadata">
    <Disclosure label={<span className="typ-body-bold">Link metadata</span>}>
      {imageUrl && !imageFailed ? <img src={imageUrl} alt={imageAlt} onError={() => setImageFailed(true)} className="max-h-52 w-full rounded-md border border-outline bg-paper object-cover" /> : null}
      <div className="grid gap-3">
        <KVField name="Status" value={stateLabel} />
        <KVField name="Link health" value={healthLabel || "Not checked"} />
        <KVField name="Fetched" value={fetchedAt || "Not fetched yet"} />
        {resolvedTitle ? <KVField name="Fetched title" value={resolvedTitle} /> : null}
        {description ? <KVField name="Description" value={description} /> : null}
        {siteName ? <KVField name="Site" value={siteName} /> : null}
        {finalUrl ? <KVField name="Final URL" value={finalUrl} href={finalUrl} /> : null}
      </div>
      {!resolvedTitle && !description && !siteName && !finalUrl ? <Text type="body-muted">No fetched text is available. Your saved link and edits remain usable.</Text> : null}
    </Disclosure>
  </section>;
}

import { AlertTriangle, ArrowLeftRight } from "lucide-react";
import { Badge } from "../badge";
import { Card, CardContent, CardHeader, CardTitle } from "../card";
import { Stack } from "../layout";
import { Text } from "../text";

export interface KeeperConflictVersion {
  label: string;
  title: string;
  url: string;
  location: string;
  note?: string;
  updated?: string;
}

/** Side-by-side retained Chrome/Keeper versions. Neither version is preferred visually. */
export function KeeperConflictComparison({ keeper, chrome }: { keeper: KeeperConflictVersion; chrome: KeeperConflictVersion }) {
  return (
    <section data-slot="keeper-conflict" aria-labelledby="keeper-conflict-title" className="rounded-[10px] border border-warning/30 bg-warning/[0.04] p-4">
      <Stack gap="md">
        <Stack direction="row" gap="sm" align="start">
          <span aria-hidden className="mt-0.5 text-warning [&_svg]:size-5"><AlertTriangle /></span>
          <div><Text as="h3" id="keeper-conflict-title" variant="heading">Compare both retained versions</Text><Text variant="caption">A choice is applied only after you explicitly submit it.</Text></div>
        </Stack>
        <div className="grid gap-3 md:grid-cols-2">
          <Version version={keeper} tone="info" />
          <div className="relative"><span aria-hidden className="absolute top-1/2 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-1/2 rounded-full border border-outline bg-paper p-2 text-ink-muted md:block [&_svg]:size-4"><ArrowLeftRight /></span><Version version={chrome} tone="warning" /></div>
        </div>
      </Stack>
    </section>
  );
}

function Version({ version, tone }: { version: KeeperConflictVersion; tone: "info" | "warning" }) {
  return (
    <Card className="h-full bg-paper">
      <CardHeader className="flex-row items-center justify-between gap-2"><CardTitle className="text-sm">{version.label}</CardTitle><Badge size="sm" tone={tone}>Retained</Badge></CardHeader>
      <CardContent className="grid gap-3 pt-3">
        <Property label="Title" value={version.title || "Untitled"} />
        <Property label="URL" value={version.url || "No URL"} mono />
        <Property label="Location" value={version.location} />
        <Property label="Note" value={version.note || "No note"} />
        <Text variant="tiny">{version.updated || "Update time unavailable"}</Text>
      </CardContent>
    </Card>
  );
}
function Property({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return <div className="min-w-0"><Text variant="label">{label}</Text><Text as="div" variant={mono ? "mono" : "body"} wrap="anywhere" className="mt-1 leading-5">{value}</Text></div>;
}

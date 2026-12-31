import { Server } from "lucide-react";
import { Badge, Button, Card, CardContent, Stack, Text } from "../../src";
import { AllocationSlider, StorageOverview, type AllocationSegment, type StorageFile, type StorageKind } from "../../compound";
import type { ScreenProps } from "./types";
import { MainPage } from "./Shell";

const GB = 1024 ** 3;
const places: AllocationSegment[] = [
  { id: "atlas", label: "Atlas launch", color: "info" },
  { id: "maya", label: "Maya Chen", color: "success" },
  { id: "jon", label: "Jon Bell", color: "warning" },
  { id: "research", label: "Research library", color: "transmute" },
];
const breakdown: StorageKind[] = [
  { kind: "video", label: "Videos", size: 24.1 * GB },
  { kind: "document", label: "Documents", size: 18.6 * GB },
  { kind: "archive", label: "Archives", size: 10.4 * GB },
  { kind: "image", label: "Images", size: 8.8 * GB },
  { kind: "spreadsheet", label: "Spreadsheets", size: 4.2 * GB },
  { kind: "other", label: "Other files", size: 2.6 * GB },
];
const largestFiles: StorageFile[] = [
  { id: "launch-video", name: "Atlas launch film.mp4", href: "#/twodrive/d/atlas?details=launch-video", location: "Atlas launch", size: 784 * 1024 ** 2, kind: "video" },
  { id: "backups", name: "Website backup.zip", href: "#/twodrive/d/personal?details=backups", location: "My Files", size: 1.84 * GB, kind: "archive" },
  { id: "mountain", name: "Dolomites panorama.tif", href: "#/twodrive/d/media?details=mountain", location: "Media archive", size: 982 * 1024 ** 2, kind: "image" },
  { id: "brief", name: "Atlas product brief.pdf", href: "#/twodrive/d/personal?details=brief", location: "My Files", size: 4.8 * 1024 ** 2, kind: "pdf" },
];

/** Storage accounting composed from Blocks, without an invented capacity or allocation task. */
export function StoragePage(props: ScreenProps) {
  return <MainPage><div className="mx-auto max-w-6xl"><Stack gap="xl">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><Text type="label">Workspace</Text><Text as="h1" type="heading-3" className="mt-2">Storage use</Text><Text type="body-muted" className="mt-2">A clear account of the files your workspace keeps.</Text></div><Badge tone="success" size="sm">All systems normal</Badge></div>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.65fr)]">
      <Card><CardContent className="p-5 sm:p-6"><AllocationSlider title="Managed storage" segments={places} defaultValue={[61, 27, 9, 3]} total={68.7 * GB} formatAmount={(amount) => `${(amount / GB).toFixed(1)} GB`} mode="readOnly" showReset={false} />

      </CardContent></Card>
      <Card><CardContent className="grid content-start gap-4 p-6"><div className="flex items-start gap-3"><span className="typ-body grid size-10 shrink-0 place-items-center rounded-md bg-elevation-3"><Server /></span><div><Text type="body-bold">Host storage</Text><Text type="caption" className="mt-1">Indexed, not copied to TwoDB</Text></div></div><div><Text as="strong" type="heading-2">184.2 GB</Text><Text type="body-muted" className="mt-1">on Media archive</Text></div><div className="border-t border-outline pt-4"><div className="flex items-center justify-between gap-3"><Text type="caption">12,841 indexed files</Text><Badge size="sm" tone="success">Connected</Badge></div><Text type="caption" className="mt-2">Read only · scanned 2 minutes ago</Text></div><Button variant="outline" size="md" onClick={() => props.go("/twodrive/mounts")}>Manage mounts</Button></CardContent></Card>
    </div>
    <div><StorageOverview title="Files by type" plan="managed workspace storage" mode="unlimited" upgradeHint=" " limit={68.7 * GB} breakdown={breakdown} largestFiles={largestFiles} onDownload={(file) => props.toast(`Download started for ${file.name}.`)} />

    </div>
    <Text type="caption">68.7 GB across 4,162 managed files. Active files, pending uploads and Trash are included; host mounts are reported separately.</Text>
  </Stack></div></MainPage>;
}

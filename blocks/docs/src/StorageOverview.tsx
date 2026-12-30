import { useState } from "react";
import { Select, Stack } from "@twodb/blocks/atoms";
import { StorageOverview, type StorageOverviewProps, type StorageFile, type StorageKind } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const breakdown: StorageKind[] = [
 { kind: "video", label: "Videos", size: 38.2 * GB },
 { kind: "image", label: "Images", size: 21.7 * GB },
 { kind: "document", label: "Documents", size: 11.4 * GB },
 { kind: "archive", label: "Archives", size: 7.9 * GB },
 { kind: "other", label: "Other", size: 3.4 * GB },
];
const files: StorageFile[] = [
 { id: "keynote", name: "Summit keynote full recording.mov", href: "#keynote", location: "Events / Summit 2026", size: 6.2 * GB, kind: "video" },
 { id: "photos", name: "Product shoot RAW archive.zip", href: "#photos", location: "Brand / Photography", size: 3.8 * GB, kind: "archive" },
 { id: "teaser", name: "Launch teaser 4K master.mp4", href: "#teaser", location: "Campaigns / Fall launch", size: 2.1 * GB, kind: "video" },
 { id: "catalog", name: "Spring catalog print-ready.pdf", href: "#catalog", location: "Sales / Print", size: 846 * MB, kind: "pdf" },
];
const base = { title: "Storage", plan: "Team plan", limit: 100 * GB, breakdown, largestFiles: files };

export function StorageOverviewExample() {
 const [message, setMessage] = useState("Select a file’s menu to download or delete it.");
 const [failure, setFailure] = useState(true);
 const [retry, setRetry] = useState(0);
 const remove = async (file: StorageFile) => { await new Promise((resolve) => setTimeout(resolve, 400)); if (failure && file.id === "photos") { setFailure(false); throw new Error("Could not delete the archive. Try again."); } setMessage(`Deleted ${file.name}.`); };
 const stateProps: StorageOverviewProps = { ...base, status: retry === 1 ? "loading" : retry === 2 ? "error" : undefined, onRetry: () => setRetry(0) };
 return <AtomShowcase category="compound" title="Storage Overview" description="Usage by file kind, a segmented allowance meter, and actions on the files taking the most space.">
  <AtomSection id="storage-overview-interactive" title="Usage and largest files" description="Open a file’s action menu to download it or delete it. Successful deletion updates the breakdown locally; a rejected deletion leaves the file intact and reports the error.">
   <div className="grid gap-5 px-4 py-5 xl:grid-cols-[minmax(0,34rem)_1fr] xl:items-start"><StorageOverview {...base} onDownload={(file) => setMessage(`Download requested: ${file.name}`)} onDelete={remove} upgradeHint="Need more room? Business has 1 TiB per workspace." onUpgrade={() => setMessage("Upgrade requested")} /><Stack gap="sm"><p className="typ-body-muted">The application owns deletion. Only a resolved promise removes the file; failed actions leave it available for another attempt.</p><p className="typ-body">{message}</p><Select aria-label="Storage example state" span="sm" value={retry === 3 ? "empty" : "ready"} options={[{ value: "ready", label: "Populated" }, { value: "empty", label: "Empty storage" }]} onValueChange={(value) => setRetry(value === "empty" ? 3 : 0)} /></Stack></div>
   <div className="mt-5 max-w-xl">{retry === 3 ? <StorageOverview {...base} breakdown={[]} largestFiles={[]} onUpgrade={() => setRetry(0)} /> : null}</div>
  </AtomSection>
  <AtomSection id="storage-overview-states" title="Loading and error" description="Loading preserves a stable content footprint. Errors explain the problem and offer a retry without exposing a raw exception."><div className="grid gap-5 px-4 py-5 lg:grid-cols-2"><StorageOverview {...stateProps} /><Stack gap="xs"><Select aria-label="Preview storage state" span="sm" value={String(retry)} options={[{ value: "0", label: "Ready" }, { value: "1", label: "Loading" }, { value: "2", label: "Error" }]} onValueChange={(value) => setRetry(Number(value))} /><p className="typ-hint">Switch states to inspect their presentation.</p></Stack></div></AtomSection>
  <AtomUsage label="StorageOverview" code={`import { StorageOverview } from "@twodb/blocks/compound";\n\n<StorageOverview\n  plan="Team plan"\n  limit={100 * 1024 ** 3}\n  breakdown={breakdown}\n  largestFiles={files}\n  onDownload={download}\n  onDelete={async (file) => {\n    await deleteFile(file);\n  }}\n  upgradeHref="/settings/billing"\n/>`} />
 </AtomShowcase>;
}

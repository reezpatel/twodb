import { useState, type Dispatch, type SetStateAction } from "react";
import { Attachments, type AttachmentItem } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const examples: AttachmentItem[] = [
  { id: "design", kind: "image", name: "component-layout.png", size: "2.4 MB", url: "https://images.unsplash.com/photo-1558655146-d09347e92766?auto=format&fit=crop&w=160&q=80" },
  { id: "spec", kind: "pdf", name: "agent-spec.pdf", size: "1.8 MB" },
  { id: "notes", kind: "document", name: "project-notes.docx", size: "340 KB" },
  { id: "trace", kind: "file", name: "trace.json", size: "24 KB" },
];

export function AttachmentsExample() {
  const [items, setItems] = useState(examples);
  const [uploading, setUploading] = useState<AttachmentItem[]>([{ ...examples[1]!, id: "upload", progress: 45 }]);
  const [failed, setFailed] = useState<AttachmentItem[]>([{ ...examples[2]!, id: "failed" }]);
  const remove = (setter: Dispatch<SetStateAction<AttachmentItem[]>>) => (id: string) => setter((current) => current.filter((item) => item.id !== id));
  return <AtomShowcase category="elements" title="Attachments" description="File tiles with previews, metadata, upload progress, failure recovery and removal. Built entirely from existing Blocks controls.">
    <AtomSection id="attachments-ready" title="Ready files" description="Images can show thumbnails. Other kinds use a compact file preview; names remain accessible and truncation-safe.">
      <div className="max-w-2xl px-4 py-5"><Attachments items={items} onRemove={remove(setItems)} onDownload={(id) => window.alert(`Download ${id} (demo)`)} /></div>
    </AtomSection>
    <div className="grid gap-4 lg:grid-cols-2">
      <AtomSection id="attachments-uploading" title="Uploading" description="Progress is exposed as a native progressbar and as text."><div className="px-4 py-5"><Attachments items={uploading} variant="uploading" onRemove={remove(setUploading)} className="sm:grid-cols-1" /></div></AtomSection>
      <AtomSection id="attachments-failed" title="Failed" description="Retry restores uploading state; remove dismisses the tile."><div className="px-4 py-5"><Attachments items={failed} variant="failed" onRemove={remove(setFailed)} onRetry={(id) => { setUploading((current) => [...current, { ...failed.find((item) => item.id === id)!, status: "uploading", progress: 0 }]); setFailed((current) => current.filter((item) => item.id !== id)); }} className="sm:grid-cols-1" /></div></AtomSection>
    </div>
    <AtomUsage label="Attachments" code={`<Attachments\n  items={[\n    { id: "receipt", kind: "pdf", name: "receipt.pdf", size: "842 KB" },\n    { id: "upload", kind: "image", name: "receipt.jpg", status: "uploading", progress: 45 },\n  ]}\n  onRemove={(id) => remove(id)}\n  onRetry={(id) => retry(id)}\n/>`} />
  </AtomShowcase>;
}

import { useQuery } from "@tanstack/react-query";
import { canShow, codeOf, FilePreview, messageOf, useToasts } from "@twodb/app-kit";
import { FileCard, IconButton, MediaViewer, PageCard, PagePicture, Text, type DrawThing, type PageBlock } from "@twodb/blocks";
import { Download, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DatabaseInside } from "../db/DatabaseScreen.tsx";
import { SqlBlock } from "./SqlBlock.tsx";
import { useFolio } from "../parts/context.tsx";
import { kindOf } from "../lib/kinds.ts";

type How = Parameters<DrawThing>[1];

/** Pictures, files and pages in a text. */
export const drawBlock: DrawThing = (block, how) =>
  block.kind === "image" ? <Picture block={block} how={how} />
  : block.kind === "file" ? <File block={block} how={how} />
  : block.kind === "page" ? <LinkedPage page={block.content["page"] as string} />
  : block.kind === "database" ? <DatabaseInside block={block} how={how} />
  : block.kind === "sql" ? <SqlBlock block={block} how={how} />
  : <Text variant="muted">This block cannot be shown yet.</Text>;

function LinkedPage({ page }: { page: string }) {
  const { tree, addressOf, openPage, reading } = useFolio();
  const info = tree.byId.get(page);
  return <PageCard title={info?.title ?? ""} icon={info?.icon} href={addressOf(page)} gone={!info && !reading} onOpen={(newTab) => openPage(page, newTab)} />;
}

function useFile(block: PageBlock) {
  const { host, uploads } = useFolio();
  const { toast } = useToasts();
  const id = block.content["file"] as string;
  const name = block.content["name"] as string;
  const all = useSyncExternalStore(uploads.subscribe, uploads.get);
  const upload = all.get(id);
  const read = async (image?: string) => host.readFile(await host.call("folio.file.link", { id, image }));
  const save = () => void host.call("folio.file.link", { id }).then(host.openFile, (e) => toast(messageOf(e), { tone: "error" }));
  return { id, name, kind: kindOf(name), upload, uploads, read, save };
}
/** The address of something in memory, as long as it is shown. */
function useAddress(blob: Blob | undefined) {
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setAddress(url);
    return () => (URL.revokeObjectURL(url), setAddress(undefined));
  }, [blob]);
  return address;
}
const problemOf = (e: unknown) => (codeOf(e) === "file.not_uploaded" ? "This file has not arrived yet." : messageOf(e));

function Picture({ block, how }: { block: PageBlock; how: How }) {
  const f = useFile(block);
  const [seen, setSeen] = useState(false);
  const [open, setOpen] = useState(false);
  // It was sent from here, so there is no need to fetch it.
  const own = useRef<Blob>(undefined);
  own.current ??= f.upload?.data;
  // A smaller one, but of those that move only the first picture would be left.
  const size = f.kind === "image/gif" ? undefined : "large";
  const small = useQuery({ queryKey: ["file", f.id, "large"], queryFn: () => f.read(size), enabled: seen && !own.current, staleTime: Infinity });
  const picture = useAddress(own.current ?? small.data);
  const large = useQuery({ queryKey: ["file", f.id], queryFn: () => f.read(), enabled: open && !own.current, staleTime: Infinity, gcTime: 60_000 });
  const full = useAddress(open ? (own.current ?? large.data) : undefined);
  const error = f.upload ? f.upload.error : small.error && problemOf(small.error);
  return (
    <>
      <PagePicture
        name={f.name}
        picture={picture}
        width={block.content["width"] as number | undefined}
        progress={f.upload?.progress}
        error={error || undefined}
        onSeen={() => setSeen(true)}
        onOpen={() => setOpen(true)}
        onWidth={how.canEdit ? (width) => how.change({ ...block.content, width }) : undefined}
        onRetry={f.upload ? () => f.uploads.again(f.id) : () => void small.refetch()}
        onRemove={how.canEdit ? how.remove : undefined}
      />
      {open ? <MediaViewer title={f.name} item={{ id: f.id, name: f.name, kind: "picture", src: full, blurred: picture, failed: !!large.error }} onSave={f.save} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
function File({ block }: { block: PageBlock; how: How }) {
  const f = useFile(block);
  const [open, setOpen] = useState(false);
  const file = useMemo(() => ({ id: f.id, name: f.name, kind: f.kind, size: f.upload?.data.size }), [f.id, f.name, f.kind, f.upload?.data.size]);
  const shows = canShow({ ...file, size: file.size ?? 0 });
  return (
    <>
      <FileCard
        name={f.name}
        kind={f.kind}
        size={file.size}
        progress={f.upload?.progress}
        error={f.upload?.error}
        onOpen={f.upload ? undefined : shows ? () => setOpen(true) : f.save}
        actions={
          f.upload?.error ? (
            <IconButton label={`Send ${f.name} again`} onClick={() => f.uploads.again(f.id)}>
              <RotateCcw />
            </IconButton>
          ) : f.upload ? undefined : (
            <IconButton label={`Save ${f.name}`} onClick={f.save}>
              <Download />
            </IconButton>
          )
        }
      />
      {open ? <FilePreview of={file} read={() => f.read()} onSave={f.save} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

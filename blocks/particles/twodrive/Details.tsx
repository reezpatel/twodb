import { Archive, Copy, Ellipsis, Globe2, Move, Plus, ShieldCheck, X } from "lucide-react";
import { Avatar, Alert, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, KVField, Stack, Text, useLargeViewport } from "../../src";
import { drives, trash } from "./mock";
import { bytes, date, nodeType, type ScreenProps } from "./types";

/** The single-click companion to a file row: information and actions, not the file itself. */
export function DetailsSidebar(props: ScreenProps) {
  const large = useLargeViewport();
  const id = props.query.get("details");
  const node = [...props.fixture.nodes, ...trash].find((item) => item.id === id);
  if (!id) return null;
  if (!node) return <Drawer open onOpenChange={(next) => !next && props.change({ details: null })} mode={large ? "push" : "overlay"} side="right" size={336} title="Item details" description="Unavailable item" variant="flush"><div className="p-5"><Alert tone="warning" action={{ label: "Close details", onClick: () => props.change({ details: null }) }}>This item is not available in the current design preview.</Alert></div></Drawer>;
  const close = () => props.change({ details: null });
  const drive = drives.find((item) => item.id === node.drive);
  const access = node.access === "view" || drive?.access === "view" || drive?.readOnly ? "Viewer" : node.access === "edit" || drive?.access === "edit" ? "Editor" : "Owner";
  const accessSection = () => document.getElementById("twodrive-access")?.scrollIntoView({ behavior: "smooth", block: "start" });
  return <Drawer open onOpenChange={(next) => !next && close()} mode={large ? "push" : "overlay"} side="right" size={336} title={node.name} description={`${nodeType(node)} details`} variant="flush">
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 p-4"><Text type="body-bold" className="min-w-0 flex-1 truncate" title={node.name}>{node.name}</Text><DropdownMenu><DropdownMenuTrigger asChild><IconButton label="File actions"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={accessSection}><ShieldCheck />Access and public links</DropdownMenuItem><DropdownMenuItem onSelect={() => props.change({ dialog: "move", item: node.id })}><Move />Move to</DropdownMenuItem><DropdownMenuItem onSelect={() => props.change({ dialog: "copy", item: node.id })}><Copy />Copy to</DropdownMenuItem><DropdownMenuItem onSelect={() => props.change({ dialog: "archive", item: node.id })}><Archive />Download as ZIP</DropdownMenuItem></DropdownMenuContent></DropdownMenu><IconButton label="Close details" onClick={close}><X /></IconButton></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5"><Stack gap="sm">

        <div className="grid gap-3 border-b border-outline pb-4">{[
          ["Kind", nodeType(node)],
          ["Size", node.kind === "folder" ? `${node.children ?? "—"} items` : bytes(node.size)],
          ["Location", drive?.name ?? node.driveName ?? "Unavailable drive"],
          ["Modified", date(node.modified)],
          ["Access", access],
          ["File type", node.mime || "Folder"],
          ["Item ID", node.id],
        ].map(([label, value]) => <KVField key={label} name={label} value={value} />)}</div>
        <section id="twodrive-access" className="scroll-mt-4" aria-labelledby="twodrive-access-title"><Stack gap="md">
          <div className="flex items-center justify-between gap-3"><Text as="h3" id="twodrive-access-title" type="heading-6">Access</Text><IconButton label="Add people" size="sm" onClick={() => props.change({ dialog: "share", item: node.id })}><Plus /></IconButton></div>
          <div className="flex items-center gap-2" role="list" aria-label="People with access"><span role="listitem" className="typ-body rounded-full ring-2 ring-paper" title="Reez Patel · Owner"><Avatar name="Reez Patel" size="md" /></span>{props.fixture.members.map((member) => <span role="listitem" className="typ-body rounded-full ring-2 ring-paper" title={`${member.name} · ${member.inherited ? "Workspace access" : member.access}`} key={member.id}><Avatar name={member.name} size="md" /></span>)}{node.shared ? <span className="typ-body ml-1 inline-flex size-8 items-center justify-center rounded-full border border-outline bg-elevation-3" role="img" aria-label="Shared globally" title="Shared globally"><Globe2 className="size-4" /></span> : null}</div>
        </Stack></section>

      </Stack></div>

    </div>
  </Drawer>;
}

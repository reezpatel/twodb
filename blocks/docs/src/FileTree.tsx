import { useState } from "react";
import { Braces, FileJson, FileText, Image, LockKeyhole } from "lucide-react";
import { Badge, Button, Stack } from "@twodb/blocks/atoms";
import { FileTree, FileTreeFile, FileTreeFolder } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

function ProjectTree({ value, onValueChange, expandedIds, onExpandedChange }: { value: string | null; onValueChange: (value: string) => void; expandedIds?: string[]; onExpandedChange?: (ids: string[]) => void }) {
 return <FileTree ariaLabel="Project files" value={value} onValueChange={onValueChange} expandedIds={expandedIds} defaultExpandedIds={["src", "components", "public"]} onExpandedChange={onExpandedChange} className="w-full">
  <FileTreeFolder value="src" name="src">
   <FileTreeFolder value="components" name="components">
    <FileTreeFile value="button" name="button.tsx" icon={<Braces className="size-[11px]" />} />
    <FileTreeFile value="input" name="input.tsx" icon={<Braces className="size-[11px]" />} />
    <FileTreeFile value="file-tree" name="file-tree.tsx" icon={<Braces className="size-[11px]" />} />
   </FileTreeFolder>
   <FileTreeFolder value="styles" name="styles">
    <FileTreeFile value="theme" name="theme.css" />
    <FileTreeFile value="typography" name="typography.css" />
   </FileTreeFolder>
   <FileTreeFile value="app" name="App.tsx" icon={<Braces className="size-[11px]" />} />
   <FileTreeFile value="main" name="main.tsx" icon={<Braces className="size-[11px]" />} />
  </FileTreeFolder>
  <FileTreeFolder value="public" name="public">
   <FileTreeFile value="logo" name="logo.svg" icon={<Image className="size-[11px]" />} />
   <FileTreeFile value="manifest" name="manifest.json" icon={<FileJson className="size-[11px]" />} />
  </FileTreeFolder>
  <FileTreeFile value="readme" name="README.md" icon={<FileText className="size-[11px]" />} />
  <FileTreeFile value="secrets" name=".env.local" icon={<LockKeyhole className="size-[11px]" />} disabled />
  <FileTreeFile value="package" name="package.json" icon={<FileJson className="size-[11px]" />} />
 </FileTree>;
}

export function FileTreeExample() {
 const [selected, setSelected] = useState<string | null>("file-tree");
 const [expanded, setExpanded] = useState(["src", "components", "public"]);
 const [uncontrolled, setUncontrolled] = useState<string | null>(null);
 return <AtomShowcase category="elements" title="File tree" description="A nested file hierarchy with familiar keyboard navigation, clear selection, and quiet disclosure motion.">
  <AtomSection id="file-tree-project" title="Project explorer" description="Click folders to expand them and files to select them. Arrow keys walk visible rows; Left and Right collapse or expand folders, Home and End move to the edges.">
   <div className="grid gap-4 px-4 py-5 md:grid-cols-[minmax(0,24rem)_1fr] md:items-start">
    <div className="p-2"><ProjectTree value={selected} onValueChange={setSelected} expandedIds={expanded} onExpandedChange={setExpanded} /></div>
    <Stack gap="sm" className="rounded-lg border border-outline bg-elevation-3 p-4">
     <Stack direction="row" align="center" justify="between"><p className="typ-caption-strong">Selection</p><Badge size="sm">{selected ?? "none"}</Badge></Stack>
     <p className="typ-body-muted">The app owns selection and expansion, so it can open the corresponding file or restore the workspace.</p>
     <p className="typ-code break-all">Expanded: {expanded.join(", ")}</p>
     <Stack direction="row" gap="xs" wrap><Button size="sm" variant="outline" onClick={() => { setExpanded(["src", "components", "public"]); setSelected("file-tree"); }}>Reveal file-tree.tsx</Button><Button size="sm" variant="ghost" onClick={() => setExpanded([])}>Collapse all</Button></Stack>
    </Stack>
   </div>
  </AtomSection>
  <AtomSection id="file-tree-uncontrolled" title="Uncontrolled" description="With only defaults, the tree manages selection and expansion itself. The disabled secrets file cannot be selected.">
   <div className="max-w-md px-4 py-5"><div className="p-2"><FileTree ariaLabel="Document files" defaultExpandedIds={["documents"]} onValueChange={setUncontrolled}><FileTreeFolder value="documents" name="Documents"><FileTreeFile value="notes" name="notes.md" /><FileTreeFile value="specification" name="specification.pdf" /></FileTreeFolder><FileTreeFile value="download" name="download.txt" /><FileTreeFile value="locked" name="locked.txt" disabled /></FileTree></div><p className="typ-caption mt-3">Selected: {uncontrolled ?? "none"}</p></div>
  </AtomSection>
  <AtomUsage label="FileTree" code={`<FileTree\n  ariaLabel="Project files"\n  value={selected}\n  onValueChange={setSelected}\n  expandedIds={expanded}\n  onExpandedChange={setExpanded}\n>\n  <FileTreeFolder value="src" name="src">\n    <FileTreeFolder value="components" name="components">\n      <FileTreeFile value="button" name="button.tsx" />\n      <FileTreeFile value="file-tree" name="file-tree.tsx" />\n    </FileTreeFolder>\n  </FileTreeFolder>\n  <FileTreeFile value="readme" name="README.md" />\n</FileTree>`} />
 </AtomShowcase>;
}


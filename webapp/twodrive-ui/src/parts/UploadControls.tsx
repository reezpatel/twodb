import { FilePicker, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton } from "@twodb/blocks";
import { ChevronDown, FileUp, FolderUp, Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useDrive } from "../context.tsx";
import { collectFolderInput } from "../transfers/entries.ts";
import { UploadPreflight } from "./UploadPreflight.tsx";
import type { DriveInfo } from "../api/twodrive.ts";

export function UploadControls({ drive, iconOnly = false }: { drive?: DriveInfo; iconOnly?: boolean }) {
  const { destination, start } = useDrive();
  const folder = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const [emptyFolders, setEmptyFolders] = useState<string[]>([]);
  const disabled = !drive || drive.read_only || drive.role === "view" || drive.state === "removed";
  const choose = (selected: File[]) => { setEmptyFolders([]); setFiles(selected); };
  const folderChoose = () => {
    if (!folder.current) return;
    const collected = collectFolderInput(folder.current);
    setEmptyFolders(collected.emptyFolders);
    setFiles(collected.files);
    folder.current.value = "";
  };
  return <>
    <input ref={(input) => { folder.current = input; if (input) { input.webkitdirectory = true; input.setAttribute("directory", ""); } }} hidden type="file" aria-label="Choose a folder to upload" onChange={folderChoose} />
    {iconOnly ? <FilePicker onFiles={choose}>{(open) => <IconButton data-twodrive-upload label="Upload files" size="md" variant="outline" disabled={disabled} onClick={open}><Upload className="size-3.5" strokeWidth={1.5} /></IconButton>}</FilePicker> : <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="lg" disabled={disabled} title={disabled ? "This drive is read-only or you have viewer access." : "Upload files or a folder"}><Plus /><span className="hidden sm:inline">New upload</span><span className="sm:hidden">Upload</span><ChevronDown /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <FilePicker onFiles={choose}>{(open) => <DropdownMenuItem onSelect={open}><FileUp />Choose files</DropdownMenuItem>}</FilePicker>
        <DropdownMenuItem onSelect={() => folder.current?.click()}><FolderUp />Choose a folder</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>}
    {files ? <UploadPreflight files={files} emptyFolders={emptyFolders} destination={{ ...destination, drive }} maxBytes={start.max_file_bytes} onClose={() => setFiles(null)} /> : null}
  </>;
}

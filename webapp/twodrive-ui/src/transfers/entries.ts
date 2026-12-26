import { cleanName } from "../domain.ts";

type Entry = FileSystemEntry;
type FileEntry = FileSystemFileEntry;
type DirectoryEntry = FileSystemDirectoryEntry;

function asFile(entry: FileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function readBatch(reader: FileSystemDirectoryReader): Promise<Entry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function allEntries(reader: FileSystemDirectoryReader): Promise<Entry[]> {
  const result: Entry[] = [];
  // Chromium directory readers return at most 100 entries per call.
  while (true) {
    const part = await readBatch(reader);
    if (!part.length) return result;
    result.push(...part);
  }
}

async function walk(entry: Entry, parent: string, output: File[], emptyFolders: string[]): Promise<void> {
  const name = cleanName(entry.name);
  const path = parent ? `${parent}/${name}` : name;
  if (entry.isFile) {
    const file = await asFile(entry as FileEntry);
    if (path !== file.name) {
      try { Object.defineProperty(file, "webkitRelativePath", { configurable: true, value: path }); }
      catch { Object.assign(file, { twodriveRelativePath: path }); }
    }
    output.push(file);
    return;
  }
  if (!entry.isDirectory) return;
  const children = await allEntries((entry as DirectoryEntry).createReader());
  if (!children.length) emptyFolders.push(path);
  // Sequential traversal avoids thousands of simultaneous directory handles.
  for (const child of children) await walk(child, path, output, emptyFolders);
}

export interface CollectedFiles { files: File[]; emptyFolders: string[] }

/** Uses Chromium directory entries when available, with a normal file-list fallback. */
export async function collectDrop(data: DataTransfer): Promise<CollectedFiles> {
  const entries: Entry[] = [];
  for (const item of data.items) {
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }
  if (entries.length) {
    const files: File[] = [];
    const emptyFolders: string[] = [];
    for (const entry of entries) await walk(entry, "", files, emptyFolders);
    return { files, emptyFolders };
  }
  return { files: [...data.files], emptyFolders: [] };
}

/** `webkitdirectory` preserves paths on supporting desktop browsers. */
export function collectFolderInput(input: HTMLInputElement): CollectedFiles {
  return { files: [...(input.files ?? [])], emptyFolders: [] };
}

export function uploadPath(file: File): string {
  const own = file as File & { webkitRelativePath?: string; twodriveRelativePath?: string };
  return own.twodriveRelativePath || own.webkitRelativePath || file.name;
}

import { useCallback, useEffect, useState } from "react";
import { fileToBase64, saveBase64, type EntryDto } from "../lib/drive-client";
import { useDrive } from "./useDrive";

/** Business hook: entry mutations + search/recent for the active virtual storage. */
export function useEntryActions() {
  const { client, activeStorageId, path, refreshEntries, refreshTree } = useDrive();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      if (!activeStorageId) return;
      setBusy(true);
      try {
        await fn();
        await Promise.all([refreshEntries(), refreshTree()]);
      } finally {
        setBusy(false);
      }
    },
    [activeStorageId, refreshEntries, refreshTree],
  );

  const upload = useCallback(
    (files: FileList | File[]) =>
      run(async () => {
        for (const file of Array.from(files)) {
          const target = path ? `${path}/${file.name}` : file.name;
          await client.uploadFile(activeStorageId!, target, await fileToBase64(file), file.type || undefined);
        }
      }),
    [run, client, activeStorageId, path],
  );

  const mkdir = useCallback((folderPath: string) => run(() => client.createFolder(activeStorageId!, folderPath)), [run, client, activeStorageId]);

  const rename = useCallback(
    (entryPath: string, newName: string) => run(() => client.renameEntry(activeStorageId!, entryPath, newName)),
    [run, client, activeStorageId],
  );

  const trash = useCallback((paths: string[]) => run(() => client.trashEntries(activeStorageId!, paths)), [run, client, activeStorageId]);

  const restore = useCallback((ids: string[]) => run(() => client.restoreEntries(activeStorageId!, ids)), [run, client, activeStorageId]);

  const purge = useCallback((paths: string[]) => run(() => client.purgeEntries(activeStorageId!, paths)), [run, client, activeStorageId]);

  const emptyTrash = useCallback(() => run(() => client.emptyTrash(activeStorageId!)), [run, client, activeStorageId]);

  const share = useCallback((entryPath: string) => client.createShare(activeStorageId!, entryPath), [client, activeStorageId]);

  /** Downloads through the RPC channel (base64) and saves in the browser. */
  const download = useCallback(
    async (entry: EntryDto) => {
      if (!activeStorageId) return;
      const content = await client.downloadFile(activeStorageId, entry.path);
      saveBase64(content);
    },
    [client, activeStorageId],
  );

  return { busy, upload, mkdir, rename, trash, restore, purge, emptyTrash, share, download };
}

/** Search (debounced) + recent files for the active virtual storage. */
export function useSearchRecent() {
  const { client, activeStorageId, path } = useDrive();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<EntryDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [recent, setRecent] = useState<EntryDto[]>([]);

  useEffect(() => {
    if (!activeStorageId) return;
    let cancelled = false;
    client
      .recentFiles(activeStorageId)
      .then((res) => !cancelled && setRecent(res.entries))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, activeStorageId, path]);

  useEffect(() => {
    if (!activeStorageId || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      client
        .searchFiles(activeStorageId, query.trim())
        .then((res) => {
          if (!cancelled) setResults(res.entries);
        })
        .catch(() => undefined)
        .finally(() => !cancelled && setSearching(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, activeStorageId, query]);

  return { query, setQuery, results, searching, recent };
}

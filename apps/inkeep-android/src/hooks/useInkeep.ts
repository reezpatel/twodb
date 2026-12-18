import { useCallback, useEffect, useState } from "react";
import { api, assetUrl } from "../lib/client";
import type { Board, Pin } from "../lib/types";
import { useApp } from "../state/AppProvider";

export function useBoards() {
  const { dataVersion } = useApp();
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setBoards(await api.listBoards());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load boards");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, dataVersion]);

  const create = useCallback(async (name: string, description?: string) => {
    const b = await api.createBoard({ name, description });
    setBoards((prev) => [b, ...(prev ?? [])]);
    return b;
  }, []);

  const rename = useCallback(async (id: string, name: string) => {
    const b = await api.updateBoard(id, { name });
    setBoards((prev) => (prev ?? []).map((x) => (x.id === id ? b : x)));
  }, []);

  const remove = useCallback(async (id: string) => {
    await api.deleteBoard(id);
    setBoards((prev) => (prev ?? []).filter((x) => x.id !== id));
  }, []);

  return { boards, error, loading, refresh, create, rename, remove };
}

export function usePins(boardId?: string, tag?: string) {
  const { dataVersion } = useApp();
  const [pins, setPins] = useState<Pin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPins(await api.listPins(boardId, tag));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load pins");
    } finally {
      setLoading(false);
    }
  }, [boardId, tag]);

  useEffect(() => {
    setPins(null);
    void refresh();
  }, [refresh, dataVersion]);

  const create = useCallback(async (input: Parameters<typeof api.createPin>[0]) => {
    const p = await api.createPin(input);
    setPins((prev) => [p, ...(prev ?? [])]);
    return p;
  }, []);

  const update = useCallback(async (id: string, patch: Parameters<typeof api.updatePin>[1]) => {
    const p = await api.updatePin(id, patch);
    setPins((prev) => (prev ?? []).map((x) => (x.id === id ? p : x)));
    return p;
  }, []);

  const remove = useCallback(async (id: string) => {
    await api.deletePin(id);
    setPins((prev) => (prev ?? []).filter((x) => x.id !== id));
  }, []);

  return { pins, error, loading, refresh, create, update, remove };
}

export function useTags() {
  const { dataVersion } = useApp();
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  useEffect(() => {
    api.listTags().then(setTags).catch(() => setTags([]));
  }, [dataVersion]);
  return tags;
}

/**
 * Resolves a pin's hero image / media / favicon to a displayable URL.
 *
 * Preferred: the presigned GET URL carried on the pin (`mediaUrl` / `imageUrl` / `faviconUrl`) — the WebView
 * fetches the bytes straight from object storage, so video can range-seek and nothing is buffered through the
 * gateway. These expire (15 min); callers re-run this hook whenever `dataVersion` bumps (focus/resume/reload),
 * which re-fetches the pins with fresh URLs.
 *
 * Fallback (older server, no URL on the DTO): auth'd fetch → blob URL, revoked on change.
 */
export function usePinArt(pin: Pin, kind: "image" | "media" | "favicon") {
  const wanted = kind === "image" ? pin.hasImage : kind === "media" ? pin.hasMedia : pin.hasFavicon;
  const signed = kind === "image" ? pin.imageUrl : kind === "media" ? pin.mediaUrl : pin.faviconUrl;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) {
      setUrl(null);
      return;
    }
    if (signed) {
      setUrl(signed);
      return;
    }
    let alive = true;
    let objectUrl: string | null = null;
    assetUrl(`pins/${pin.id}/${kind}`).then((u: string | null) => {
      if (!alive) {
        if (u) URL.revokeObjectURL(u);
        return;
      }
      objectUrl = u;
      setUrl(u);
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pin.id, wanted, kind, signed]);
  return url;
}


import { useCallback, useEffect, useState } from "react";
import type { MediaCarouselItem } from "@twodb/blocks";
import { api } from "../lib/client";
import type { Board, Pin } from "../lib/types";
import { useApp } from "../state/AppProvider";

export function useBoards() {
  const { booted, session, dataVersion } = useApp();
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
    if (!booted || !session) return;
    void refresh();
  }, [refresh, booted, session, dataVersion]);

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
  const { booted, session, dataVersion } = useApp();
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
    setError(null);
    if (!booted || !session) return;
    void refresh();
  }, [refresh, booted, session, dataVersion]);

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
  const { booted, session, dataVersion } = useApp();
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  useEffect(() => {
    api
      .listTags()
      .then(setTags)
      .catch(() => setTags([]));
  }, [booted, session, dataVersion]);
  return tags;
}

/**
 * A pin's attachment as a displayable URL — the presigned GET carried on the pin (`mediaUrl` / `imageUrl` /
 * `faviconUrl`). The WebView fetches the bytes straight from object storage, so video can range-seek and
 * nothing is buffered through the gateway. URLs expire after 15 min; callers re-fetch pins (fresh URLs)
 * whenever `dataVersion` bumps (focus/resume/reload), so no per-asset state is needed here.
 *
 * Returns null when the pin has no such asset, or the server could not sign one (never render a broken image).
 */
export function usePinArt(pin: Pin, kind: "image" | "media" | "favicon"): string | null {
  const wanted = kind === "image" ? pin.hasImage : kind === "media" ? pin.hasMedia : pin.hasFavicon;
  if (!wanted) return null;
  return kind === "image" ? pin.imageUrl : kind === "media" ? pin.mediaUrl : pin.faviconUrl;
}

/**
 * A pin's media as carousel slides: every signed asset, else the fetched preview image for link pins.
 * `assets` is typed as always present, but an app build can talk to a server that predates the asset
 * list (or a cached DTO) — then the pin falls back to its single `mediaUrl`, exactly as before.
 */
export function pinSlides(pin: Pin): MediaCarouselItem[] {
  const slides: MediaCarouselItem[] = (pin.assets ?? []).flatMap((a) =>
    a.url
      ? [{ id: a.id, kind: a.kind, src: a.url, alt: pin.title ?? "pin media", fileName: a.fileName ?? undefined, size: a.size, contentType: a.contentType }]
      : [],
  );
  if (slides.length === 0 && pin.mediaUrl) {
    const kind = pin.mediaContentType?.startsWith("video/") ? "video" : "image";
    slides.push({ id: `media-${pin.id}`, kind, src: pin.mediaUrl, alt: pin.title ?? "pin media" });
  }
  if (slides.length === 0 && pin.imageUrl) slides.push({ id: `preview-${pin.id}`, kind: "image", src: pin.imageUrl, alt: pin.title ?? pin.url ?? "pin" });
  return slides;
}

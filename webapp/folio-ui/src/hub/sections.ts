import { newId, type Space, type SpaceId } from "@twodb/app-kit/lib";
import { useCallback, useState } from "react";

export interface FolioSection {
  id: string;
  name: string;
  space: SpaceId;
}
interface Stored {
  sections: FolioSection[];
  defaults: Record<string, { name?: string; deleted?: boolean }>;
}
const keyOf = (workspace: string) => `folio.sections.${workspace}`;
export function readSections(workspace: string): Stored {
  try {
    const data = JSON.parse(localStorage.getItem(keyOf(workspace)) ?? "{}") as Partial<Stored>;
    return {
      sections: Array.isArray(data.sections) ? data.sections.filter((x): x is FolioSection => !!x && typeof x.id === "string" && typeof x.name === "string" && typeof x.space === "string") : [],
      defaults: data.defaults && typeof data.defaults === "object" ? data.defaults : {},
    };
  } catch { return { sections: [], defaults: {} }; }
}
export function sectionsOf(spaces: Space[] | undefined, stored: Stored): FolioSection[] {
  return spaces?.flatMap((space): FolioSection[] => {
    const standard = stored.defaults[space.id];
    return [
      ...(standard?.deleted ? [] : [{ id: `space-${space.id}`, name: standard?.name?.trim() || space.name, space: space.id }]),
      ...stored.sections.filter((section) => section.space === space.id),
    ];
  }) ?? [];
}

/** Navigation only. A section does not combine spaces, and its linked space cannot be reassigned. */
export function useSections(workspace: string, spaces: Space[] | undefined) {
  const [stored, setStored] = useState<Stored>(() => readSections(workspace));
  const sections = sectionsOf(spaces, stored);
  const save = useCallback((change: (current: Stored) => Stored) => {
    setStored((current) => {
      const next = change(current);
      try { localStorage.setItem(keyOf(workspace), JSON.stringify(next)); } catch { /* Private windows can refuse storage. */ }
      return next;
    });
  }, [workspace]);
  const add = useCallback((name: string, space: SpaceId) => {
    const section: FolioSection = { id: newId(), name, space };
    save((current) => ({ ...current, sections: [...current.sections, section] }));
    return section;
  }, [save]);
  const rename = useCallback((id: string, name: string) => save((current) => {
    if (id.startsWith("space-")) return { ...current, defaults: { ...current.defaults, [id.slice(6)]: { ...current.defaults[id.slice(6)], name } } };
    return { ...current, sections: current.sections.map((section) => section.id === id ? { ...section, name } : section) };
  }), [save]);
  const remove = useCallback((id: string) => save((current) => {
    if (id.startsWith("space-")) return { ...current, defaults: { ...current.defaults, [id.slice(6)]: { ...current.defaults[id.slice(6)], deleted: true } } };
    return { ...current, sections: current.sections.filter((section) => section.id !== id) };
  }), [save]);
  return { sections, add, rename, remove };
}


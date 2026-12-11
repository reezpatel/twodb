import { FilterChipBar } from "@twodb/blocks";
import { useEffect, useState } from "react";
import { useInkeep } from "../state/InkeepProvider";

/** Tag filter for the board's pins. Hidden when no tags exist. */
export function TagFilterBar({ activeTag, onSelect }: { activeTag: string | undefined; onSelect: (tag: string | undefined) => void }) {
  const { client } = useInkeep();
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  useEffect(() => {
    void client
      .listTags()
      .then(setTags)
      .catch(() => {});
  }, [client]);
  if (tags.length === 0) return null;
  return <FilterChipBar options={tags.map((t) => ({ value: t.tag, label: `#${t.tag}`, count: t.count }))} value={activeTag} onChange={onSelect} />;
}

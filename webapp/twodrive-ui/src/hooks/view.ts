import { useState } from "react";

export function useSelection() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const clear = () => setSelected(new Set());
  const select = (id: string, additive = false) => {
    setSelected((before) => {
      const next = additive ? new Set(before) : new Set<string>();
      if (additive && next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const all = (ids: string[]) => setSelected((before) => ids.every((id) => before.has(id)) ? new Set() : new Set(ids));
  return { selected, select, all, clear, setSelected };
}

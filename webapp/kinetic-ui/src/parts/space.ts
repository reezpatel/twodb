import type { SpaceId } from "@twodb/app-kit";
import { useState } from "react";
import { useKinetic } from "./context.tsx";

/** For methods that make something new, which is in exactly one space. */
export function useAnySpace(first?: SpaceId) {
  const { spaces } = useKinetic();
  const [space, setSpace] = useState<SpaceId>(first ?? spaces[0]!.id);
  return { space, setSpace, options: spaces.map((s) => ({ value: s.id as string, label: s.name })) };
}

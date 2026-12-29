import type { ContentProps } from "@twodb/app-kit/hub";
import { webHost } from "@twodb/app-kit/web";
import { useMemo } from "react";
import { Fincal } from "./Fincal.tsx";
import { AREAS, type Area, type Methods } from "./host.ts";

export default function FincalHub({ workspace, me, base }: ContentProps) {
  const host = useMemo(() => webHost<Methods, Area>(workspace, [], AREAS), [workspace]);
  return <Fincal host={host} me={me} base={base} />;
}

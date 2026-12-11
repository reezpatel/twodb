import { SegmentedControl } from "@twodb/blocks";
import { PackageMinus, PackagePlus, ScanSearch, Waypoints } from "lucide-react";
import type { ScanMode } from "../ScanContext";

const MODES: { id: ScanMode; label: string; icon: typeof ScanSearch }[] = [
  { id: "lookup", label: "Find", icon: ScanSearch },
  { id: "putaway", label: "Put away", icon: Waypoints },
  { id: "stockIn", label: "+1 In", icon: PackagePlus },
  { id: "stockOut", label: "−1 Out", icon: PackageMinus },
];

export function ModeTabs({ mode, onChange }: { mode: ScanMode; onChange: (m: ScanMode) => void }) {
  return (
    <SegmentedControl
      aria-label="Scanner mode"
      className="flex w-full border-white/10 bg-white/10 p-1 backdrop-blur [&_button]:flex-1 [&_button[aria-pressed=false]]:text-white/75 [&_button[aria-pressed=true]]:bg-white [&_button[aria-pressed=true]]:text-black"
      options={MODES.map((m) => ({ value: m.id, label: m.label, icon: <m.icon className="size-3.5" /> }))}
      value={mode}
      onChange={onChange}
    />
  );
}

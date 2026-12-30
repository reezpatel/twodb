import { useState } from "react";
import { Badge, Stack } from "@twodb/blocks/atoms";
import { AllocationSlider, type AllocationSegment } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const segments: AllocationSegment[] = [
 { id: "rent", label: "Rent", color: "info", min: 10 },
 { id: "food", label: "Food", color: "success", min: 5 },
 { id: "savings", label: "Savings", color: "ion", min: 5 },
 { id: "fun", label: "Fun", color: "ion" },
];
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

export function AllocationSliderExample() {
 const [values, setValues] = useState([40, 25, 20, 15]);
 const [committed, setCommitted] = useState([40, 25, 20, 15]);
 const [locks, setLocks] = useState<string[]>([]);
 return <AtomShowcase category="compound" title="Allocation Slider" description="Split 100% across colored segments with draggable dividers, minimum shares, locks, and keyboard controls.">
  <AtomSection id="allocation-slider-editable" title="Editable" description="Drag a divider to trade share between its nearest unlocked neighbors. Focus it and use Arrow keys for one step, Shift + Arrow for ten, Home or End for the limits, and double-click to equalize the pair.">
   <div className="grid gap-6 px-4 py-5 xl:grid-cols-[minmax(0,34rem)_1fr] xl:items-center"><AllocationSlider title="Monthly budget" segments={segments} value={values} lockedIds={locks} onValueChange={setValues} onValueCommit={setCommitted} onLockedChange={(id, locked) => setLocks((current) => locked ? [...current, id] : current.filter((item) => item !== id))} total={80000} formatAmount={(amount) => money.format(amount)} /><Stack gap="sm"><Badge size="sm" tone="success">Controlled value</Badge><p className="typ-code break-all">{values.join(" / ")}</p><p className="typ-caption">Committed: {committed.join(" / ")}</p><p className="typ-body-muted">Locked shares keep their value; a divider beside them finds the nearest editable receiver on each side.</p></Stack></div>
  </AtomSection>
  <AtomSection id="allocation-slider-modes" title="Disabled and read-only" description="Disabled keeps controls visible but inactive. Read-only removes editing handles and lock actions while retaining the visual lock state."><div className="grid gap-6 px-4 py-5 lg:grid-cols-2"><Stack gap="sm"><p className="typ-caption-strong">Disabled</p><AllocationSlider title="Assigned budget" segments={segments} defaultValue={[40, 25, 20, 15]} total={80000} formatAmount={(amount) => money.format(amount)} mode="disabled" /></Stack><Stack gap="sm"><p className="typ-caption-strong">Read-only</p><AllocationSlider title="Published allocation" segments={segments} defaultValue={[40, 25, 20, 15]} lockedIds={["rent", "savings"]} total={80000} formatAmount={(amount) => money.format(amount)} mode="readOnly" /></Stack></div></AtomSection>
  <AtomSection id="allocation-slider-fractional" title="Fractional steps" description="A custom step supports finer allocation. Minimum shares and the 100% total remain enforced."><div className="max-w-xl px-4 py-5"><AllocationSlider title="Computing resources" segments={[{ id: "api", label: "API", color: "info" }, { id: "workers", label: "Workers", color: "success" }, { id: "reserved", label: "Reserved", color: "warning", min: 10 }]} defaultValue={[45, 35, 20]} step={0.5} showReset={false} /></div></AtomSection>
  <AtomUsage label="AllocationSlider" code={`import { AllocationSlider } from "@twodb/blocks/compound";\n\n<AllocationSlider\n  title="Monthly budget"\n  segments={segments}\n  value={shares}\n  onValueChange={setShares}\n  lockedIds={lockedIds}\n  onLockedChange={setLocked}\n  total={80000}\n  formatAmount={formatINR}\n  mode="editable" // "disabled" | "readOnly"\n/>`} />
 </AtomShowcase>;
}

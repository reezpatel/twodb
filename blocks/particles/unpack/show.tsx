import { Alert, Button, EmptyState, Skeleton, Stack, Text } from "../../src";
import { Package } from "lucide-react";
import { categoryNames } from "./mock";
import type { ScreenProps } from "./types";

export function States({ state, area, children }: Pick<ScreenProps, "state"> & { area: string; children: React.ReactNode }) {
  if (state === "loading") return <Stack gap="md" aria-label={`Loading ${area}`}><Skeleton className="h-10 w-56" /><Skeleton className="h-28" /><Skeleton className="h-64" /></Stack>;
  if (state === "error") return <Alert tone="danger" icon action={{ label: "Try again", onClick: () => {} }}>The {area} could not be loaded. The saved copy is still on this device.</Alert>;
  if (state === "not-found") return <EmptyState icon={<Package />} title={`${area} not found`} description="It may have been deleted on another device. Return to the inventory and choose another." />;
  return children;
}
export function Offline({ state }: Pick<ScreenProps, "state">) { return state === "offline" ? <Alert tone="warning" icon title="Working offline">Changes are saved in the encrypted local inventory and sync when this device reconnects.</Alert> : null; }
export function category(id: string) { return categoryNames[id] ?? id; }
export const qty = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 3 });
export const money = (n: number) => n.toLocaleString(undefined, { style: "currency", currency: "USD" });
export function MockButton({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) { return <Button variant="outline" size="sm" onClick={onClick}>{children}<Text variant="caption">mock</Text></Button>; }

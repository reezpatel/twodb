import type { ReactNode } from "react";
import { EmptyState } from "@twodb/blocks";

export function PlaceholderPage({ title, icon, description }: { title: string; icon: ReactNode; description?: string }) {
  return <EmptyState size="fill" icon={icon} title={title} description={description} />;
}

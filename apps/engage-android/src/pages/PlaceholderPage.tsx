import type { ReactNode } from "react";
import { EmptyState, PageHeader } from "@twodb/blocks";

/** Mail, Calendar and Contacts are not in the app yet. */
export function PlaceholderPage({ title, icon }: { title: string; icon: ReactNode }) {
  return (
    <div className="flex h-full flex-col px-4 pt-4">
      <PageHeader title={title} />
      <EmptyState size="fill" icon={icon} title={`${title} is coming soon`} description="Only text messages are available in this version." />
    </div>
  );
}

import type { ReactNode } from "react";
import { Badge } from "@twodb/blocks/atoms";
import { CodePreview } from "@twodb/blocks/compound";

/** Shared full-width gallery frame used by the atom showcases. */
export function AtomShowcase({ title, description, category = "atoms", children }: { title: string; description: string; category?: "atoms" | "elements" | "compound"; children: ReactNode }) {
 return (
  <div data-slot="atom-showcase" className="w-full">
   <header className="border-b border-outline bg-paper px-4 py-5 sm:px-6">
    <div className="mx-auto max-w-7xl">
     <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h4>{title}</h4><p className="typ-body-muted mt-1">{description}</p></div>
      <code className="typ-code">@twodb/blocks/{category}</code>
     </div>
    </div>
   </header>
   <main className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6 sm:py-6">{children}</main>
  </div>
 );
}

export function AtomSection({ id, title, description, count, children }: { id: string; title: string; description?: string; count?: number; children: ReactNode }) {
 return (
  <section aria-labelledby={id} className="overflow-hidden rounded-lg border border-outline bg-card">
   <header className="flex min-h-10 items-center justify-between gap-3 border-b border-outline px-3 py-2"><p id={id} className="typ-caption-strong uppercase tracking-wider">{title}</p>{count !== undefined ? <Badge size="sm">{count}</Badge> : null}</header>
   {description ? <p className="typ-hint border-b border-outline px-3 py-2">{description}</p> : null}
   {children}
  </section>
 );
}

export function AtomUsage({ label, code }: { label: string; code: string }) {
 return <AtomSection id="usage" title="Usage"><CodePreview label={label} fileName={`${label}.tsx`} code={code} className="rounded-none border-0" /></AtomSection>;
}


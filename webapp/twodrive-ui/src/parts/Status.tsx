import { Alert, Page, Stack, Text } from "@twodb/blocks";
import { FileQuestion } from "lucide-react";
import { messageOf } from "@twodb/app-kit";

export function LoadingRows({ count = 5 }: { count?: number }) {
  return <div className="grid gap-2" role="status" aria-label="Loading files"><span className="sr-only">Loading…</span>{Array.from({ length: count }, (_, index) => <div key={index} className="flex h-14 animate-pulse items-center gap-3 rounded-md border border-outline px-4 motion-reduce:animate-none"><div className="size-6 rounded bg-elevation-3" /><div className="grid flex-1 gap-2"><div className="h-2.5 w-2/5 rounded bg-elevation-3" /><div className="h-2 w-1/4 rounded bg-elevation-3" /></div></div>)}</div>;
}

export function Problem({ error, retry, notFound = false }: { error: unknown; retry(): void; notFound?: boolean }) {
  return <Page width="narrow" padding="lg"><Stack gap="lg" align="center" padding="lg"><FileQuestion className="size-10 text-ink-muted" aria-hidden /><Text as="h1" variant="title">{notFound ? "This item is unavailable" : "TwoDrive could not load this view"}</Text><Alert tone="danger" action={{ label: "Try again", onClick: retry }}>{notFound ? "It may have moved, been deleted, or you may no longer have access." : messageOf(error)}</Alert></Stack></Page>;
}

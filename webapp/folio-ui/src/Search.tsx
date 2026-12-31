import { Loaded, useSettled } from "@twodb/app-kit";
import { EmptyState, FindDialog, Input, OpenRow, OpenRows, Page, PageIcon, Stack } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { Found } from "./api/folio.ts";
import { nameOf } from "./lib/tree.ts";
import { useFolio } from "./parts/context.tsx";
import { useRead } from "./parts/data.ts";

const about = (f: Found) => [f.path.map((t) => t || "Untitled").join(" / "), f.part].filter(Boolean).join(" · ") || undefined;
const ALL = "all";

/** Finds a page from anywhere. Without a word, those that were edited last. */
export function FindPage({ onClose }: { onClose: () => void }) {
  const { tree, openPage, go } = useFolio();
  const [text, setText] = useState("");
  const typed = text.trim();
  const settled = useSettled(typed, 150);
  const found = useRead("found", "folio.search", { typed: settled, count: 20 }, !!settled);
  const options = useMemo(() => {
    const row = (p: { id: string; title: string; icon: string }, where?: string) => ({ id: p.id, label: nameOf(p), icon: <PageIcon icon={p.icon} />, about: where });
    const names = (id: string) => tree.path(id).map(nameOf).join(" / ") || undefined;
    if (!typed) return tree.pages.filter((p) => !p.copying).toSorted((a, b) => b.edited_at - a.edited_at).slice(0, 12).map((p) => row(p, names(p.id)));
    // By their titles at once, until the server has looked into the text too.
    const words = typed.toLowerCase().split(/\s+/);
    const quick = () => tree.pages.filter((p) => !p.copying && words.every((w) => p.title.toLowerCase().includes(w))).slice(0, 20).map((p) => row(p, names(p.id)));
    const all = settled === typed && found.data ? found.data.map((f) => row(f, about(f))) : quick();
    return all.length ? [...all, { id: ALL, label: `All results for “${typed}”`, icon: <Search />, about: undefined }] : [];
  }, [tree, typed, settled, found.data]);
  return (
    <FindDialog
      title="Find a page"
      placeholder="Find a page"
      text={text}
      onText={setText}
      options={options}
      empty={!typed ? "No page yet." : settled !== typed || found.isFetching ? "Searching…" : found.error ? "The search does not work at the moment." : "Nothing found."}
      onPick={(id, newTab) => {
        onClose();
        if (id === ALL) go(`/search?text=${encodeURIComponent(typed)}`);
        else openPage(id, newTab);
      }}
      onClose={onClose}
    />
  );
}

/** `/search?text=..`: titles and texts of the space. */
export function SearchPage() {
  const { openPage, space } = useFolio();
  const [query, setQuery] = useSearchParams();
  const asked = query.get("text") ?? "";
  const [text, setText] = useState(asked);
  const settled = useSettled(text.trim(), 300);
  useEffect(() => {
    if (settled !== asked) setQuery((query) => { if (settled) query.set("text", settled); else query.delete("text"); return query; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- after typing
  }, [settled]);
  const client = useQueryClient();
  useEffect(() => () => void client.removeQueries({ queryKey: ["folio-space", space.id, "found"], type: "inactive" }), [client, space.id]);
  const found = useRead("found", "folio.search", { typed: asked, count: 100 }, !!asked);
  return (
    <Page as="div" width="narrow">
      <Stack gap="md">
        <Input type="search" size="lg" aria-label="Search this space" placeholder="Search titles and texts" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        {asked ? (
          <Loaded of={found}>
            {(all) =>
              all.length ? (
                <OpenRows label="Found">
                  {all.map((f) => (
                    <OpenRow key={f.id} title={nameOf(f)} description={about(f)} lines={2} media={<PageIcon icon={f.icon} />} onOpen={() => openPage(f.id)} />
                  ))}
                </OpenRows>
              ) : (
                <EmptyState icon={<Search />} title="Nothing found" description="All words have to be on the same page." />
              )
            }
          </Loaded>
        ) : (
          <EmptyState icon={<Search />} title="Search this space" description="Other spaces have their own search." />
        )}
      </Stack>
    </Page>
  );
}

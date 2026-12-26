import { Button, Input } from "@twodb/blocks";
import { useEffect, useRef, useState } from "react";
import type { SearchPage, SearchResult } from "../api/keeper.generated";
import { message } from "../messages";
import { Empty, ErrorNotice } from "./Common";

export function SearchView(): React.JSX.Element {
  const [text, setText] = useState("");
  const [page, setPage] = useState<SearchPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    if (!text.trim()) { setPage(null); setError(null); return; }
    const timer = setTimeout(() => {
      setLoading(true);
      void message<SearchPage>({ type: "search", text, scope: "all" }).then((result) => { if (generation.current === current) { setPage(result); setError(null); } }).catch((reason: unknown) => { if (generation.current === current) setError(reason instanceof Error ? reason.message : "Search failed."); }).finally(() => { if (generation.current === current) setLoading(false); });
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  return <section className="keeper-section" aria-label="Search Keeper">
    <Input type="search" value={text} maxLength={200} onChange={(event) => setText(event.target.value)} placeholder="Search bookmarks and pins" aria-label="Search bookmarks and pins" />
    <ErrorNotice error={error} />
    {loading ? <Empty>Searching…</Empty> : null}
    {!loading && text && page?.results.length === 0 ? <Empty>No results in your private library or visible boards.</Empty> : null}
    {!text ? <Empty>Search is online, bounded to 50 results, and checked by the hub.</Empty> : null}
    <div>{page?.results.map((result, index) => <SearchRow key={searchKey(result, index)} result={result} />)}</div>
  </section>;
}
function SearchRow({ result }: { result: SearchResult }): React.JSX.Element | null {
  const item = searchItem(result);
  if (!item.url) return <div className="keeper-result"><span>{item.title}</span><span className="keeper-muted">Note pin</span></div>;
  return <div className="keeper-result"><Button variant="ghost" align="start" onClick={() => void message({ type: "open", url: item.url! })}>{item.title || item.url}</Button><span className="keeper-muted">{item.meta}</span></div>;
}
export function searchItem(result: SearchResult): { title: string; url: string | null; meta: string } {
  if ("Bookmark" in result) return { title: result.Bookmark.title, url: result.Bookmark.url, meta: `Bookmark · ${host(result.Bookmark.url)}` };
  return { title: result.Pin.pin.title, url: result.Pin.pin.url || null, meta: `Pin · ${result.Pin.board_name}` };
}
function searchKey(result: SearchResult, index: number): string { return "Bookmark" in result ? result.Bookmark.id : `${result.Pin.pin.id}-${index}`; }
function host(url: string): string { try { return new URL(url).hostname; } catch { return "Saved link"; } }

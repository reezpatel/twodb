import { useEffect, useState } from "react";
import { Button } from "@twodb/blocks";
import type { Capture } from "../sync/engine";
import { useKeeper } from "../ui/useKeeper";
import { CaptureForm } from "../ui/CaptureForm";
import { Empty, ErrorNotice, Header } from "../ui/Common";
import { Issues } from "../ui/Issues";
import { SearchView } from "../ui/Search";
import { Backups } from "../ui/Backups";
import { Diagnostics } from "../options/Options";
import "../styles.css";

export function SidePanel(): React.JSX.Element {
  const { state, loading, error, reload } = useKeeper(true);
  const [tab, setTab] = useState<"search" | "recovery" | "diagnostics">("search");
  const [capture, setCapture] = useState<Capture | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const url = params.get("url");
    if (url) setCapture({ url, title: params.get("title") ?? url, favicon: null });
    else if (params.get("capture")) void chrome.tabs.query({ active: true, currentWindow: true }).then(([active]) => { if (active?.url) setCapture({ url: active.url, title: active.title ?? active.url, favicon: null }); });
  }, []);
  if (loading || !state) return <main className="keeper-shell"><Header state={state} /><Empty>Opening Keeper…</Empty></main>;
  return <main className="keeper-shell"><Header state={state} large /><div className="keeper-container keeper-stack"><ErrorNotice error={error} />
    {capture ? <CaptureForm state={state} initialKind={new URLSearchParams(location.search).get("capture") === "bookmark" ? "bookmark" : "pin"} initialCapture={capture} onSaved={() => setCapture(null)} /> : null}
    <div className="keeper-tabs" role="tablist"><button role="tab" aria-selected={tab === "search"} onClick={() => setTab("search")}>Library search</button><button role="tab" aria-selected={tab === "recovery"} onClick={() => setTab("recovery")}>Recovery</button><button role="tab" aria-selected={tab === "diagnostics"} onClick={() => setTab("diagnostics")}>Diagnostics</button></div>
    {tab === "search" ? <SearchView /> : tab === "recovery" ? <><Issues state={state} reload={reload} /><Backups state={state} /></> : <Diagnostics state={state} />}
    <Button variant="secondary" onClick={() => void chrome.runtime.openOptionsPage()}>Open settings</Button>
  </div></main>;
}

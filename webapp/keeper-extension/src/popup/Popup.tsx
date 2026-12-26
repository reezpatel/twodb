import { Button } from "@twodb/blocks";
import { useState } from "react";
import { message } from "../messages";
import type { Capture } from "../sync/engine";
import { useKeeper } from "../ui/useKeeper";
import { CaptureForm } from "../ui/CaptureForm";
import { Empty, ErrorNotice, Header, SavedNotice, Status } from "../ui/Common";
import { SearchView } from "../ui/Search";
import "../styles.css";

export function Popup(): React.JSX.Element {
  const { state, loading, error, reload, run, busy } = useKeeper(true);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [kind, setKind] = useState<"bookmark" | "pin">("pin");
  const [tab, setTab] = useState<"save" | "search">("save");
  const [notice, setNotice] = useState<string | null>(null);
  if (loading || !state) return <main className="keeper-shell popup-shell"><Header state={state} /><div className="keeper-content"><ErrorNotice error={error} /><Empty>Loading Keeper…</Empty></div></main>;
  if (!state.profile && !state.pairing) return <main className="keeper-shell popup-shell"><Header state={state} /><div className="keeper-content"><ErrorNotice error={error} /><section className="keeper-section"><h2>Connect your own hub</h2><p className="keeper-muted">Pair a revocable, Keeper-only device key. Select Chrome roots in settings after approval.</p><Button onClick={() => void message({ type: "options.open" })}>Set up Keeper</Button></section></div></main>;
  const save = async (selected: "bookmark" | "pin"): Promise<void> => {
    setKind(selected); setTab("save"); setNotice(null);
    const result = await run(async () => {
      if (!state.overview) await message({ type: "overview" });
      return message<Capture>({ type: "capture" });
    });
    if (result) setCapture(result);
  };
  return <main className="keeper-shell popup-shell">
    <Header state={state} />
    <div className="keeper-content">
      <ErrorNotice error={error ?? (state.diagnostics.last_error_code === "keeper.profile_revoked" ? state.diagnostics.last_error : null)} />
      <SavedNotice text={notice} />
      <div className="keeper-tabs" role="tablist"><button role="tab" aria-selected={tab === "save"} onClick={() => setTab("save")}>Quick save</button><button role="tab" aria-selected={tab === "search"} onClick={() => setTab("search")}>Search</button></div>
      {state.pairing ? <section className="keeper-section"><Status state={state} /><div className="keeper-code">{state.pairing.code}</div><p className="keeper-muted">Approve this code in your signed-in TwoDB web or Mac app. Pairing survives popup closure.</p><Button loading={busy} onClick={() => void run(() => message({ type: "pair.poll" }))}>Check approval</Button><Button variant="secondary" onClick={() => void run(() => message({ type: "pair.permission" }))}>Allow hub access</Button></section> : null}
      {tab === "save" ? <>
        <div className="keeper-action-grid"><Button variant="secondary" onClick={() => void save("pin")}>Save current website as a pin</Button><Button variant="secondary" onClick={() => void save("bookmark")}>Bookmark current tab</Button></div>
        {capture ? <CaptureForm key={`${kind}-${capture.url}`} state={state} initialKind={kind} initialCapture={capture} onSaved={() => { setNotice("Saved to Keeper"); void reload(); }} /> : null}
        {state.drafts.filter((draft) => draft.status === "failed" || draft.status === "not_saved").map((draft) => <section className="keeper-section" key={draft.id}><div className="keeper-row"><strong>Not saved</strong><Button size="sm" variant="secondary" onClick={() => void run(() => message({ type: "draft.retry", id: draft.id }))}>Retry</Button></div><span className="keeper-muted">{draft.params.title}</span><ErrorNotice error={draft.error} /><Button size="sm" variant="ghost" onClick={() => void run(() => message({ type: "draft.discard", id: draft.id }))}>Discard draft</Button></section>)}
      </> : <SearchView />}
      <footer className="keeper-row"><Status state={state} /><button className="keeper-muted" style={{ border: 0, background: "none" }} onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html") })}>Issues & recovery</button></footer>
    </div>
  </main>;
}

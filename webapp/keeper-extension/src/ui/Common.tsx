import { Button } from "@twodb/blocks";
import { Bookmark, Check, CircleAlert, LoaderCircle, Pin, RefreshCw, Settings } from "lucide-react";
import type { KeeperState } from "../state";
import { stateLabel } from "./useKeeper";
import { message } from "../messages";

export function Header({ state, large = false }: { state: KeeperState | null; large?: boolean }): React.JSX.Element {
  return <header className="keeper-header">
    <span className="keeper-mark"><Bookmark size={16} aria-hidden /></span>
    <div style={{ flex: 1, minWidth: 0 }}><div className="keeper-title">Keeper</div>{large ? <div className="keeper-subtitle">Private bookmarks & curated pins</div> : <Status state={state} />}</div>
    {state?.diagnostics.syncing ? <LoaderCircle size={16} className="animate-spin" aria-label="Syncing" /> : null}
    <Button variant="ghost" size="iconSm" aria-label="Sync now" disabled={!state?.credential || state.disconnected} onClick={() => void message({ type: "sync" })}><RefreshCw /></Button>
    <Button variant="ghost" size="iconSm" aria-label="Keeper settings" onClick={() => void message({ type: "options.open" })}><Settings /></Button>
  </header>;
}
export function Status({ state }: { state: KeeperState | null }): React.JSX.Element {
  const label = state ? stateLabel(state) : "Loading";
  const good = state?.diagnostics.state === "idle" || state?.diagnostics.state === "syncing";
  const bad = state?.diagnostics.state === "revoked" || state?.diagnostics.state === "attention";
  return <span className="keeper-status"><span className={`keeper-dot ${good ? "good" : bad ? "bad" : ""}`} />{label}{state && state.diagnostics.open_issues > 0 ? ` · ${state.diagnostics.open_issues} issue${state.diagnostics.open_issues === 1 ? "" : "s"}` : ""}</span>;
}
export function ErrorNotice({ error }: { error: string | null }): React.JSX.Element | null {
  return error ? <div className="keeper-row keeper-error" role="alert"><CircleAlert size={16} style={{ flexShrink: 0 }} /><span>{error}</span></div> : null;
}
export function SavedNotice({ text }: { text: string | null }): React.JSX.Element | null {
  return text ? <div className="keeper-row keeper-success" role="status"><Check size={16} /><span>{text}</span></div> : null;
}
export function Empty({ children }: { children: React.ReactNode }): React.JSX.Element { return <div className="keeper-muted" style={{ textAlign: "center", padding: 16 }}>{children}</div>; }
export { Pin };

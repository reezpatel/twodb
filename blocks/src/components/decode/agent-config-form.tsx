import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Loader2, MonitorSmartphone } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { Checkbox } from "../ui/form/checkbox";
import { Check as CheckIcon } from "lucide-react";
import { ToggleChip } from "../ui/toggle-chip/toggle-chip";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog/dialog";
import { ModelPicker, type ModelEntry, type ModelProvider } from "../ai-code/model-picker";
import { cn } from "../../lib/utils";
import { FolderPicker, type FolderEntry } from "./folder-picker";

/* ---------- types (structural, so decode and kinetic can pass their own client shapes) ---------- */

export interface AgentConfigModel {
  id: string;
  name: string;
  connection: string;
  contextWindow: number | null;
  thinking?: boolean;
}
export interface AgentConfigTool {
  name: string;
  description: string;
}
export interface AgentConfigRunner {
  name: string;
  status: string;
}
export interface AgentConfigSpace {
  id: string;
  name: string;
}

export interface AgentConfigValue {
  tools: string[];
  model: string | null;
  runner: string | null;
  directory: string | null;
  spaceIds: string[];
  compactPercent: number | null;
  compactTokens: number | null;
}

export interface AgentConfigFormProps {
  /** Current saved values. */
  value: AgentConfigValue;
  /** Directory agents have a fixed runner/directory. */
  fixed?: boolean;
  models: AgentConfigModel[];
  /** Built-in tool catalogue; `null` while loading. */
  toolCatalog: AgentConfigTool[] | null;
  spaces: AgentConfigSpace[];
  loadRunners: () => Promise<AgentConfigRunner[]>;
  listDir: (runner: string, path: string) => Promise<{ path: string; entries: FolderEntry[] }>;
  makeDir: (runner: string, path: string) => Promise<unknown>;
  onSave: (patch: AgentConfigValue) => Promise<void>;
  /** Extra sections rendered after Tools (e.g. connector access). */
  children?: ReactNode;
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const heading = "mb-1 text-[11px] font-medium uppercase tracking-wide text-ink-muted";
const row = "flex items-center justify-between gap-4 py-3";

/** Model, runner, spaces, compaction and built-in tool access for one agent. Data and persistence come from the host. */
function AgentConfigForm({ value, fixed = false, models, toolCatalog, spaces, loadRunners, listDir, makeDir, onSave, children }: AgentConfigFormProps) {
  const [tools, setTools] = useState(value.tools);
  const [model, setModel] = useState(value.model);
  const [runner, setRunner] = useState(value.runner);
  const [directory, setDirectory] = useState(value.directory);
  const [spaceIds, setSpaceIds] = useState(value.spaceIds);
  const [compactPercent, setCompactPercent] = useState(value.compactPercent ? String(value.compactPercent) : "");
  const [compactTokens, setCompactTokens] = useState(value.compactTokens ? String(value.compactTokens) : "");
  const [pinOpen, setPinOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);

  const pct = compactPercent.trim() === "" ? null : Number(compactPercent);
  const tok = compactTokens.trim() === "" ? null : Number(compactTokens);
  const pctOk = pct === null || (Number.isInteger(pct) && pct >= 1 && pct <= 100);
  const tokOk = tok === null || (Number.isInteger(tok) && tok >= 1000);

  const allNames = useMemo(() => (toolCatalog ?? []).map((t) => t.name), [toolCatalog]);
  const allTools = tools.length === 0;
  const dirty =
    !sameSet(tools, value.tools) ||
    model !== value.model ||
    runner !== value.runner ||
    directory !== value.directory ||
    pct !== value.compactPercent ||
    tok !== value.compactTokens ||
    !sameSet([...spaceIds].sort(), [...value.spaceIds].sort());

  const providers = useMemo<ModelProvider[]>(() => {
    const byConn = new Map<string, ModelEntry[]>();
    for (const m of models) {
      const list = byConn.get(m.connection) ?? [];
      list.push({ id: m.id, label: m.name, context: m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : undefined, triggerLabel: m.id, thinking: m.thinking });
      byConn.set(m.connection, list);
    }
    return [...byConn.entries()].map(([n, ms]) => ({ id: n, title: n, models: ms }));
  }, [models]);

  const toggleTool = (name: string) => setTools((cur) => (cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]));

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onSave({ tools, model, runner: fixed ? value.runner : runner, directory: fixed ? value.directory : directory, spaceIds, compactPercent: pct, compactTokens: tok });
      setFlash(true);
      setTimeout(() => setFlash(false), 1500);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pinned = Boolean(runner);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-5">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-[12px] text-ink-muted">Changes apply to the next run of this agent.</p>
        {err ? <span className="text-[12px] text-destructive">{err}</span> : null}
        <Button size="sm" variant="primary" disabled={!dirty || busy || !pctOk || !tokOk} onClick={() => void save()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : flash ? <Check className="size-3.5" /> : null} {flash ? "Saved" : "Save changes"}
        </Button>
      </div>

      <section>
        <h3 className={heading}>Model & runtime</h3>
        <div className="divide-y divide-outline/40">
          <div className={row}>
            <div>
              <div className="text-[13px] text-ink">Model</div>
              <div className="text-[12px] text-ink-muted">{model ? "Always uses this model." : "Uses the calling session's model."}</div>
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-[12px] text-ink-muted">
                <Checkbox checked={model === null} onCheckedChange={(v) => setModel(v ? null : (models[0]?.id ?? null))} /> inherit
              </label>
              {model !== null && providers.length > 0 ? <ModelPicker providers={providers} value={model} onChange={setModel} /> : null}
            </div>
          </div>

          <div className={row}>
            <div className="min-w-0">
              <div className="text-[13px] text-ink">Runner & directory</div>
              <div className="truncate font-mono text-[12px] text-ink-muted">{pinned ? `${runner}:${directory ?? "—"}` : "Inherited from the calling session."}</div>
            </div>
            {fixed ? (
              <span className="shrink-0 text-[12px] text-ink-muted">fixed for directory agents</span>
            ) : (
              <div className="flex shrink-0 items-center gap-2">
                {pinned ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setRunner(null);
                      setDirectory(null);
                    }}
                  >
                    Inherit
                  </Button>
                ) : null}
                <Button size="sm" variant="secondary" onClick={() => setPinOpen(true)}>
                  {pinned ? "Change…" : "Pin…"}
                </Button>
              </div>
            )}
          </div>

          <div className={row}>
            <div className="shrink-0">
              <div className="text-[13px] text-ink">Spaces</div>
              <div className="text-[12px] text-ink-muted">Visible in every space you select.</div>
            </div>
            <SpaceChips spaces={spaces} value={spaceIds} onChange={setSpaceIds} />
          </div>
        </div>
      </section>

      <section>
        <h3 className={heading}>Auto compaction</h3>
        <p className="mb-1 text-[12px] text-ink-muted">
          After a round completes, the conversation is summarized if the context is over either limit. Leave both empty to use the default (context window minus a
          safety margin).
        </p>
        <div className="divide-y divide-outline/40">
          <div className={row}>
            <div>
              <div className="text-[13px] text-ink">Percent of context window</div>
              <div className="text-[12px] text-ink-muted">1–100, e.g. 70</div>
            </div>
            <Input className="w-28" inputMode="numeric" placeholder="off" aria-invalid={!pctOk} value={compactPercent} onChange={(e) => setCompactPercent(e.target.value.replace(/[^0-9]/g, ""))} />
          </div>
          <div className={row}>
            <div>
              <div className="text-[13px] text-ink">Tokens</div>
              <div className="text-[12px] text-ink-muted">Absolute context size, at least 1000, e.g. 100000</div>
            </div>
            <Input className="w-28" inputMode="numeric" placeholder="off" aria-invalid={!tokOk} value={compactTokens} onChange={(e) => setCompactTokens(e.target.value.replace(/[^0-9]/g, ""))} />
          </div>
        </div>
      </section>

      <section>
        <div className="mb-1 flex items-center gap-3">
          <h3 className={cn(heading, "mb-0 flex-1")}>Tools</h3>
          <label className="flex items-center gap-1.5 text-[12px] text-ink-muted">
            <Checkbox checked={allTools} onCheckedChange={(v) => setTools(v ? [] : allNames)} /> all tools
          </label>
        </div>
        <p className="mb-2 text-[12px] text-ink-muted">{allTools ? "This agent can use every tool." : `This agent can use ${tools.length} of ${allNames.length} tools.`}</p>
        {!toolCatalog ? <Loader2 className="size-4 animate-spin text-ink-muted" /> : null}
        <ul className="grid gap-px">
          {(toolCatalog ?? []).map((t) => {
            const on = allTools || tools.includes(t.name);
            return (
              <li key={t.name}>
                <label className={cn("flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 transition-colors hover:bg-surface-muted/60", allTools && "cursor-default opacity-70")}>
                  <span className="mt-0.5">
                    <Checkbox checked={on} disabled={allTools} onCheckedChange={() => toggleTool(t.name)} />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-mono text-[12px] text-ink">{t.name}</span>
                    <span className="block text-[12px] leading-snug text-ink-muted">{t.description}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      {children}

      {pinOpen ? (
        <RunnerDirectoryDialog
          initialRunner={runner ?? ""}
          loadRunners={loadRunners}
          listDir={listDir}
          makeDir={makeDir}
          onClose={() => setPinOpen(false)}
          onPick={(r, d) => {
            setRunner(r);
            setDirectory(d);
            setPinOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** One or more spaces as toggle chips; at least one stays selected. */
function SpaceChips({ spaces, value, onChange, disabled }: { spaces: AgentConfigSpace[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const known = new Set(spaces.map((s) => s.id));
  const all = [...spaces, ...value.filter((id) => !known.has(id)).map((id) => ({ id, name: id }))];
  const toggle = (id: string) => {
    if (disabled) return;
    if (value.includes(id)) {
      if (value.length > 1) onChange(value.filter((x) => x !== id));
    } else onChange([...value, id]);
  };
  if (all.length === 0) return <span className="text-[12px] text-ink-muted">default</span>;
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {all.map((s) => {
        const on = value.includes(s.id);
        return (
          <ToggleChip key={s.id} active={on} disabled={disabled} onClick={() => toggle(s.id)}>
            {on ? <CheckIcon className="mr-1 inline size-3" /> : null}
            {s.name}
          </ToggleChip>
        );
      })}
    </div>
  );
}

/** Two-step picker: an online runner, then a folder on it. */
function RunnerDirectoryDialog({
  initialRunner,
  loadRunners,
  listDir,
  makeDir,
  onPick,
  onClose,
}: {
  initialRunner: string;
  loadRunners: () => Promise<AgentConfigRunner[]>;
  listDir: AgentConfigFormProps["listDir"];
  makeDir: AgentConfigFormProps["makeDir"];
  onPick: (runner: string, dir: string) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [runner, setRunner] = useState(initialRunner);
  const [path, setPath] = useState<string | null>(null);
  const [runners, setRunners] = useState<AgentConfigRunner[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadRunners()
      .then(setRunners)
      .catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Pin runner & directory</DialogTitle>
        </DialogHeader>
        <div className="min-h-[22rem] py-1">
          {step === 0 ? (
            <div className="flex max-h-[26rem] flex-col gap-1.5 overflow-y-auto">
              <h3 className={heading}>Host runners</h3>
              {!runners && !error ? <Loader2 className="size-4 animate-spin text-ink-muted" /> : null}
              {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
              {runners && runners.length === 0 ? <p className="text-[12px] text-ink-muted">No host runners are online.</p> : null}
              {(runners ?? []).map((r) => {
                const online = r.status === "online";
                const selected = runner === r.name;
                return (
                  <Button
                    key={r.name}
                    type="button"
                    variant={selected ? "soft" : "ghost"}
                    size="compact"
                    width="full"
                    align="start"
                    disabled={!online}
                    onClick={() => {
                      if (r.name !== runner) setPath(null);
                      setRunner(r.name);
                    }}
                  >
                    <MonitorSmartphone className="size-4 shrink-0 text-ink-muted" />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{r.name}</span>
                    <span className={cn("size-2 shrink-0 rounded-full", online ? "bg-success" : "bg-ink-muted/30")} />
                    <Check className={cn("size-4 shrink-0 text-primary", selected ? "opacity-100" : "opacity-0")} />
                  </Button>
                );
              })}
            </div>
          ) : (
            <FolderPicker
              key={runner}
              listDir={(p) => listDir(runner, p)}
              makeDir={(p) => makeDir(runner, p)}
              startPath="~"
              onChange={setPath}
              className="h-[20rem]"
            />
          )}
        </div>
        <div className="flex justify-between">
          <Button variant="ghost" onClick={step === 0 ? onClose : () => setStep(0)}>
            {step === 0 ? (
              "Cancel"
            ) : (
              <>
                <ArrowLeft className="size-3.5" /> Back
              </>
            )}
          </Button>
          {step === 0 ? (
            <Button disabled={!runner} onClick={() => setStep(1)}>
              Next
            </Button>
          ) : (
            <Button disabled={!path} onClick={() => path && onPick(runner, path)}>
              Use this folder
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { AgentConfigForm, SpaceChips, RunnerDirectoryDialog };

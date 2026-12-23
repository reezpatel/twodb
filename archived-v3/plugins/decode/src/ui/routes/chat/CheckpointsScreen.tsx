import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
} from "@twodb/blocks";
import { useState } from "react";
import { Check, Copy, History, Loader2, MoreVertical, Plus, RotateCcw, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn.js";
import { useSessionSide, type Checkpoint } from "./hooks/useSessionSide.js";

/** Shared by the header and every row so columns line up (same pattern as the TwoDB apps table). */
const COLUMNS = "sm:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_2.25rem]";

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function TriggerBadge({ trigger }: { trigger: string }) {
  const auto = trigger !== "manual";
  return (
    <Badge tone={auto ? "info" : "neutral"}>{trigger || "manual"}</Badge>
  );
}

function RowMenu(props: { checkpoint: Checkpoint; busy: boolean; onRestore: () => void; onDelete: () => void }) {
  const label = props.checkpoint.label ?? props.checkpoint.commitSha.slice(0, 8);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`${label} actions`} size="md" disabled={props.busy}>
          <MoreVertical />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuItem disabled={props.busy} onSelect={() => void navigator.clipboard.writeText(props.checkpoint.commitSha)}>
          <Copy /> Copy SHA
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={props.busy}
          onSelect={() => {
            if (confirm(`Restore "${label}"? Files in the directory are reset to this checkpoint.`)) props.onRestore();
          }}
        >
          <RotateCcw /> Restore
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={props.busy}
          onSelect={() => {
            if (confirm(`Delete checkpoint "${label}"?`)) props.onDelete();
          }}
        >
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CheckpointRow(props: { checkpoint: Checkpoint; busy: boolean; onRestore: () => void; onDelete: () => void }) {
  const cp = props.checkpoint;
  const [copied, setCopied] = useState(false);
  const copySha = () => {
    void navigator.clipboard.writeText(cp.commitSha).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };
  return (
    <div className={cn("group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 transition-colors hover:bg-stone/50", COLUMNS)}>
      <div className="min-w-0">
        <p className="truncate text-[13px] font-medium text-ink">{cp.label ?? "checkpoint"}</p>
      </div>
      <div className="justify-self-end sm:col-start-5 sm:row-start-1">
        <RowMenu checkpoint={cp} busy={props.busy} onRestore={props.onRestore} onDelete={props.onDelete} />
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-muted sm:contents">
        <span>
          <TriggerBadge trigger={cp.trigger} />
        </span>
        <span title={new Date(cp.createdAt).toLocaleString()}>{timeAgo(cp.createdAt)}</span>
        <span className="justify-self-start">
          <Button type="button" variant="quiet" size="xs" onClick={copySha} title="Copy SHA">
            <code>{cp.commitSha.slice(0, 10)}</code>
            {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />}
          </Button>
        </span>
      </div>
    </div>
  );
}

/** Checkpoints tab: git-ref snapshots of the session directory, shown as a table. */
export function CheckpointsScreen(props: { sessionId: string }) {
  const side = useSessionSide(props.sessionId);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const git = side.git;

  const create = async () => {
    setError(null);
    try {
      await side.createCheckpoint(label.trim());
      setLabel("");
    } catch {
      setError("checkpoint failed — is the directory a git repo? (git init first)");
    }
  };

  if (git && git.git === false) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-ink-muted">
        <History className="size-7 opacity-50" />
        <p className="text-[13px] font-medium">Not a git repository</p>
        <p className="max-w-xs text-center text-[11px]">
          Checkpoints snapshot the session directory via hidden git refs. Run `git init` in the terminal tab first.
        </p>
      </div>
    );
  }

  const list = side.checkpoints;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-outline px-4 py-2.5">
        <h3 className="text-[13px] font-semibold text-ink">
          Checkpoints <span className="ml-1 font-normal text-ink-muted">{list.length}</span>
        </h3>
        <span className="ml-auto" />
        <Input
          size="compact"
          span="md"
          value={label}
          placeholder="Label (optional)"
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !side.busy) void create();
          }}
        />
        <Button type="button" size="compact" disabled={side.busy} onClick={() => void create()}>
          {side.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
          Checkpoint
        </Button>
      </div>
      {error ? <p className="px-4 py-1.5 text-[11px] text-destructive">{error}</p> : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {list.length === 0 ? (
          <div className="rounded-xl border border-dashed border-outline">
            <EmptyState icon={<History />} title="No checkpoints yet" description="Capture one before risky changes — you can restore it anytime." />
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-outline bg-surface shadow-[0_1px_2px_rgba(0,0,0,.025)]">
            <div
              aria-hidden
              className={cn(
                "hidden items-center gap-x-4 border-b border-outline bg-stone/70 px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.09em] text-ink-muted sm:grid",
                COLUMNS,
              )}
            >
              <span>Checkpoint</span>
              <span>Trigger</span>
              <span>Created</span>
              <span>Commit</span>
              <span />
            </div>
            <div className="divide-y divide-outline">
              {list.map((cp) => (
                <CheckpointRow
                  key={cp.id}
                  checkpoint={cp}
                  busy={side.busy}
                  onRestore={() => void side.restoreCheckpoint(cp.id)}
                  onDelete={() => void side.deleteCheckpoint(cp.id)}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

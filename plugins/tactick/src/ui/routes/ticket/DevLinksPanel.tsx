import { useState } from "react";
import { GitBranch, GitCommit, GitPullRequest, Plus, X } from "lucide-react";
import { Button, IconButton, Input, PopoverBox, Select } from "@twodb/blocks";
import { Section } from "./Section";
import type { TicketDetail } from "../../lib/types";
import type { TicketPageApi } from "./useTicketPage";

const CI_CLS = { pending: "bg-warning", success: "bg-success", failure: "bg-destructive" } as const;
const KIND_ICON = { pull_request: GitPullRequest, branch: GitBranch, commit: GitCommit } as const;

function AddDevLink({ api }: { api: TicketPageApi }) {
  const [url, setUrl] = useState(""),
    [title, setTitle] = useState(""),
    [kind, setKind] = useState("pull_request");
  return (
    <PopoverBox
      size="lg"
      trigger={
        <Button variant="muted" size="xs">
          <Plus className="size-3" />
          Link PR / branch
        </Button>
      }
    >
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          api.dev.add.mutate({ url, title: title || undefined, kind });
          setUrl("");
          setTitle("");
        }}
      >
        <Input autoFocus size="sm" required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/org/repo/pull/12" />
        <Input size="sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" />
        <Select
          size="sm"
          value={kind}
          onValueChange={(v) => setKind(v)}
          options={[
            { value: "pull_request", label: "Pull request" },
            { value: "branch", label: "Branch" },
            { value: "commit", label: "Commit" },
          ]}
        />
        <Button type="submit" size="sm">
          Add
        </Button>
      </form>
    </PopoverBox>
  );
}

export function DevLinksPanel({ t, api }: { t: TicketDetail; api: TicketPageApi }) {
  return (
    <Section title="Development" count={t.devLinks.length} action={<AddDevLink api={api} />}>
      {t.devLinks.map((d) => {
        const I = KIND_ICON[d.kind as keyof typeof KIND_ICON] ?? GitPullRequest;
        return (
          <div key={d.id} className="group flex items-center gap-2 rounded-sm px-1 py-1 text-sm hover:bg-stone">
            <I className="size-4 shrink-0 text-ink-muted" />
            <a href={d.url} target="_blank" rel="noreferrer noopener" className="min-w-0 flex-1 truncate hover:underline">
              {d.title}
            </a>
            {d.ciState ? <span className={`size-2 rounded-full ${CI_CLS[d.ciState]}`} title={`CI ${d.ciState}`} /> : null}
            <Select
              size="sm"
              span="xs"
              aria-label="State"
              value={d.state}
              onValueChange={(v) => api.dev.update.mutate({ id: d.id, state: v })}
              options={["open", "draft", "merged", "closed"].map((s) => ({ value: s, label: s }))}
            />
            <Select
              size="sm"
              span="sm"
              value={d.ciState ?? ""}
              onValueChange={(v) => api.dev.update.mutate({ id: d.id, ciState: v || null })}
              aria-label="CI status"
              options={[
                { value: "", label: "no CI" },
                { value: "pending", label: "CI pending" },
                { value: "success", label: "CI passing" },
                { value: "failure", label: "CI failing" },
              ]}
            />
            <IconButton label="Remove" variant="danger" size="sm" onClick={() => api.dev.remove.mutate(d.id)}>
              <X />
            </IconButton>
          </div>
        );
      })}
    </Section>
  );
}

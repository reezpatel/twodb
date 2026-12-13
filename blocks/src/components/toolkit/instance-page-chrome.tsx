import * as React from "react";
import { Activity, HeartPulse, Play, Settings2, Trash2 } from "lucide-react";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import { Tabs, TabsList, TabsTrigger } from "../design-elements/atoms/tabs/tabs";
import { StatusDot } from "../analytics/stat-widget";
import type { ConnectionState } from "./toolkit-types";

export interface InstanceSectionTab<Id extends string> {
  id: Id;
  label: string;
  icon?: React.ReactNode;
}

export interface InstancePageHeaderProps<Id extends string> {
  templateName: string;
  state: ConnectionState;
  enabled: boolean;
  healthError?: string | null;
  healthNeedsAction?: boolean;
  pollEverySeconds?: number | null;
  sections: InstanceSectionTab<Id>[];
  section: Id;
  onSection: (id: Id) => void;
  onEdit: () => void;
  onCheckHealth: () => void;
  onPollNow?: () => void;
  onDelete: () => void;
}

/** Header of the instance page: kind + status, actions, section tabs. */
function InstancePageHeader<Id extends string>(p: InstancePageHeaderProps<Id>) {
  return (
    <header data-slot="instance-page-header" className="shrink-0 border-b border-outline px-4 pt-3 sm:px-6 sm:pt-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="uppercase">{p.templateName}</Badge>
            <StatusDot tone={p.state.dot} />
            {p.enabled ? <span className="text-[11px] text-ink-muted">{p.state.label}</span> : <span className="text-[11px] text-warning">disabled</span>}
            {p.healthError ? (
              <span className={`truncate text-[11px] ${p.healthNeedsAction ? "text-warning" : "text-destructive"}`} title={p.healthError}>
                {p.healthError}
              </span>
            ) : null}
          </div>
          {p.pollEverySeconds ? (
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-muted">
              <Activity className="size-3" /> polling every {p.pollEverySeconds}s
            </p>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={p.onEdit}>
            <Settings2 /> <span className="hidden sm:inline">Edit</span>
          </Button>
          <Button size="sm" variant="secondary" onClick={p.onCheckHealth}>
            <HeartPulse /> <span className="hidden sm:inline">Check health</span>
          </Button>
          {p.onPollNow ? (
            <Button size="sm" variant="secondary" onClick={p.onPollNow}>
              <Play /> <span className="hidden sm:inline">Poll now</span>
            </Button>
          ) : null}
          <IconButton label="Delete instance" variant="danger" onClick={p.onDelete}>
            <Trash2 />
          </IconButton>
        </div>
      </div>
      <Tabs value={p.section} onValueChange={(v) => p.onSection(v as Id)} className="mt-3">
        <TabsList variant="line" size="md">
          {p.sections.map((s) => (
            <TabsTrigger key={s.id} value={s.id}>
              {s.icon}
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </header>
  );
}

export { InstancePageHeader };

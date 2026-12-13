import { CircleDot, FileText, Folder, Inbox, ListTodo, Search } from "lucide-react";
import { SidebarRow, SidebarSection } from "../../index";
import { DirectAvatar } from "../../../../toodle/chat-navigation-parts";
import { SessionMarkerBadge, SessionStatusBadge } from "../../../../decode/session-badges";
import type { ShowcaseNames, ShowcaseNameSetter, ShowcaseSectionProps } from "./types";

interface RowStatesSectionProps extends ShowcaseSectionProps {
  names: ShowcaseNames;
  setNames: ShowcaseNameSetter;
}

/** Gallery of compact, nested, editable, detailed, status and disabled rows. */
export function RowStatesSection({ activeId, onSelect, query, noop, names, setNames }: ShowcaseSectionProps & RowStatesSectionProps) {
  const match = (label: string) => label.toLowerCase().includes(query);
  return (
    <SidebarSection label="Row variants and interaction states" empty="No matching row states">
      {match("Default navigation") ? (
        <SidebarRow
          label="Default navigation"
          icon={<Inbox />}
          active={activeId === "default-row"}
          onSelect={() => onSelect({ id: "default-row", label: "Default navigation" })}
        />
      ) : null}
      {match("Selected with count") ? <SidebarRow label="Selected with count" icon={<ListTodo />} badge={12} active onSelect={noop} /> : null}
      {match("Command and shortcut") ? <SidebarRow label="Command and shortcut" icon={<Search />} shortcut="⌘K" onSelect={noop} /> : null}
      {match("Expanded parent") ? <SidebarRow label="Expanded parent" icon={<Folder />} hasChildren expanded onToggle={noop} onSelect={noop} /> : null}
      {match("Nested item") ? <SidebarRow label="Nested item" icon={<FileText />} depth={1} onSelect={noop} /> : null}
      {match(names.editable) ? (
        <SidebarRow label={names.editable} icon={<FileText />} onSelect={noop} onRename={(editable) => setNames((current) => ({ ...current, editable }))} />
      ) : null}
      {match("Drop inside target") ? <SidebarRow label="Drop inside target" icon={<Folder />} drop="inside" onSelect={noop} /> : null}
      {match("Mina Patel") ? (
        <SidebarRow
          label="Mina Patel"
          description="Online · Product design"
          media={<DirectAvatar name="Mina Patel" status="online" />}
          variant="detailed"
          badge={2}
          onSelect={noop}
        />
      ) : null}
      {match("Running agent") ? (
        <SidebarRow
          label="Running agent"
          variant="status"
          leading={
            <span className="ps-2.5">
              <SessionStatusBadge status="running" />
            </span>
          }
          meta={<SessionMarkerBadge marker="ip" />}
          onSelect={noop}
        />
      ) : null}
      {match("Unavailable item") ? <SidebarRow label="Unavailable item" icon={<CircleDot />} disabled onSelect={noop} /> : null}
    </SidebarSection>
  );
}

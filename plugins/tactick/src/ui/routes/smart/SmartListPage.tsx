import { useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { EmptyState, Page, PageToolbar, TaskRow, Text } from "@twodb/blocks";
import { completeTicket, useSmartTickets } from "../../lib/queries";
import { useSelectedSpaceIds } from "../../lib/use-selected-spaces";
import { Spinner } from "../../components/Visuals";
import { toTodoRow } from "../../components/Todo";
import { useBoards, useConfig } from "../../lib/queries";
import { useNavigate } from "react-router";
import type { SmartList } from "../../lib/types";

const META: Record<SmartList, { title: string; subtitle: string }> = {
  today: { title: "Today", subtitle: "Due today and overdue" },
  tomorrow: { title: "Tomorrow", subtitle: "Due tomorrow" },
  week: { title: "This week", subtitle: "Monday through Sunday" },
  month: { title: "This month", subtitle: "Due in the current calendar month" },
  all: { title: "All open", subtitle: "Every open ticket across your boards" },
  completed: { title: "Completed", subtitle: "Done and canceled tickets" },
};

export function SmartListPage() {
  const { smart = "today" } = useParams<{ smart: SmartList }>();
  const key = smart in META ? smart : "today";
  const spaceIds = useSelectedSpaceIds();
  const query = useSmartTickets(key, spaceIds);
  const { data: boards = [] } = useBoards();
  const meta = META[key];
  return (
    <Page width="narrow" padding="md">
      <PageToolbar title={meta.title} subtitle={`${query.data?.items.length ?? 0} tickets · ${meta.subtitle}`} sticky={false} />
      {query.isLoading ? <Spinner /> : null}
      {!query.isLoading && !query.data?.items.length ? <EmptyState title="No tickets" description="Nothing matches this smart list in the selected Spaces." /> : null}
      <div>
        {query.data?.items.map((ticket) => (
          <SmartTicketRow key={ticket.id} ticket={ticket} boards={boards} />
        ))}
      </div>
    </Page>
  );
}

function SmartTicketRow({ ticket, boards }: { ticket: import("../../lib/types").CrossBoardTicket; boards: import("../../lib/types").Board[] }) {
  const { data: config } = useConfig(ticket.boardPrefix);
  const nav = useNavigate();
  const qc = useQueryClient();
  if (!config) return null;
  const board = boards.find((item) => item.prefix === ticket.boardPrefix);
  return (
    <div className="border-b border-outline/60 px-2">
      <TaskRow
        task={{ ...toTodoRow(ticket, config), tags: [ticket.boardName, ...toTodoRow(ticket, config).tags] }}
        onOpen={() => nav(`/b/${ticket.boardPrefix}/t/${ticket.identifier}`)}
        onToggle={async () => {
          await completeTicket(ticket.id, !["done", "canceled"].includes(ticket.statusCategory));
          await qc.invalidateQueries({ queryKey: ["tactick"] });
        }}
      />
      {board?.mode === "task" ? <Text variant="tiny">{ticket.statusName}</Text> : null}
    </div>
  );
}

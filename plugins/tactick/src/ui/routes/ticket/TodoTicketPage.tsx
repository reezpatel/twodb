import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowLeft, Trash2 } from "lucide-react";
import { Button, EmptyState, Input, Page, PageToolbar, Stack, TaskCheck, Text } from "@twodb/blocks";
import { RichTextEditor } from "@twodb/editor";
import { useBoardCtx } from "../../lib/board-context";
import { completeTicket, useApiMutation, useTicket } from "../../lib/queries";
import { del, patch } from "../../lib/api";
import { Spinner } from "../../components/Visuals";
import { TodoQuickAdd } from "../../components/Todo";

/** Deliberately small todo detail: no properties, activity, attachments or subticket navigation. */
export function TodoTicketPage({ ident }: { ident: string }) {
  const { board, config } = useBoardCtx();
  const nav = useNavigate();
  const query = useTicket(ident);
  const ticket = query.data;
  const update = useApiMutation((body: Record<string, unknown>) => patch(`/tickets/${ticket?.id ?? ident}`, body));
  const complete = useApiMutation((done: boolean) => completeTicket(ticket?.id ?? ident, done));
  const remove = useApiMutation(() => del(`/tickets/${ticket?.id ?? ident}`), { onSuccess: () => nav(`/b/${board.prefix}`) });
  const [adding, setAdding] = useState(false);
  if (query.isLoading) return <Spinner />;
  if (!ticket) return <EmptyState title="Todo not found" description={`${ident} doesn't exist or you can't see it.`} />;
  return (
    <Page width="narrow" padding="md">
      <PageToolbar
        title={board.name}
        sticky={false}
        actions={
          <Stack direction="row" gap="xs">
            <Button variant="ghost" size="sm" onClick={() => nav(`/b/${board.prefix}`)}>
              <ArrowLeft /> Back
            </Button>
            <Button variant="ghost" size="sm" onClick={() => confirm("Delete this todo?") && remove.mutate()}>
              <Trash2 /> Delete
            </Button>
          </Stack>
        }
      />
      <Stack gap="lg" padding="md">
        <Stack direction="row" align="start" gap="sm">
          <TaskCheck
            label={["done", "canceled"].includes(config.statuses.find((status) => status.id === ticket.statusId)?.category ?? "") ? "Mark incomplete" : "Complete"}
            checked={["done", "canceled"].includes(config.statuses.find((status) => status.id === ticket.statusId)?.category ?? "")}
            onClick={() => complete.mutate(!["done", "canceled"].includes(config.statuses.find((status) => status.id === ticket.statusId)?.category ?? ""))}
          />
          <div className="min-w-0 flex-1">
        <Input
          key={ticket.id}
          appearance="bare"
          size="heading"
          defaultValue={ticket.title}
          aria-label="Todo title"
          onBlur={(event) => {
            const title = event.target.value.trim();
            if (title && title !== ticket.title) update.mutate({ title });
            else event.target.value = ticket.title;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") (event.target as HTMLInputElement).blur();
          }}
        />
        <RichTextEditor
          value={ticket.description}
          placeholder="Add content…"
          onBlur={(description: string) => description !== ticket.description && update.mutate({ description })}
          bare
        />
          </div>
        </Stack>
        <Stack gap="sm">
          <Text variant="label">Sub-tickets</Text>
          {ticket.subtasks.map((subtask) => (
            <Text key={subtask.id} as="div" variant="body">
              {subtask.title}
            </Text>
          ))}
          {!ticket.subtasks.length ? <Text variant="muted">No sub-tickets</Text> : null}
          {!ticket.parentId && board.subtasksEnabled ? (
            adding ? (
              <TodoQuickAdd board={board} config={config} parentId={ticket.id} onCreated={() => setAdding(false)} />
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
                Add sub-ticket
              </Button>
            )
          ) : null}
        </Stack>
        <Link to={`/b/${board.prefix}`} className="text-sm text-ion-deep hover:underline">
          Back to todos
        </Link>
      </Stack>
    </Page>
  );
}

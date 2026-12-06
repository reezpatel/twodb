import { Effect } from "effect";
import type { Scope } from "../scope.js";
import { ulid } from "ulid";
import { badRequest } from "../errors.js";
import { createTicketRow, type CreateTicketInput } from "./tickets.js";
import { hydrateTickets, resolveProject, ticketFiltersSql, type Db, type ProjectRow } from "./shared.js";
import { PRIORITIES } from "../../shared/model.js";

// ── CSV (RFC 4180) ────────────────────────────────────────────────────────────────────────────────────────

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}

const esc = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const COLUMNS = [
  "identifier",
  "title",
  "description",
  "status",
  "type",
  "priority",
  "assignee",
  "epic",
  "milestone",
  "labels",
  "points",
  "estimateMinutes",
  "startDate",
  "dueDate",
  "parent",
  "created",
];

const lookups = (sql: Db, projectId: string) =>
  Effect.all([
    sql`select * from status where project_id = ${projectId}`,
    sql`select * from ticket_type where project_id = ${projectId}`,
    sql`select * from epic where project_id = ${projectId}`,
    sql`select * from milestone where project_id = ${projectId}`,
    sql`select * from label where project_id = ${projectId}`,
  ]).pipe(
    Effect.map(([statuses, types, epics, milestones, labels]) => ({
      statuses: statuses as any[],
      types: types as any[],
      epics: epics as any[],
      milestones: milestones as any[],
      labels: labels as any[],
    })),
  );

const byName = (rows: any[], key: string, v: string | undefined | null) =>
  v ? rows.find((r) => String(r[key]).toLowerCase() === v.trim().toLowerCase()) : undefined;

export function exportTickets(sql: Db, scope: Scope, projectId: string, format: "csv" | "json", filters: Record<string, unknown>) {
  return Effect.gen(function* () {
    const p = yield* resolveProject(sql, scope, projectId);
    const f = filters as any;
    const rows = yield* sql`select t.* from ticket t join status s on s.id = t.status_id
      where t.project_id = ${p.id} and ${ticketFiltersSql(sql, f, p.key)} order by t.sequence_number`;
    const tickets = yield* hydrateTickets(sql, p.key, rows);
    const L = yield* lookups(sql, p.id);
    const name = (list: any[], id: string | null, key = "name") => list.find((x) => x.id === id)?.[key] ?? "";
    const byId = new Map(tickets.map((t) => [t.id, t.identifier]));
    const flat = tickets.map((t) => ({
      identifier: t.identifier,
      title: t.title,
      description: t.description,
      status: name(L.statuses, t.statusId),
      type: name(L.types, t.typeId),
      priority: t.priority ?? "",
      assignee: t.assigneeUserId ?? "",
      epic: name(L.epics, t.epicId, "title"),
      milestone: name(L.milestones, t.milestoneId),
      labels: t.labelIds.map((id) => name(L.labels, id)).join("|"),
      points: t.estimatePoints ?? "",
      estimateMinutes: t.estimateMinutes ?? "",
      startDate: t.startDate ?? "",
      dueDate: t.dueDate ?? "",
      parent: t.parentId ? (byId.get(t.parentId) ?? "") : "",
      created: t.createdAt,
    }));
    if (format === "json") return { format: "json", data: JSON.stringify(flat), fileName: `${p.key}.json`, contentType: "application/json" };
    const csv = [COLUMNS.join(","), ...flat.map((r: any) => COLUMNS.map((c) => esc(r[c])).join(","))].join("\n");
    return { format: "csv", data: csv, fileName: `${p.key}-tickets.csv`, contentType: "text/csv; charset=utf-8" };
  });
}

export function importCsv(sql: Db, scope: Scope, projectId: string, csv: string, createMissing: boolean) {
  return Effect.gen(function* () {
    const p = yield* resolveProject(sql, scope, projectId);
    const rows = parseCsv(csv);
    if (rows.length < 2) return yield* badRequest("CSV needs a header row and at least one data row");
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s_]/g, ""));
    const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
    const idx = {
      title: col("title", "summary", "name"),
      description: col("description", "body"),
      status: col("status", "state"),
      type: col("type", "issuetype"),
      priority: col("priority"),
      assignee: col("assignee"),
      epic: col("epic", "project"),
      milestone: col("milestone", "cycle", "sprint"),
      labels: col("labels", "tags"),
      points: col("points", "estimate", "storypoints"),
      minutes: col("estimateminutes"),
      start: col("startdate", "start"),
      due: col("duedate", "due"),
    };
    if (idx.title < 0) return yield* badRequest("CSV must have a title column");
    const L = yield* lookups(sql, p.id);
    const failed: { row: number; error: string }[] = [];
    let imported = 0;
    const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    for (let n = 1; n < rows.length; n++) {
      const r = rows[n];
      try {
        const title = get(r, idx.title);
        if (!title) throw new Error("empty title");
        const pri = get(r, idx.priority).toLowerCase();
        let epic = byName(L.epics, "title", get(r, idx.epic));
        if (!epic && get(r, idx.epic) && createMissing) {
          epic =
            (yield* sql`insert into epic ${sql.insert({ id: ulid(), project_id: p.id, title: get(r, idx.epic), position: (L.epics.length + 1) * 1000 })} returning *`)[0];
          L.epics.push(epic);
        }
        const labelIds: string[] = [];
        for (const name of get(r, idx.labels)
          .split(/[|;]/)
          .map((s) => s.trim())
          .filter(Boolean)) {
          let l = byName(L.labels, "name", name);
          if (!l && createMissing) {
            l = (yield* sql`insert into label ${sql.insert({ id: ulid(), project_id: p.id, name })} returning *`)[0];
            L.labels.push(l);
          }
          if (l) labelIds.push(l.id);
        }
        const pts = get(r, idx.points),
          mins = get(r, idx.minutes),
          sd = get(r, idx.start),
          dd = get(r, idx.due);
        yield* createTicketRow(sql, scope, p, {
          title,
          description: get(r, idx.description),
          statusId: byName(L.statuses, "name", get(r, idx.status))?.id,
          typeId: byName(L.types, "name", get(r, idx.type))?.id,
          priority: (PRIORITIES as readonly string[]).includes(pri) ? pri : null,
          epicId: epic?.id ?? null,
          milestoneId: byName(L.milestones, "name", get(r, idx.milestone))?.id ?? null,
          labelIds,
          estimatePoints: pts && !Number.isNaN(Number(pts)) ? Number(pts) : null,
          estimateMinutes: mins && !Number.isNaN(Number(mins)) ? Math.round(Number(mins)) : null,
          startDate: isDate(sd) ? sd : null,
          dueDate: isDate(dd) ? dd : null,
        });
        imported++;
      } catch (e) {
        failed.push({ row: n + 1, error: (e as Error).message });
      }
    }
    return { imported, failed };
  });
}

export function importLinear(sql: Db, scope: Scope, projectId: string, apiKey: string, teamKey: string) {
  return Effect.gen(function* () {
    const p = yield* resolveProject(sql, scope, projectId);
    const runGql = (query: string, variables: Record<string, unknown>) =>
      Effect.tryPromise({
        try: async () => {
          const res = await fetch("https://api.linear.app/graphql", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: apiKey },
            body: JSON.stringify({ query, variables }),
          });
          const json = (await res.json()) as any;
          if (!res.ok || json.errors) throw new Error(`Linear API error: ${json.errors?.[0]?.message ?? res.statusText}`);
          return json.data;
        },
        catch: (e) => badRequest((e as Error).message),
      });
    const issues: any[] = [];
    let after: string | null = null;
    for (let page = 0; page < 100; page++) {
      const d: any = yield* runGql(
        `query($team:String!,$after:String){ issues(first:100, after:$after, filter:{team:{key:{eq:$team}}}){ pageInfo{hasNextPage endCursor} nodes{ id identifier title description priority estimate startedAt dueDate createdAt state{name type color} labels{nodes{name color}} parent{id} cycle{id name startsAt endsAt completedAt description} project{id name description state targetDate startDate} } } }`,
        { team: teamKey, after },
      );
      issues.push(...d.issues.nodes);
      if (!d.issues.pageInfo.hasNextPage) break;
      after = d.issues.pageInfo.endCursor;
    }
    if (!issues.length) return yield* badRequest(`no issues found for Linear team ${teamKey}`);
    const L = yield* lookups(sql, p.id);
    const cat: Record<string, string> = { backlog: "backlog", unstarted: "todo", started: "in_progress", completed: "done", canceled: "canceled" };
    const stats = { tickets: 0, epics: 0, milestones: 0, labels: 0 };
    const idMap = new Map<string, string>();
    const epicState: Record<string, string> = {
      backlog: "proposed",
      planned: "planned",
      started: "active",
      paused: "planned",
      completed: "completed",
      canceled: "canceled",
    };
    for (const i of issues) {
      let status = byName(L.statuses, "name", i.state.name);
      if (!status) {
        status = (yield* sql`insert into status ${sql.insert({
          id: ulid(),
          project_id: p.id,
          name: i.state.name,
          color: i.state.color ?? "#9ca3af",
          category: cat[i.state.type] ?? "todo",
          position: (L.statuses.length + 1) * 1000,
        })} returning *`)[0];
        L.statuses.push(status);
      }
      let epic = i.project ? byName(L.epics, "title", i.project.name) : undefined;
      if (i.project && !epic) {
        epic = (yield* sql`insert into epic ${sql.insert({
          id: ulid(),
          project_id: p.id,
          title: i.project.name,
          description: i.project.description ?? "",
          status: epicState[i.project.state] ?? "planned",
          start_date: i.project.startDate ?? null,
          target_date: i.project.targetDate ?? null,
          position: (L.epics.length + 1) * 1000,
        })} returning *`)[0];
        L.epics.push(epic);
        stats.epics++;
      }
      let ms = i.cycle ? byName(L.milestones, "name", i.cycle.name ?? `Cycle ${i.cycle.id.slice(0, 4)}`) : undefined;
      if (i.cycle && !ms && i.cycle.startsAt && i.cycle.endsAt) {
        ms = (yield* sql`insert into milestone ${sql.insert({
          id: ulid(),
          project_id: p.id,
          name: i.cycle.name ?? `Cycle ${i.cycle.id.slice(0, 4)}`,
          goal: i.cycle.description ?? "",
          start_date: i.cycle.startsAt.slice(0, 10),
          end_date: i.cycle.endsAt.slice(0, 10),
          completed_at: i.cycle.completedAt ?? null,
        })} returning *`)[0];
        L.milestones.push(ms);
        stats.milestones++;
      }
      const labelIds: string[] = [];
      for (const lb of i.labels.nodes) {
        let l = byName(L.labels, "name", lb.name);
        if (!l) {
          l = (yield* sql`insert into label ${sql.insert({ id: ulid(), project_id: p.id, name: lb.name, color: lb.color ?? "#6b7280" })} returning *`)[0];
          L.labels.push(l);
          stats.labels++;
        }
        labelIds.push(l.id);
      }
      const row = yield* createTicketRow(sql, scope, p, {
        title: i.title,
        description: i.description ?? "",
        statusId: status.id,
        epicId: epic?.id ?? null,
        milestoneId: ms?.id ?? null,
        labelIds,
        priority: ([null, "urgent", "high", "medium", "low"] as const)[i.priority] ?? null,
        estimatePoints: i.estimate ?? null,
        startDate: i.startedAt?.slice(0, 10) ?? null,
        dueDate: i.dueDate ?? null,
      });
      idMap.set(i.id, row.id);
      stats.tickets++;
    }
    for (const i of issues) {
      if (!i.parent || !idMap.has(i.parent.id)) continue;
      const parentId = idMap.get(i.parent.id)!;
      const parent = yield* sql`select parent_id from ticket where id = ${parentId} limit 1`;
      if (!parent[0]?.parent_id) yield* sql`update ticket set parent_id = ${parentId} where id = ${idMap.get(i.id)!}`;
    }
    return stats;
  });
}

export { badRequest, resolveProject };
export type { CreateTicketInput };

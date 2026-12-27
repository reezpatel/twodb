import { AlignLeft, ArrowLeftRight, CalendarDays, CheckSquare, CircleDot, Clock, Hash, History, Kanban, LayoutGrid, Link, List, Paperclip, Table2, Tags, Sigma, SquareFunction, Type, User, UserPen, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { ColumnInfo, ViewKind } from "../api/folio.ts";
import { kindOf, type KindName } from "../lib/cells.ts";
import { viewKind, type ViewName } from "../lib/views.ts";

const KINDS: Partial<Record<KindName, ReactNode>> = {
  Title: <Type />, Text: <AlignLeft />, Number: <Hash />, Checkbox: <CheckSquare />, Day: <CalendarDays />, Time: <Clock />, Choice: <CircleDot />, Choices: <Tags />, People: <Users />, Link: <Link />, Files: <Paperclip />,
  Relation: <ArrowLeftRight />, Rollup: <Sigma />, Formula: <SquareFunction />, CreatedAt: <Clock />, CreatedBy: <User />, EditedAt: <History />, EditedBy: <UserPen />,
};
export const kindIcon = (kind: KindName) => KINDS[kind] ?? <AlignLeft />;
export const columnIcon = (c: ColumnInfo) => kindIcon(kindOf(c.settings));
export const VIEW_ICONS: Record<ViewName, ReactNode> = { Table: <Table2 />, Board: <Kanban />, Calendar: <CalendarDays />, List: <List />, Gallery: <LayoutGrid /> };
export const viewIcon = (k: ViewKind) => VIEW_ICONS[viewKind(k)];

import { newId } from "@twodb/app-kit";
import { PALETTE } from "@twodb/blocks";
import type { BoardSetup, FieldOptionRow, FieldRow, LabelRow, Part, StatusRow, TicketTypeRow } from "../api/tacktick.ts";

/** What a board can have several of. */
export type Kind = "status" | "label" | "type" | "field" | "option";
export type Row = StatusRow | LabelRow | TicketTypeRow | FieldRow | FieldOptionRow;
/** A row with what each kind may have. */
export interface AnyPart {
  id: string;
  board_id: string;
  name: string;
  color?: string;
  kind?: string;
  icon?: string;
  field_id?: string;
  place?: string;
}
export const WORDS: Record<Kind, { one: string; many: string; about: string }> = {
  status: { one: "status", many: "Statuses", about: "The columns of the board, and what they mean." },
  label: { one: "label", many: "Labels", about: "A ticket can have several." },
  type: { one: "type", many: "Types", about: "Such as bug or feature." },
  field: { one: "field", many: "Fields", about: "What else your tickets need to say." },
  option: { one: "choice", many: "Choices", about: "" },
};
export const partOf = (kind: Kind, row: AnyPart): Part => ({ [{ status: "Status", label: "Label", type: "Type", field: "Field", option: "Option" }[kind]]: { row } }) as unknown as Part;

export function rowsOf(kind: Kind, b: BoardSetup, field?: string): AnyPart[] {
  const all = { status: b.statuses, label: [...b.labels].sort((x, y) => x.name.localeCompare(y.name)), type: b.types, field: b.fields, option: b.options.filter((o) => o.field_id === field) };
  return all[kind];
}
export function newPart(kind: Kind, b: BoardSetup, field?: string): AnyPart {
  const color = PALETTE[rowsOf(kind, b, field).length % PALETTE.length]!.value;
  const row = { id: newId(), board_id: b.board.id, name: "" };
  switch (kind) {
    case "status": return { ...row, color, kind: "doing", place: "" };
    case "label": return { ...row, color };
    case "type": return { ...row, color, icon: "square-check", place: "" };
    case "field": return { ...row, kind: "text", place: "" };
    case "option": return { ...row, color, field_id: field, place: "" };
  }
}

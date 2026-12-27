// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The pages of the space, without their text and without the rows of databases. Makes "All pages" if the space is new here. */
  "folio.start": { params: Start; result: Overview; error: never };
  /** The caller chooses the id, so sending it again is safe. */
  "folio.page.create": { params: CreatePage; result: PageInfo; error: never };
  "folio.page.change": { params: ChangePage; result: PageInfo; error: never };
  /** Into a database or out of it, a page gets other properties. Changes nothing. */
  "folio.page.preview_move": { params: PreviewMove; result: MovePreview; error: never };
  /** `agreed`: how many values may be lost. */
  "folio.page.move": { params: MovePage; result: null; error: never };
  /** A page with what is under it. Also makes a page from a template: then `{{today}}` and `{{me}}` in titles and text are replaced. `rows`: with the rows of its databases. */
  "folio.page.copy": { params: CopyPage; result: PageInfo; error: never };
  "folio.page.get": { params: GetPage; result: PageText; error: never };
  /** Each group is saved completely or not at all, so a block that was split is never saved by half. Groups do not wait for each other. */
  "folio.page.write": { params: WriteBlocks; result: Written[]; error: never };
  "folio.page.trash": { params: TrashPages; result: null; error: never };
  "folio.page.restore": { params: RestorePages; result: null; error: never };
  "folio.trash.list": { params: ListTrash; result: Trashed[]; error: never };
  /** For good, only from the trash. Not with an API key. */
  "folio.page.delete": { params: DeletePage; result: null; error: never };
  "folio.favorite.set": { params: SetFavorite; result: null; error: never };
  /** Pages with a link to this one. */
  "folio.page.backlinks": { params: Backlinks; result: Backlink[]; error: never };
  "folio.version.list": { params: ListVersions; result: VersionInfo[]; error: never };
  "folio.version.get": { params: GetVersion; result: OldText; error: never };
  /** What is on the page now becomes a version first, so this can be undone too. */
  "folio.version.restore": { params: RestoreVersion; result: PageText; error: never };
  /** One page as Markdown, one database as CSV, or everything below too, as ZIP. */
  "folio.export.start": { params: StartExport; result: null; error: never };
  "folio.export.get": { params: GetExport; result: ExportState; error: never };
  /** Makes a page with a database that has the columns "Name" and those given here. Both have the same id. Only "All pages" has another one than its page. */
  "folio.database.create": { params: CreateDatabase; result: DatabaseInfo; error: never };
  "folio.database.get": { params: GetDatabase; result: DatabaseInfo; error: never };
  /** The name of a database in own SQL. Queries that use the old one have to be changed. In the first day it follows the title by itself, until somebody sets it or a query on a page uses it. */
  "folio.database.change": { params: ChangeDatabase; result: null; error: never };
  "folio.column.add": { params: AddColumn; result: ColumnInfo; error: never };
  /** Never touches a value. For another type there is `folio.column.convert`. */
  "folio.column.change": { params: ChangeColumn; result: ColumnInfo; error: never };
  /** What would be lost. Changes nothing. */
  "folio.column.preview": { params: PreviewColumn; result: ColumnPreview; error: never };
  /** Refused with `folio.more_lost` if more would be lost than the user agreed to. */
  "folio.column.convert": { params: ConvertColumn; result: ColumnInfo; error: never };
  "folio.column.delete": { params: DeleteColumn; result: null; error: never };
  /** Brings a deleted column back, or the old type with the old values. Both sides of a relation come and go together. */
  "folio.column.undo": { params: UndoColumn; result: ColumnInfo; error: never };
  /** All choices of the column. One that is missing is taken out of the cells. */
  "folio.column.choices": { params: SaveChoices; result: ColumnInfo; error: never };
  "folio.view.save": { params: SaveView; result: null; error: never };
  "folio.view.delete": { params: DeleteView; result: null; error: never };
  "folio.row.list": { params: ListRows; result: RowPage; error: never };
  /** Groups with numbers and totals. Without `group`, one group with everything. */
  "folio.row.groups": { params: GroupRows; result: RowGroup[]; error: never };
  /** All or none. Cells that are not named stay. */
  "folio.row.save": { params: SaveRows; result: SavedRows; error: never };
  "folio.row.trash": { params: TrashRows; result: null; error: never };
  "folio.row.restore": { params: RestoreRows; result: null; error: never };
  /** A row as a page. What a page needs is made the first time. */
  "folio.row.open": { params: OpenRow; result: OpenedRow; error: never };
  "folio.formula.check": { params: CheckFormula; result: FormulaCheck; error: never };
  /** One SELECT over the databases of the space, 2 seconds and 1,000 rows at most. */
  "folio.sql.run": { params: RunSql; result: SqlResult; error: never };
  "folio.search": { params: Search; result: Found[]; error: never };
  /** Of a block, or of a cell if `cell` is given. Then the app sends it to the link. */
  "folio.file.add": { params: AddFile; result: UploadLink; error: never };
  "folio.file.finish": { params: FinishFile; result: null; error: never };
  "folio.file.link": { params: FileLink; result: string; error: never };
  /** What others change in this space, for one open window. */
  "folio.live": { params: Live; piece: News; error: never };
}

export type AddColumn = {
  column: NewColumn;
  database: Id<"Database">;
};

/** Of a block, or of a cell if `cell` is given. Then the app sends it to the link. */
export type AddFile = {
  cell?: [Id<"Column">, Id<"Page">] | null;
  id: Id<"Attached">;
  kind: string;
  name: string;
  page: Id<"Page">;
  size: number;
};

export type Backlink = {
  page: PageInfo;
  part: string;
};

/** Pages with a link to this one. */
export type Backlinks = {
  id: Id<"Page">;
};

export type BlockChange = ({
  Add: {
    block: BlockInfo;
  };
} | {
  Edit: {
    content: unknown;
    depth: number;
    id: Id<"Block">;
    kind: string;
    version: number;
  };
} | {
  Move: {
    id: Id<"Block">;
    place: string;
  };
} | {
  Delete: {
    id: Id<"Block">;
    version: number;
  };
});

export type BlockInfo = {
  /** Depends on `kind`, see the README. Checked by the server. */
  content: unknown;
  /** How far it is moved in, 0 to 8. Lists are not nested, so two people can edit two points of one list. */
  depth: number;
  edited_by: Id<"User">;
  id: Id<"Block">;
  /** text, heading, bullet, number, todo, toggle, quote, callout, code, divider, image, file, page, database, sql */
  kind: string;
  place: string;
  version: number;
};

/** The value of a cell. Empty cells are left out. */
export type Cell = ({
  Text: string;
} | {
  Number: number;
} | {
  Yes: boolean;
} | {
  Time: number;
} | {
  Many: string[];
} | {
  Problem: string;
});

/** None: an empty cell. */
export type CellEdit = {
  /** What the user saw before. If the cell has another value by now, nothing is saved. */
  from?: (Cell | null);
  to?: (Cell | null);
};

/** Never touches a value. For another type there is `folio.column.convert`. */
export type ChangeColumn = {
  id: Id<"Column">;
  name?: string | null;
  place?: string | null;
  settings?: (ColumnKind | null);
  sql_name?: string | null;
};

/** The name of a database in own SQL. Queries that use the old one have to be changed. In the first day it follows the title by itself, until somebody sets it or a query on a page uses it. */
export type ChangeDatabase = {
  id: Id<"Database">;
  sql_name: string;
};

export type ChangePage = {
  icon?: string | null;
  id: Id<"Page">;
  template?: boolean | null;
  title?: string | null;
};

export type CheckFormula = {
  /** If it is there already, to find circles */
  column?: Id<"Column"> | null;
  database: Id<"Database">;
  text: string;
  today: string;
};

export type ChoiceInfo = {
  color: string;
  id: Id<"Choice">;
  name: string;
  place: string;
};

export type ColumnInfo = {
  choices: ChoiceInfo[];
  /** Only of rollups and formulas: text, number, checkbox, day or time. So it has the filters, groups and totals of such a column. None if it has no result, then each of its cells is a `Problem` with the reason. */
  gives: string | null;
  id: Id<"Column">;
  name: string;
  place: string;
  settings: ColumnKind;
  /** The name in own SQL. Stays when the column is renamed. */
  sql_name: string;
  /** Until when the last change of type can be undone. */
  undo_until: number | null;
};

export type ColumnKind = ("Title" | "Text" | "Checkbox" | "Choice" | "Choices" | "People" | "Link" | "Files" | "CreatedAt" | "CreatedBy" | "EditedAt" | "EditedBy" | {
  Number: {
    decimals: number;
    unit: string;
  };
} | "Day" | "Time" | {
  Relation: {
    database: Id<"Database">;
    /** At most one row in a cell of this column. */
    one: boolean;
    other: Id<"Column">;
  };
} | {
  Rollup: {
    column: Id<"Column">;
    how: string;
    relation: Id<"Column">;
  };
} | {
  Formula: {
    text: string;
  };
});

export type ColumnPreview = {
  /** Up to 5 values that would be lost. */
  examples: string[];
  filled: number;
  lost: number;
  /** The other side of a relation, which goes too. */
  other_side: (OtherSide | null);
  /** Views, formulas and rollups that use it, by name. If one is in another database, that is behind it in brackets. */
  used_by: string[];
};

export type ColumnStep = ("Delete" | {
  Convert: ColumnKind;
} | "Undo");

/** Refused with `folio.more_lost` if more would be lost than the user agreed to. */
export type ConvertColumn = {
  agreed: number;
  id: Id<"Column">;
  to: ColumnKind;
};

/** A page with what is under it. Also makes a page from a template: then `{{today}}` and `{{me}}` in titles and text are replaced. `rows`: with the rows of its databases. */
export type CopyPage = {
  from: Id<"Page">;
  id: Id<"Page">;
  parent?: Id<"Page"> | null;
  place: string;
  rows: boolean;
  /** For `{{today}}`. Without it, the day in UTC */
  today?: string | null;
};

/** Makes a page with a database that has the columns "Name" and those given here. Both have the same id. Only "All pages" has another one than its page. */
export type CreateDatabase = {
  columns: NewColumn[];
  id: Id<"Database">;
  page: CreatePage;
};

/** The caller chooses the id, so sending it again is safe. */
export type CreatePage = {
  icon: string;
  id: Id<"Page">;
  parent?: Id<"Page"> | null;
  place: string;
  title: string;
};

export type DatabaseInfo = {
  columns: ColumnInfo[];
  /** Can still be brought back. */
  deleted: ColumnInfo[];
  id: Id<"Database">;
  page: PageInfo;
  rows: number;
  sql_name: string;
  templates: PageInfo[];
  views: ViewInfo[];
};

export type DeleteColumn = {
  agreed: number;
  id: Id<"Column">;
};

/** For good, only from the trash. */
export type DeletePage = {
  id: Id<"Page">;
};

export type DeleteView = {
  id: Id<"View">;
};

export type ExportState = ({
  Working: {
    pages: number;
  };
} | {
  Ready: {
    /** Files that did not fit */
    left_out: string[];
    link: string;
  };
} | {
  Failed: {
    message: string;
  };
});

export type Favorite = {
  page: Id<"Page">;
  place: string;
};

export type FileLink = {
  id: Id<"Attached">;
  /** small, large; for images only */
  image?: string | null;
};

export type Filter = ({
  All: Filter[];
} | {
  Any: Filter[];
} | {
  One: {
    column: Id<"Column">;
    how: string;
    value: (FilterValue | null);
  };
});

export type FilterInput = ({
  All: FilterInput[];
} | {
  Any: FilterInput[];
} | {
  One: {
    column: Id<"Column">;
    how: string;
    value?: (FilterValue | null);
  };
});

export type FilterValue = ({
  Fixed: Cell;
} | {
  FromToday: number;
} | "Me");

export type FinishFile = {
  id: Id<"Attached">;
};

/** Either `gives` with `examples`, or `problem` with `at`, the place in the text as JavaScript counts. */
export type FormulaCheck = {
  at: number | null;
  /** The results for the first three rows. None: empty */
  examples: (Cell | null)[];
  /** text, number, checkbox, day, time */
  gives: string | null;
  problem: string | null;
};

export type Found = {
  icon: string;
  id: Id<"Page">;
  part: string;
  /** The titles above it. */
  path: string[];
  title: string;
};

export type GetDatabase = {
  id: Id<"Database">;
};

export type GetExport = {
  id: Id<"Export">;
};

export type GetPage = {
  id: Id<"Page">;
  /** For `today()` in its properties. Without it, the day in UTC */
  today?: string | null;
};

export type GetVersion = {
  id: Id<"PageVersion">;
};

export type Group = {
  /** day, week, month, year; only for days and times */
  by: string | null;
  column: Id<"Column">;
  hide_empty: boolean;
};

export type GroupInput = {
  /** day, week, month, year; only for days and times */
  by?: string | null;
  column: Id<"Column">;
  hide_empty: boolean;
};

/** Groups with numbers and totals. Without `group`, one group with everything. */
export type GroupRows = {
  database: Id<"Database">;
  filter?: (FilterInput | null);
  group?: (GroupInput | null);
  today: string;
  totals: ShownColumnInput[];
};

export type ListRows = {
  after?: string | null;
  count: number;
  database: Id<"Database">;
  filter?: (FilterInput | null);
  /** Only one group, by what `folio.row.groups` gave. */
  group?: [GroupInput, (Cell | null)] | null;
  sort: Sort[];
  /** The day where the user is, for `today()`. */
  today: string;
  /** Only those in the trash. */
  trashed: boolean;
  /** Only rows whose title has these words, for choosing one in a relation. */
  typed?: string | null;
};

export type ListTrash = Record<string, never>;

export type ListVersions = {
  page: Id<"Page">;
};

/** What others change in this space, for one open window. */
export type Live = Record<string, never>;

export type LostProperty = {
  name: string;
  pages: number;
};

/** `agreed`: how many values may be lost. */
export type MovePage = {
  agreed: number;
  id: Id<"Page">;
  parent?: Id<"Page"> | null;
  place: string;
};

export type MovePreview = {
  /** Properties with the same name and type go along. These have none there. */
  lost: LostProperty[];
};

export type NewColumn = {
  id: Id<"Column">;
  name: string;
  place: string;
  settings: ColumnKind;
};

export type NewRow = {
  cells: Record<string, Cell>;
  /** The page of a row or template: its text and values are copied. If a template becomes a row, `{{today}}` and `{{me}}` in its title and text are replaced. */
  from?: Id<"Page"> | null;
  id: Id<"Page">;
  place: string;
  /** Makes a template instead of a row. */
  template: boolean;
};

export type News = ("Ready" | "LoadAgain" | "StillHere" | "Tree" | {
  Page: {
    blocks: Id<"Block">[];
    id: Id<"Page">;
  };
} | {
  Database: {
    id: Id<"Database">;
  };
} | {
  Rows: {
    database: Id<"Database">;
    ids: Id<"Page">[];
  };
});

export type OldText = {
  blocks: BlockInfo[];
  version: VersionInfo;
};

/** A row as a page. What a page needs is made the first time. */
export type OpenRow = {
  database: Id<"Database">;
  id: Id<"Page">;
  today: string;
};

export type OpenedRow = {
  row: RowInfo;
  text: PageText;
};

export type OtherSide = {
  column: string;
  database: string;
};

export type Overview = {
  /** Of this user. */
  favorites: Favorite[];
  /** "All pages" */
  home: Id<"Database">;
  pages: PageInfo[];
};

export type PageInfo = {
  /** Not complete yet, and cannot be edited. */
  copying: boolean;
  /** Where its properties are: the database it is a row of, else "All pages". None for databases. */
  database: Id<"Database"> | null;
  edited_at: number;
  edited_by: Id<"User">;
  icon: string;
  id: Id<"Page">;
  /** page, database, or home: the hidden database "All pages" of the space. */
  kind: string;
  /** The page it is under. For a row: the page of its database. */
  parent: Id<"Page"> | null;
  place: string;
  template: boolean;
  title: string;
};

export type PageText = {
  blocks: BlockInfo[];
  /** Of its properties. */
  columns: ColumnInfo[];
  page: PageInfo;
  path: PageInfo[];
  /** Its properties. None for databases. */
  row: (RowInfo | null);
  /** Of all pages and rows that the text and the properties link to. One that is missing is gone or in the trash. */
  titles: Record<string, string>;
};

/** What would be lost. Changes nothing. */
export type PreviewColumn = {
  id: Id<"Column">;
  step: ColumnStep;
};

/** Into a database or out of it, a page gets other properties. Changes nothing. */
export type PreviewMove = {
  id: Id<"Page">;
  parent?: Id<"Page"> | null;
};

export type RestorePages = {
  ids: Id<"Page">[];
};

export type RestoreRows = {
  database: Id<"Database">;
  ids: Id<"Page">[];
};

/** What is on the page now becomes a version first, so this can be undone too. */
export type RestoreVersion = {
  id: Id<"PageVersion">;
};

export type RowEdit = {
  cells: Record<string, CellEdit>;
  id: Id<"Page">;
  /** Dragged to another place. */
  place?: string | null;
};

export type RowGroup = {
  rows: number;
  totals: Record<string, Cell>;
  /** None: rows without a value */
  value: (Cell | null);
};

export type RowInfo = {
  cells: Record<string, Cell>;
  icon: string;
  id: Id<"Page">;
  /** The first picture in this text, for `folio.file.link`. A gallery without a column for its picture shows it. */
  picture: Id<"Attached"> | null;
  place: string;
  /** The row is also a page. This says whether something is written on it. */
  text: boolean;
};

export type RowPage = {
  next: string | null;
  rows: RowInfo[];
  /** Titles of the rows that are linked here, and names of files. Those of rows in the trash are missing, as these are not linked now. */
  titles: Record<string, string>;
};

/** One SELECT over the databases of the space, 2 seconds and 1,000 rows at most. */
export type RunSql = {
  sql: string;
  /** Can be used as `:today` */
  today: string;
};

/** All choices of the column. One that is missing is taken out of the cells. */
export type SaveChoices = {
  choices: ChoiceInfo[];
  column: Id<"Column">;
};

/** All or none. Cells that are not named stay. */
export type SaveRows = {
  add: NewRow[];
  database: Id<"Database">;
  edit: RowEdit[];
  today: string;
};

export type SaveView = {
  database: Id<"Database">;
  view: ViewInfoInput;
};

export type SavedRows = ({
  Saved: {
    rows: RowInfo[];
  };
} | {
  Conflict: {
    now: RowInfo[];
  };
});

export type Search = {
  count: number;
  typed: string;
};

export type SetFavorite = {
  page: Id<"Page">;
  /** None: not any more */
  place?: string | null;
};

export type ShownColumn = {
  column: Id<"Column">;
  /** Below the column: like the `how` of a rollup. */
  total: string | null;
  width: number;
};

export type ShownColumnInput = {
  column: Id<"Column">;
  /** Below the column: like the `how` of a rollup. */
  total?: string | null;
  width: number;
};

export type Sort = {
  column: Id<"Column">;
  down: boolean;
};

export type SqlResult = {
  columns: string[];
  more: boolean;
  rows: (Cell | null)[][];
};

/** The pages of the space, without their text and without the rows of databases. Makes "All pages" if the space is new here. */
export type Start = Record<string, never>;

/** One page as Markdown, one database as CSV, or everything below too, as ZIP. */
export type StartExport = {
  below: boolean;
  id: Id<"Export">;
  page: Id<"Page">;
  today: string;
  /** For a CSV: only what this view shows */
  view?: Id<"View"> | null;
};

export type TrashPages = {
  ids: Id<"Page">[];
};

export type TrashRows = {
  database: Id<"Database">;
  ids: Id<"Page">[];
};

export type Trashed = {
  page: PageInfo;
  rows: number;
  under_it: number;
  until: number;
};

/** Brings a deleted column back, or the old type with the old values. Both sides of a relation come and go together. */
export type UndoColumn = {
  agreed: number;
  id: Id<"Column">;
};

/** Where and how to send a file: a `PUT` to `url` with exactly these headers. */
export type UploadLink = {
  headers: ([string, string])[];
  url: string;
};

export type VersionInfo = {
  at: number;
  /** Who wrote since the version before. */
  by: Id<"User">[];
  id: Id<"PageVersion">;
  title: string;
};

export type ViewInfo = {
  columns: ShownColumn[];
  filter: (Filter | null);
  group: (Group | null);
  id: Id<"View">;
  kind: ViewKind;
  name: string;
  place: string;
  /** Empty: the order the users have made by dragging. */
  sort: Sort[];
};

export type ViewInfoInput = {
  columns: ShownColumnInput[];
  filter?: (FilterInput | null);
  group?: (GroupInput | null);
  id: Id<"View">;
  kind: ViewKindInput;
  name: string;
  place: string;
  /** Empty: the order the users have made by dragging. */
  sort: Sort[];
};

export type ViewKind = ("Table" | "List" | "Board" | {
  Gallery: {
    picture: Id<"Column"> | null;
  };
} | {
  Calendar: {
    from: Id<"Column">;
    to: Id<"Column"> | null;
  };
});

export type ViewKindInput = ("Table" | "List" | "Board" | {
  Gallery: {
    picture?: Id<"Column"> | null;
  };
} | {
  Calendar: {
    from: Id<"Column">;
    to?: Id<"Column"> | null;
  };
});

/** Each group is saved completely or not at all, so a block that was split is never saved by half. Groups do not wait for each other. */
export type WriteBlocks = {
  groups: BlockChange[][];
  page: Id<"Page">;
};

export type Written = ({
  Saved: {
    versions: ([Id<"Block">, number])[];
  };
} | {
  Conflict: {
    now: BlockInfo[];
  };
} | {
  Refused: {
    code: string;
    message: string;
  };
});

// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** All pages and databases of the space, without their text and without the rows of databases, and the user's favorites. Makes "All pages" if the space is new here. */
  "folio.start": { params: Start; result: Overview; error: never };
  /** Creates an empty page. Under a database, it is a new row of it. The caller chooses the id, so sending it again is safe. The text follows with `folio.page.write`. */
  "folio.page.create": { params: CreatePage; result: PageInfo; error: never };
  /** Changes the title or icon of a page, or makes it a template or not. Empty fields stay as they are. */
  "folio.page.change": { params: ChangePage; result: PageInfo; error: never };
  /** Tells which values of its properties a page would lose if it is moved, e.g. into a database or out of it. Moves nothing. */
  "folio.page.preview_move": { params: PreviewMove; result: MovePreview; error: never };
  /** Moves a page with everything under it to another page, or to another place in its list. */
  "folio.page.move": { params: MovePage; result: null; error: never };
  /** Copies a page with everything under it. Also makes a page from a template: then `{{today}}` and `{{me}}` in titles and text are replaced. A large copy goes on in the background; until then `copying` is true. */
  "folio.page.copy": { params: CopyPage; result: PageInfo; error: never };
  /** One page with its text, as blocks, and its properties. The ids come from `folio.start`, `folio.search` or `folio.row.list`: a row of a database is a page too. */
  "folio.page.get": { params: GetPage; result: PageText; error: never };
  /** Changes the text of a page: adds, edits, moves or deletes blocks. Read it first with `folio.page.get`. Each group is saved completely or not at all, and the reply says for each whether it was saved, or refused because somebody else changed the block. */
  "folio.page.write": { params: WriteBlocks; result: Written[]; error: never };
  /** Puts pages with everything under them into the trash, up to 500 at once. They can be brought back for 30 days. */
  "folio.page.trash": { params: TrashPages; result: null; error: never };
  /** Brings pages back from the trash, with everything that went there with them. The ids come from `folio.trash.list`. */
  "folio.page.restore": { params: RestorePages; result: null; error: never };
  /** Lists the pages in the trash of the space, the last deleted first. Deleted rows of a database are in `folio.row.list` with `trashed`. */
  "folio.trash.list": { params: ListTrash; result: Trashed[]; error: never };
  /** For good, only from the trash. Not with an API key. */
  "folio.page.delete": { params: DeletePage; result: null; error: never };
  /** Makes a page a favorite of the user, or takes that away. Nobody else sees it. */
  "folio.favorite.set": { params: SetFavorite; result: null; error: never };
  /** Lists the pages with a link to this one, and the text around the link. */
  "folio.page.backlinks": { params: Backlinks; result: Backlink[]; error: never };
  /** Lists older versions of the text of a page, the newest first. Their text comes from `folio.version.get`. */
  "folio.version.list": { params: ListVersions; result: VersionInfo[]; error: never };
  /** The text of one older version of a page. */
  "folio.version.get": { params: GetVersion; result: OldText; error: never };
  /** Puts an older version of the text back on the page. What is on it now becomes a version first, so this can be undone too. */
  "folio.version.restore": { params: RestoreVersion; result: PageText; error: never };
  /** Starts to write a page as Markdown or a database as CSV, or with everything below it as ZIP. Then ask `folio.export.get` every few seconds until it is ready. */
  "folio.export.start": { params: StartExport; result: null; error: never };
  /** How far an export is. When it is ready, it gives a link to download the file. The export is kept for a day, only for the user who started it. */
  "folio.export.get": { params: GetExport; result: ExportState; error: never };
  /** Creates a page with a database on it. It has a column "Name" and those given here. The database gets the same id as its page: `id` and `page.id` have to be equal. Rows are added with `folio.row.save`. */
  "folio.database.create": { params: CreateDatabase; result: DatabaseInfo; error: never };
  /** Permanently makes an ordinary page a database, with its title, icon, place, parent and incoming links unchanged. Its text, files, history and safely transferable "All pages" properties move into the first row. `first_row` is the id of that new page; `columns` are added after "Name". A database or a row of another database cannot be converted, and there is no way back. */
  "folio.database.convert": { params: ConvertDatabase; result: DatabaseInfo; error: never };
  /** A database without its rows: columns with their types and choices, views, templates and the number of rows. Needed before reading or writing rows, as cells are named by the id of the column. */
  "folio.database.get": { params: GetDatabase; result: DatabaseInfo; error: never };
  /** Changes the name of a database for `folio.sql.run`. Queries that use the old one have to be changed. The title is changed with `folio.page.change`. */
  "folio.database.change": { params: ChangeDatabase; result: null; error: never };
  /** Adds a column to a database. A relation also gets its column in the other database. */
  "folio.column.add": { params: AddColumn; result: ColumnInfo; error: never };
  /** Changes the name, place or settings of a column. The values stay. Empty fields stay as they are. For another type there is `folio.column.convert`. */
  "folio.column.change": { params: ChangeColumn; result: ColumnInfo; error: never };
  /** Tells how many values would be lost if a column gets another type, is deleted, or if that is undone, and what uses the column. Changes nothing. */
  "folio.column.preview": { params: PreviewColumn; result: ColumnPreview; error: never };
  /** Gives a column another type and converts its values. Can be undone for 30 days with `folio.column.undo`. */
  "folio.column.convert": { params: ConvertColumn; result: ColumnInfo; error: never };
  /** Deletes a column with its values; of a relation, also the column on the other side. Can be undone for 30 days with `folio.column.undo`. */
  "folio.column.delete": { params: DeleteColumn; result: null; error: never };
  /** Brings a deleted column back, or the type that a column had before with the old values. What was typed since the change of type is lost. */
  "folio.column.undo": { params: UndoColumn; result: ColumnInfo; error: never };
  /** Saves the choices of a column of the type choice or choices. Send all of them, with their ids: one that is missing is also taken out of the cells. */
  "folio.column.choices": { params: SaveChoices; result: ColumnInfo; error: never };
  /** Creates a view of a database, or replaces it: a table, board, list, gallery or calendar with its filter, order and columns. The caller chooses the id of a new one. */
  "folio.view.save": { params: SaveView; result: null; error: never };
  /** Deletes a view of a database. The rows stay. The last view cannot be deleted. */
  "folio.view.delete": { params: DeleteView; result: null; error: never };
  /** Lists rows of a database with their cells, filtered and sorted. The columns are explained by `folio.database.get`. */
  "folio.row.list": { params: ListRows; result: RowPage; error: never };
  /** Counts the rows of a database in groups, with totals of columns. Without `group`, there is one group with everything. */
  "folio.row.groups": { params: GroupRows; result: RowGroup[]; error: never };
  /** Adds rows to a database and changes cells of others. Cells that are not named stay. Either everything is saved or nothing: if a cell has another value than `from` by now, the reply is `Conflict` with the present rows. */
  "folio.row.save": { params: SaveRows; result: SavedRows; error: never };
  /** Puts rows of a database into the trash. They can be brought back for 30 days. */
  "folio.row.trash": { params: TrashRows; result: null; error: never };
  /** Brings rows of a database back from the trash. They are listed by `folio.row.list` with `trashed`. */
  "folio.row.restore": { params: RestoreRows; result: null; error: never };
  /** A row of a database with its cells and the text on its page. */
  "folio.row.open": { params: OpenRow; result: OpenedRow; error: never };
  /** Checks the text of a formula for a column. Gives its type and the results for the first three rows, or what is wrong and where. Saves nothing. */
  "folio.formula.check": { params: CheckFormula; result: FormulaCheck; error: never };
  /** Runs one SELECT over the databases of the space and gives its rows, at most 1,000 within 2 seconds. Tables and columns have the `sql_name` of `folio.database.get`; every table also has `id` and `name`. "All pages" is `all_pages`. It cannot change anything. */
  "folio.sql.run": { params: RunSql; result: SqlResult; error: never };
  /** Finds pages and rows of databases by the words in their title or text. Those with the words in the title come first. */
  "folio.search": { params: Search; result: Found[]; error: never };
  /** For apps: a link to send a file of a block, or of a cell if `cell` is given. */
  "folio.file.add": { params: AddFile; result: UploadLink; error: never };
  /** For apps, after a file was sent to the link of `folio.file.add`. */
  "folio.file.finish": { params: FinishFile; result: null; error: never };
  /** Gives a link to download a file or picture of a page or cell. It works for 5 minutes. The ids come from the blocks and cells. */
  "folio.file.link": { params: FileLink; result: string; error: never };
  /** What others change in this space, for one open window. */
  "folio.live": { params: Live; piece: News; error: never };
}

/** Adds a column to a database. A relation also gets its column in the other database. */
export type AddColumn = {
  column: NewColumn;
  database: Id<"Database">;
};

/** For apps: a link to send a file of a block, or of a cell if `cell` is given. */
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

/** Lists the pages with a link to this one, and the text around the link. */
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
  /** Depends on `kind`. Most have `{"text": [{"text": "Hello", "marks": ["bold"]}]}`, where `marks` may be missing; a heading also has `"level"` 1 to 3, a todo `"done"`, a callout `"icon"`. code: `{"code", "language"}`, divider: `{}`, page: `{"page": id}`, database: `{"database": id, "view": id}`, sql: `{"sql", "title"}`, image and file: `{"file": id, "name"}`. Other fields are refused. */
  content: unknown;
  /** How far it is moved in, 0 to 8. Lists are not nested, so two people can edit two points of one list. */
  depth: number;
  edited_by: Id<"User">;
  id: Id<"Block">;
  /** text, heading, bullet, number, todo, toggle, quote, callout, code, divider, image, file, page, database, sql */
  kind: string;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
  place: string;
  /** Of a new block: 0. */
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

/** Changes the name, place or settings of a column. The values stay. Empty fields stay as they are. For another type there is `folio.column.convert`. */
export type ChangeColumn = {
  id: Id<"Column">;
  name?: string | null;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
  place?: string | null;
  settings?: (ColumnKind | null);
  /** The name for `folio.sql.run`. */
  sql_name?: string | null;
};

/** Changes the name of a database for `folio.sql.run`. Queries that use the old one have to be changed. The title is changed with `folio.page.change`. */
export type ChangeDatabase = {
  id: Id<"Database">;
  sql_name: string;
};

/** Changes the title or icon of a page, or makes it a template or not. Empty fields stay as they are. */
export type ChangePage = {
  icon?: string | null;
  id: Id<"Page">;
  template?: boolean | null;
  title?: string | null;
};

/** Checks the text of a formula for a column. Gives its type and the results for the first three rows, or what is wrong and where. Saves nothing. */
export type CheckFormula = {
  /** If it is there already, to find circles */
  column?: Id<"Column"> | null;
  database: Id<"Database">;
  /** Columns are written as `{id}`, e.g. `if({id} > 10, "many", "few")`. */
  text: string;
  /** The day where the user is, `2026-12-31`. */
  today: string;
};

export type ChoiceInfo = {
  color: string;
  id: Id<"Choice">;
  name: string;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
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

/** Gives a column another type and converts its values. Can be undone for 30 days with `folio.column.undo`. */
export type ConvertColumn = {
  /** How many values may be lost. If it would be more, nothing is done and the error is `folio.more_lost`. See `folio.column.preview`. */
  agreed: number;
  id: Id<"Column">;
  to: ColumnKind;
};

/** Permanently makes an ordinary page a database, with its title, icon, place, parent and incoming links unchanged. Its text, files, history and safely transferable "All pages" properties move into the first row. `first_row` is the id of that new page; `columns` are added after "Name". A database or a row of another database cannot be converted, and there is no way back. */
export type ConvertDatabase = {
  columns: NewColumn[];
  first_row: Id<"Page">;
  id: Id<"Page">;
};

/** Copies a page with everything under it. Also makes a page from a template: then `{{today}}` and `{{me}}` in titles and text are replaced. A large copy goes on in the background; until then `copying` is true. */
export type CopyPage = {
  /** The page that is copied. */
  from: Id<"Page">;
  /** Of the new page. The caller chooses it. */
  id: Id<"Page">;
  /** Empty: at the top of the space. */
  parent?: Id<"Page"> | null;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
  place: string;
  /** Also the rows of its databases. */
  rows: boolean;
  /** For `{{today}}`. Without it, the day in UTC */
  today?: string | null;
};

/** Creates a page with a database on it. It has a column "Name" and those given here. The database gets the same id as its page: `id` and `page.id` have to be equal. Rows are added with `folio.row.save`. */
export type CreateDatabase = {
  columns: NewColumn[];
  id: Id<"Database">;
  page: CreatePage;
};

/** Creates an empty page. Under a database, it is a new row of it. The caller chooses the id, so sending it again is safe. The text follows with `folio.page.write`. */
export type CreatePage = {
  /** An emoji, or empty. */
  icon: string;
  id: Id<"Page">;
  /** The page or database it goes under. Empty: at the top of the space. */
  parent?: Id<"Page"> | null;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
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

/** Deletes a column with its values; of a relation, also the column on the other side. Can be undone for 30 days with `folio.column.undo`. */
export type DeleteColumn = {
  /** How many values may be lost. If it would be more, nothing is done and the error is `folio.more_lost`. See `folio.column.preview`. */
  agreed: number;
  id: Id<"Column">;
};

/** For good, only from the trash. */
export type DeletePage = {
  id: Id<"Page">;
};

/** Deletes a view of a database. The rows stay. The last view cannot be deleted. */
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

/** Gives a link to download a file or picture of a page or cell. It works for 5 minutes. The ids come from the blocks and cells. */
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

/** For apps, after a file was sent to the link of `folio.file.add`. */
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

/** A database without its rows: columns with their types and choices, views, templates and the number of rows. Needed before reading or writing rows, as cells are named by the id of the column. */
export type GetDatabase = {
  id: Id<"Database">;
};

/** How far an export is. When it is ready, it gives a link to download the file. The export is kept for a day, only for the user who started it. */
export type GetExport = {
  id: Id<"Export">;
};

/** One page with its text, as blocks, and its properties. The ids come from `folio.start`, `folio.search` or `folio.row.list`: a row of a database is a page too. */
export type GetPage = {
  id: Id<"Page">;
  /** For `today()` in its properties. Without it, the day in UTC */
  today?: string | null;
};

/** The text of one older version of a page. */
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

/** Counts the rows of a database in groups, with totals of columns. Without `group`, there is one group with everything. */
export type GroupRows = {
  database: Id<"Database">;
  filter?: (FilterInput | null);
  group?: (GroupInput | null);
  /** The day where the user is, `2026-12-31`. */
  today: string;
  /** Which columns, and how each is totalled. The `width` does not matter. */
  totals: ShownColumnInput[];
};

/** Lists rows of a database with their cells, filtered and sorted. The columns are explained by `folio.database.get`. */
export type ListRows = {
  /** `next` of the last page. */
  after?: string | null;
  /** 1 to 200. */
  count: number;
  database: Id<"Database">;
  filter?: (FilterInput | null);
  /** Only one group, by what `folio.row.groups` gave. */
  group?: [GroupInput, (Cell | null)] | null;
  /** Empty: the order the users have made by dragging. */
  sort: Sort[];
  /** The day where the user is, `2026-12-31`. */
  today: string;
  /** Only those in the trash. */
  trashed: boolean;
  /** Only rows whose title has these words, for choosing one in a relation. */
  typed?: string | null;
};

/** Lists the pages in the trash of the space, the last deleted first. Deleted rows of a database are in `folio.row.list` with `trashed`. */
export type ListTrash = Record<string, never>;

/** Lists older versions of the text of a page, the newest first. Their text comes from `folio.version.get`. */
export type ListVersions = {
  page: Id<"Page">;
};

/** What others change in this space, for one open window. */
export type Live = Record<string, never>;

export type LostProperty = {
  name: string;
  pages: number;
};

/** Moves a page with everything under it to another page, or to another place in its list. */
export type MovePage = {
  /** How many values of properties may be lost, see `folio.page.preview_move`. If it would be more, nothing is done. */
  agreed: number;
  id: Id<"Page">;
  /** Empty: to the top of the space. */
  parent?: Id<"Page"> | null;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
  place: string;
};

export type MovePreview = {
  /** Properties with the same name and type go along. These have none there. */
  lost: LostProperty[];
};

export type NewColumn = {
  /** The caller chooses it. */
  id: Id<"Column">;
  name: string;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
  place: string;
  settings: ColumnKind;
};

export type NewRow = {
  cells: Record<string, Cell>;
  /** The page of a row or template: its text and values are copied. If a template becomes a row, `{{today}}` and `{{me}}` in its title and text are replaced. */
  from?: Id<"Page"> | null;
  /** The caller chooses it. It is also the id of its page. */
  id: Id<"Page">;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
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

/** A row of a database with its cells and the text on its page. */
export type OpenRow = {
  database: Id<"Database">;
  id: Id<"Page">;
  /** The day where the user is, `2026-12-31`. */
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
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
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

/** Tells how many values would be lost if a column gets another type, is deleted, or if that is undone, and what uses the column. Changes nothing. */
export type PreviewColumn = {
  id: Id<"Column">;
  step: ColumnStep;
};

/** Tells which values of its properties a page would lose if it is moved, e.g. into a database or out of it. Moves nothing. */
export type PreviewMove = {
  id: Id<"Page">;
  parent?: Id<"Page"> | null;
};

/** Brings pages back from the trash, with everything that went there with them. The ids come from `folio.trash.list`. */
export type RestorePages = {
  ids: Id<"Page">[];
};

/** Brings rows of a database back from the trash. They are listed by `folio.row.list` with `trashed`. */
export type RestoreRows = {
  database: Id<"Database">;
  ids: Id<"Page">[];
};

/** Puts an older version of the text back on the page. What is on it now becomes a version first, so this can be undone too. */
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

/** Runs one SELECT over the databases of the space and gives its rows, at most 1,000 within 2 seconds. Tables and columns have the `sql_name` of `folio.database.get`; every table also has `id` and `name`. "All pages" is `all_pages`. It cannot change anything. */
export type RunSql = {
  sql: string;
  /** The day where the user is, `2026-12-31`. Can be used as `:today`. */
  today: string;
};

/** Saves the choices of a column of the type choice or choices. Send all of them, with their ids: one that is missing is also taken out of the cells. */
export type SaveChoices = {
  choices: ChoiceInfo[];
  column: Id<"Column">;
};

/** Adds rows to a database and changes cells of others. Cells that are not named stay. Either everything is saved or nothing: if a cell has another value than `from` by now, the reply is `Conflict` with the present rows. */
export type SaveRows = {
  add: NewRow[];
  database: Id<"Database">;
  edit: RowEdit[];
  /** The day where the user is, `2026-12-31`. */
  today: string;
};

/** Creates a view of a database, or replaces it: a table, board, list, gallery or calendar with its filter, order and columns. The caller chooses the id of a new one. */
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

/** Finds pages and rows of databases by the words in their title or text. Those with the words in the title come first. */
export type Search = {
  /** 1 to 100. */
  count: number;
  /** Words. A page has to have all of them; the last one may be only the beginning of a word. */
  typed: string;
};

/** Makes a page a favorite of the user, or takes that away. Nobody else sees it. */
export type SetFavorite = {
  page: Id<"Page">;
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. None: not a favorite any more. */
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

/** All pages and databases of the space, without their text and without the rows of databases, and the user's favorites. Makes "All pages" if the space is new here. */
export type Start = Record<string, never>;

/** Starts to write a page as Markdown or a database as CSV, or with everything below it as ZIP. Then ask `folio.export.get` every few seconds until it is ready. */
export type StartExport = {
  /** Everything under it too, as ZIP. */
  below: boolean;
  /** The caller chooses it. */
  id: Id<"Export">;
  /** For a database: its page. */
  page: Id<"Page">;
  /** The day where the user is, `2026-12-31`. */
  today: string;
  /** For a CSV: only what this view shows */
  view?: Id<"View"> | null;
};

/** Puts pages with everything under them into the trash, up to 500 at once. They can be brought back for 30 days. */
export type TrashPages = {
  ids: Id<"Page">[];
};

/** Puts rows of a database into the trash. They can be brought back for 30 days. */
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

/** Brings a deleted column back, or the type that a column had before with the old values. What was typed since the change of type is lost. */
export type UndoColumn = {
  /** How many values may be lost. If it would be more, nothing is done and the error is `folio.more_lost`. See `folio.column.preview`. */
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
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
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
  /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */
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

/** Changes the text of a page: adds, edits, moves or deletes blocks. Read it first with `folio.page.get`. Each group is saved completely or not at all, and the reply says for each whether it was saved, or refused because somebody else changed the block. */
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

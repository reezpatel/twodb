export interface LabelLayout { id: string; name: string; group: "Sheets" | "Rolls"; pageW: number; pageH: number; labelW: number; labelH: number; cols: number; rows: number; marginTop: number; marginLeft: number; gapX: number; gapY: number }
const roll = (id: string, name: string, w: number, h: number): LabelLayout => ({ id, name, group: "Rolls", pageW: w, pageH: h, labelW: w, labelH: h, cols: 1, rows: 1, marginTop: 0, marginLeft: 0, gapX: 0, gapY: 0 });
/** Archived Repack stock dimensions, retained exactly (millimetres). */
export const LAYOUTS: LabelLayout[] = [
  { id: "a4-5x13", name: "A4 · 65 per sheet · 38×21 mm (Avery L7651)", group: "Sheets", pageW: 210, pageH: 297, labelW: 38.1, labelH: 21.2, cols: 5, rows: 13, marginTop: 10.7, marginLeft: 4.75, gapX: 2.5, gapY: 0 },
  { id: "a4-4x10", name: "A4 · 40 per sheet · 48.5×25.4 mm", group: "Sheets", pageW: 210, pageH: 297, labelW: 48.5, labelH: 25.4, cols: 4, rows: 10, marginTop: 21.5, marginLeft: 8, gapX: 0, gapY: 0 },
  { id: "a4-3x8", name: "A4 · 24 per sheet · 70×37 mm", group: "Sheets", pageW: 210, pageH: 297, labelW: 70, labelH: 37, cols: 3, rows: 8, marginTop: 0.5, marginLeft: 0, gapX: 0, gapY: 0 },
  { id: "a4-2x7", name: "A4 · 14 per sheet · 99×38 mm (boxes)", group: "Sheets", pageW: 210, pageH: 297, labelW: 99.1, labelH: 38.1, cols: 2, rows: 7, marginTop: 15.1, marginLeft: 4.65, gapX: 2.5, gapY: 0 },
  { id: "letter-3x10", name: "US Letter · 30 per sheet · 2⅝×1 in (Avery 5160)", group: "Sheets", pageW: 215.9, pageH: 279.4, labelW: 66.675, labelH: 25.4, cols: 3, rows: 10, marginTop: 12.7, marginLeft: 4.76, gapX: 3.175, gapY: 0 },
  roll("roll-50x25", "Roll · 50×25 mm", 50, 25), roll("roll-40x30", "Roll · 40×30 mm", 40, 30), roll("roll-30x20", "Roll · 30×20 mm", 30, 20), roll("roll-25x25", "Roll · 25×25 mm (tiny parts)", 25, 25), roll("brother-62x29", "Brother QL · 62×29 mm (DK-11209)", 62, 29),
];
export const layoutById = (id: string) => LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[0]!;
export const perPage = (layout: LabelLayout) => layout.cols * layout.rows;
export interface LabelSpec { code: string; display: string; title?: string; subtitle?: string }
export interface PrintOptions { layoutId: string; qr: "code" | "link"; offset: number; showText: boolean; copies: number }
export const DEFAULT_PRINT: PrintOptions = { layoutId: "a4-5x13", qr: "code", offset: 0, showText: true, copies: 1 };
export function printPages(labels: LabelSpec[], layout: LabelLayout, opts: PrintOptions): (LabelSpec | null)[][] {
  const slots: (LabelSpec | null)[] = [], offset = perPage(layout) > 1 ? Math.max(0, Math.min(opts.offset, perPage(layout) - 1)) : 0;
  for (let i = 0; i < offset; i++) slots.push(null);
  for (const label of labels) for (let copy = 0; copy < Math.max(1, Math.min(10, opts.copies)); copy++) slots.push(label);
  const pages: (LabelSpec | null)[][] = [];
  for (let i = 0; i < slots.length; i += perPage(layout)) pages.push(slots.slice(i, i + perPage(layout)));
  return pages;
}
export const printPageCount = (count: number, layout: LabelLayout, opts: PrintOptions) => Math.ceil((count * Math.max(1, opts.copies) + (perPage(layout) > 1 ? opts.offset : 0)) / perPage(layout));

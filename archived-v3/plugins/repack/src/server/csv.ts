import Papa from "papaparse";

export const CSV_HEADERS = [
  "Name",
  "Label",
  "Category",
  "Quantity",
  "Unit",
  "Min stock",
  "Location",
  "Tags",
  "Barcodes",
  "Part number",
  "Manufacturer",
  "Supplier",
  "Unit cost",
  "Purchase URL",
  "Datasheet URL",
  "Description",
  "Notes",
  "Specs",
];

/** RFC-4180 with a BOM-free UTF-8 body and CRLF line ends (opens in any spreadsheet). */
export const toCsv = (rows: (string | number | null | undefined)[][]): string =>
  Papa.unparse(
    rows.map((r) => r.map((v) => v ?? "")),
    { newline: "\r\n" },
  ) + "\r\n";

export const parseCsv = (text: string): string[][] =>
  (Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" }).data as string[][]).filter((r) => r.some((c) => c.trim() !== ""));

const ALIASES: Record<string, string> = {
  name: "name",
  title: "name",
  item: "name",
  label: "code",
  code: "code",
  barcode: "code",
  category: "category",
  type: "category",
  quantity: "quantity",
  qty: "quantity",
  count: "quantity",
  unit: "unit",
  units: "unit",
  minstock: "minQuantity",
  minquantity: "minQuantity",
  min: "minQuantity",
  reorder: "minQuantity",
  location: "location",
  place: "location",
  box: "location",
  bin: "location",
  tags: "tags",
  groups: "tags",
  barcodes: "barcodes",
  ean: "barcodes",
  upc: "barcodes",
  manufacturerbarcode: "barcodes",
  partnumber: "mpn",
  mpn: "mpn",
  sku: "mpn",
  manufacturer: "manufacturer",
  brand: "manufacturer",
  supplier: "supplier",
  vendor: "supplier",
  store: "supplier",
  unitcost: "unitCost",
  cost: "unitCost",
  price: "unitCost",
  purchaseurl: "purchaseUrl",
  url: "purchaseUrl",
  link: "purchaseUrl",
  datasheeturl: "datasheetUrl",
  datasheet: "datasheetUrl",
  description: "description",
  notes: "notes",
  specs: "specs",
};

export const headerKey = (h: string): string | null => ALIASES[h.toLowerCase().replace(/[^a-z]/g, "")] ?? null;

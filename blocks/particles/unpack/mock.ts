import type { Activity, Batch, Item, Place } from "./types";

export const places: Place[] = [
  { id: "workshop", name: "Workshop", kind: "room", parent: null, code: "K7Q-M2X", description: "Electronics, repairs and fabrication.", items: 2, total: 8, color: "#66715b" },
  { id: "shelf-a", name: "Shelf A", kind: "shelf", parent: "workshop", code: "9TR-B4H", description: "Components and measurement tools.", items: 3, total: 5 },
  { id: "smd", name: "SMD box 1", kind: "organizer", parent: "shelf-a", code: "XW3-N0D", description: "Labelled resistor and capacitor reels.", items: 2, total: 2 },
  { id: "drawer", name: "Hardware drawer", kind: "drawer", parent: "workshop", code: "M5P-Z7A", description: "Fasteners and standoffs.", items: 1, total: 1 },
  { id: "office", name: "Office", kind: "room", parent: null, code: "QJ6-KT1", description: "Desk, cables and adapters.", items: 1, total: 1 },
];
export const items: Item[] = [
  { id: "resistors", name: "10 kΩ resistors", category: "electronics", description: "0603, 1% thick-film SMD resistor reel", quantity: 840, unit: "pcs", min: 1000, place: "smd", code: "2HC-Q8V", barcodes: ["5901234123457"], tags: ["smd", "resistor"], specs: { Resistance: "10 kΩ", Package: "0603", Tolerance: "±1%", Power: "0.1 W" }, manufacturer: "Yageo", mpn: "RC0603FR-0710KL", supplier: "DigiKey", cost: 0.008, purchase: "https://example.com/resistors", datasheet: "https://example.com/resistors.pdf", notes: "Use the labelled reel for controller boards.", favorite: true, updated: "12 minutes ago" },
  { id: "multimeter", name: "Digital multimeter", category: "tools", description: "Auto-ranging bench meter with leads", quantity: 1, unit: "pcs", min: null, place: "shelf-a", code: "8KQ-N2M", barcodes: [], tags: ["measurement"], specs: { Brand: "Brymen", Model: "BM235", Battery: "2 × AA", "Serial no.": "02381" }, manufacturer: "Brymen", mpn: "BM235", supplier: "Welectron", cost: 189, purchase: "https://example.com/meter", datasheet: "", notes: "Spare fuses are in the hardware drawer.", favorite: true, updated: "Yesterday" },
  { id: "usb-c", name: "USB-C cable", category: "cables", description: "USB 3.2, 100 W, 1 m", quantity: 4, unit: "pcs", min: 2, place: "office", code: "6B8-X4R", barcodes: ["0840006412345"], tags: ["usb", "charging"], specs: { Type: "USB-C to USB-C", Length: "1 m", Rating: "100 W" }, manufacturer: "Cable Matters", mpn: "201321", supplier: "Amazon", cost: 14.99, purchase: "", datasheet: "", notes: "", favorite: false, updated: "2 days ago" },
  { id: "pla", name: "PLA filament — sage", category: "printing", description: "Matte PLA, 1.75 mm", quantity: 0.35, unit: "kg", min: 0.5, place: "shelf-a", code: "4N9-P6C", barcodes: [], tags: ["pla", "green"], specs: { Material: "PLA", Diameter: "1.75 mm", Temp: "205–220 °C", Weight: "350 g remaining" }, manufacturer: "Polymaker", mpn: "PT-PLA-SG", supplier: "3DJake", cost: 22, purchase: "https://example.com/pla", datasheet: "", notes: "Dry before the next enclosure print.", favorite: false, updated: "4 days ago" },
  { id: "standoffs", name: "M3 brass standoffs", category: "hardware", description: "6 mm, female/female", quantity: 37, unit: "pcs", min: 20, place: "drawer", code: "7A2-K9D", barcodes: [], tags: ["m3", "brass"], specs: { Size: "M3", Length: "6 mm", Material: "Brass", Finish: "Natural" }, manufacturer: "", mpn: "", supplier: "AliExpress", cost: 0.04, purchase: "", datasheet: "", notes: "", favorite: false, updated: "Last week" },
  { id: "esp32", name: "ESP32 dev board", category: "computer", description: "USB-C, pre-soldered headers", quantity: 3, unit: "pcs", min: 5, place: "smd", code: null, barcodes: [], tags: ["esp32", "devboard"], specs: { Model: "DevKitC V4", Interface: "USB-C", Condition: "New" }, manufacturer: "Espressif", mpn: "ESP32-DevKitC-32E", supplier: "Mouser", cost: 10.5, purchase: "https://example.com/esp32", datasheet: "https://example.com/esp32.pdf", notes: "One reserved for the sensor gateway.", favorite: true, updated: "Last week" },
  { id: "solder", name: "Lead-free solder", category: "consumables", description: "0.5 mm, SAC305", quantity: 1, unit: "roll", min: 1, place: null, code: "3H7-R2B", barcodes: [], tags: ["soldering"], specs: { Type: "SAC305", Brand: "Multicore", Volume: "250 g" }, manufacturer: "Multicore", mpn: "291837", supplier: "Farnell", cost: 34, purchase: "", datasheet: "", notes: "", favorite: false, updated: "2 weeks ago" },
];
export const activity: Activity[] = [
  { id: "a1", action: "quantity", name: "10 kΩ resistors", detail: "Used 160 pcs · 1,000 → 840", at: "14:32", day: "Today" },
  { id: "a2", action: "moved", name: "USB-C cable", detail: "Moved to Office", at: "11:08", day: "Today" },
  { id: "a3", action: "created", name: "PLA filament — sage", detail: "Added to Shelf A", at: "16:40", day: "Yesterday" },
  { id: "a4", action: "labeled", name: "Hardware drawer", detail: "Label M5P-Z7A assigned", at: "10:14", day: "Yesterday" },
  { id: "a5", action: "updated", name: "ESP32 dev board", detail: "Manufacturer and part number added", at: "09:42", day: "Mon, 29 Dec" },
  { id: "a6", action: "quantity", name: "M3 brass standoffs", detail: "Stock count checked · 37 pcs", at: "18:21", day: "Mon, 29 Dec" },
];
export const batches: Batch[] = [
  { id: "workshop", note: "Workshop drawers", created: "Today, 09:15", count: 24, used: 8, codes: ["K7QM2X", "9TRB4H", "XW3N0D", "M5PZ7A", "2HCQ8V", "QJ6KT1", "8KQN2M", "6B8X4R"] },
  { id: "spares", note: "Spare sticker roll", created: "24 Dec, 17:42", count: 50, used: 12, codes: ["4N9P6C", "7A2K9D", "3H7R2B", "2V8C5N"] },
];
export const categories = ["electronics", "computer", "cables", "hardware", "tools", "art", "printing", "consumables", "other"];
export const categoryNames: Record<string, string> = { electronics: "Electronics", computer: "Computer", cables: "Cables", hardware: "Hardware", tools: "Tools", art: "Art & craft", printing: "3D printing", consumables: "Consumables", other: "Other" };
export const pathOf = (id: string | null): Place[] => { const out: Place[] = []; let at = id; const seen = new Set<string>(); while (at && !seen.has(at)) { seen.add(at); const p = places.find((x) => x.id === at); if (!p) break; out.unshift(p); at = p.parent; } return out; };

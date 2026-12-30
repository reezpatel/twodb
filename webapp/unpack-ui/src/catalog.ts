import { Archive, Box, Brush, Cable, CircuitBoard, Container, DoorOpen, FlaskConical, Hammer, HardDrive, Inbox, LayoutGrid, MapPin, Nut, Package, Rows3, Server, Shapes, ShoppingBag, Spool, type LucideIcon } from "lucide-react";
export interface Category { id: string; label: string; short: string; icon: LucideIcon; color: string; specs: string[]; units: string[]; tags: string[]; example: string }
export const CATEGORIES: Category[] = [
  { id: "electronics", label: "Electronic components", short: "Electronics", icon: CircuitBoard, color: "#4f63ad", specs: ["Value", "Package", "Voltage", "Current", "Tolerance", "Power"], units: ["pcs", "reel", "strip", "m"], tags: ["resistor", "capacitor", "IC", "MCU", "sensor", "module", "LED", "SMD", "THT"], example: "ESP32-C3 dev board" },
  { id: "computer", label: "Computer parts", short: "Computer", icon: HardDrive, color: "#7c5cbf", specs: ["Model", "Capacity", "Interface", "Form factor", "Serial no.", "Condition"], units: ["pcs", "set"], tags: ["SSD", "HDD", "RAM", "GPU", "CPU", "PSU", "motherboard", "spare"], example: "Samsung 970 EVO 1TB" },
  { id: "cables", label: "Cables & connectors", short: "Cables", icon: Cable, color: "#2f8f8a", specs: ["Type", "Length", "Connector A", "Connector B", "Gauge", "Rating"], units: ["pcs", "m", "spool"], tags: ["USB-C", "HDMI", "Ethernet", "power", "jumper", "JST", "XT60", "wire"], example: "USB-C to C 1m 100W" },
  { id: "hardware", label: "Hardware & fasteners", short: "Hardware", icon: Nut, color: "#b4791f", specs: ["Size", "Thread", "Length", "Material", "Head", "Finish"], units: ["pcs", "box", "bag", "kg", "m"], tags: ["screw", "bolt", "nut", "washer", "standoff", "bracket", "magnet"], example: "M3×10 socket head, stainless" },
  { id: "tools", label: "Tools", short: "Tools", icon: Hammer, color: "#c8323f", specs: ["Brand", "Model", "Power", "Battery", "Tip / bit", "Serial no."], units: ["pcs", "set"], tags: ["hand tool", "power tool", "measuring", "soldering", "cutting", "borrowed"], example: "Pinecil soldering iron" },
  { id: "art_craft", label: "Art & craft", short: "Art & craft", icon: Brush, color: "#d9608a", specs: ["Color", "Brand", "Size", "Material", "Finish", "Pack"], units: ["pcs", "pack", "sheet", "roll", "ml", "g", "m"], tags: ["paint", "brush", "paper", "yarn", "fabric", "glue", "marker"], example: "Acrylic paint — Cadmium red 75ml" },
  { id: "printing", label: "3D printing", short: "3D print", icon: Spool, color: "#3f8a5c", specs: ["Material", "Color", "Diameter", "Weight", "Brand", "Temp"], units: ["spool", "kg", "g", "pcs"], tags: ["PLA", "PETG", "TPU", "ABS", "nozzle", "spare part", "opened"], example: "PETG 1.75mm Galaxy black 1kg" },
  { id: "consumables", label: "Consumables", short: "Consumables", icon: FlaskConical, color: "#5f7f9e", specs: ["Type", "Brand", "Volume", "Expiry"], units: ["pcs", "ml", "g", "roll", "tube", "can"], tags: ["solder", "flux", "tape", "glue", "IPA", "heat shrink", "battery"], example: "Kapton tape 20mm" },
  { id: "other", label: "Other", short: "Other", icon: Shapes, color: "#6b6b6b", specs: [], units: ["pcs"], tags: [], example: "Thing" },
];
export const categoryOf = (id: string | null | undefined): Category => CATEGORIES.find((c) => c.id === id) ?? { ...CATEGORIES.at(-1)!, id: id || "other", label: id || "Other", short: id || "Other" };
export const ALL_UNITS = [...new Set(CATEGORIES.flatMap((c) => c.units))];
export const PLACE_KINDS = [
  { id: "room", label: "Room", icon: DoorOpen }, { id: "cabinet", label: "Cabinet", icon: Archive }, { id: "shelf", label: "Shelf", icon: Rows3 },
  { id: "rack", label: "Rack", icon: Server }, { id: "drawer", label: "Drawer", icon: Inbox }, { id: "organizer", label: "Organizer", icon: LayoutGrid },
  { id: "bin", label: "Bin", icon: Container }, { id: "box", label: "Box", icon: Package }, { id: "bag", label: "Bag", icon: ShoppingBag }, { id: "other", label: "Other", icon: MapPin },
];
export const kindOf = (id: string) => PLACE_KINDS.find((k) => k.id === id) ?? { id: id || "other", label: id || "Place", icon: Box };

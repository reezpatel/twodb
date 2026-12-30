import { useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { ReceiptPrinter, type ReceiptItem } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const espresso: ReceiptItem[] = [
  { name: "Espresso", quantity: 2, price: 160 },
  { name: "Biscotti", quantity: 1, price: 90 },
];
const filterCoffee: ReceiptItem[] = [
  { name: "Filter coffee", quantity: 2, price: 180 },
  { name: "Butter croissant", quantity: 1, price: 240 },
  { name: "Oat milk", quantity: 2, price: 60 },
  { name: "Banana bread", quantity: 1, price: 220 },
];
// Gallery-only presentation: wider stock makes the dot-leader rows easier to scan.
const docsPaperStyle = { "--receipt-paper-width": "256px", width: "320px" } as React.CSSProperties;

export function ReceiptPrinterExample() {
  const [event, setEvent] = useState("Waiting for the receipt to print.");
  const [changedOrder, setChangedOrder] = useState(false);
  return (
    <AtomShowcase category="elements" title="Receipt Printer" description="A thermal receipt with dot leaders, a serrated edge, line-fed printing, and pull-to-tear physics.">
      <AtomSection id="receipt-printer-automatic" title="Automatic print" description="The receipt prints when it enters the viewport. Pull the paper downward to tear it, or use the Tear off button. Print another creates a fresh sheet.">
        <div className="grid gap-6 px-4 py-5 md:grid-cols-[20rem_1fr] md:items-center">
          <ReceiptPrinter items={filterCoffee} order="#4182" style={docsPaperStyle} onPrint={() => setEvent("Printing receipt #4182…")} onTear={() => setEvent("Receipt #4182 torn off.")} />
          <Stack gap="sm">
            <p className="typ-body-muted">Thermal scan lines and deterministic barcodes add detail without images. Reduced-motion mode prints immediately and removes a torn sheet without falling.</p>
            <p className="typ-body" aria-live="polite">{event}</p>
          </Stack>
        </div>
      </AtomSection>

      <AtomSection id="receipt-printer-manual" title="Manual print and another currency" description="Turn off automatic printing for a receipt the reader explicitly requests. Item amounts and currency totals follow the locale.">
        <div className="flex flex-wrap gap-6 px-4 py-5">
          <ReceiptPrinter style={docsPaperStyle} merchant="Atelier Café" order={null} date="29 Dec 2026 · 16:20" currency="EUR" locale="de-DE" autoPrint={false} items={[{ name: "Flat white", quantity: 2, price: 4.5 }, { name: "Almond croissant", quantity: 1, price: 3.8 }]} tax={0.08} />
          <div className="max-w-sm space-y-2">
            <p className="typ-body-bold">A stable order reference</p>
            <p className="typ-body-muted">Omit <code className="typ-code">order</code> for the original demo reference, or set it to <code className="typ-code">null</code> to derive a reference and barcode from the receipt content. Use <code className="typ-code">orderPrefix</code> to match your order format, or pass your real reference explicitly.</p>
          </div>
        </div>
      </AtomSection>

      <AtomSection id="receipt-printer-paper" title="Paper, timing, and order updates" description="Configure thermal grain and tooth geometry, or set both durations to zero for immediate feedback. Editing an active receipt retracts and reprints its new content.">
        <div className="grid gap-6 px-4 py-5 lg:grid-cols-[20rem_1fr] lg:items-center">
          <ReceiptPrinter
            style={docsPaperStyle}
            merchant="TwoDB Coffee Lab"
            merchantNote="Roasted and printed locally"
            order={changedOrder ? "#4183" : "#4182"}
            orderPrefix="LAB"
            items={changedOrder ? espresso : filterCoffee}
            printMs={0}
            tearMs={250}
            toothWidth={16}
            toothDepth={6}
            grain={0.08}
            showBarcode={!changedOrder}
          />
          <Stack gap="md" align="start">
            <div>
              <p className="typ-body-bold">Try a different printed sheet</p>
              <p className="typ-body-muted">This example prints immediately, uses deeper teeth and stronger grain, and delays the fall by 250ms after a tear.</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setChangedOrder((current) => !current)}>{changedOrder ? "Restore the first order" : "Change the printed order"}</Button>
          </Stack>
        </div>
      </AtomSection>

      <AtomUsage label="ReceiptPrinter" code={`import { ReceiptPrinter } from "@twodb/blocks/elements";

<ReceiptPrinter
  merchant="TwoDB Coffee"
  order="#4182"
  merchantNote="Roasted and printed locally"
  items={[
    { name: "Filter coffee", quantity: 2, price: 180 },
    { name: "Butter croissant", quantity: 1, price: 240 },
  ]}
  tax={0.08}
  currency="INR"
  locale="en-IN"
  orderPrefix="RC" // Used when order is null.
  printMs={900}
  tearMs={0}
  toothWidth={12}
  toothDepth={4}
  grain={0.035}
  showBarcode
  onPrint={() => startReceipt()}
  onTear={() => completeReceipt()}
/>`} />
    </AtomShowcase>
  );
}

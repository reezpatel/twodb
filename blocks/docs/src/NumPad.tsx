import { useState } from "react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { NumPad } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function NumPadExample() {
 const [amount, setAmount] = useState("20");
 const [sent, setSent] = useState<number | null>(null);
 const [plain, setPlain] = useState("125.50");
 return <AtomShowcase category="elements" title="NumPad" description="A numeric keypad for touch-first amounts, with locale-aware grouping, presets, and an optional send flow.">
  <AtomSection id="num-pad-payment" title="Amount and recipient" description="Type anywhere in the pad, use the on-screen keys, or choose a preset. Backspace removes one digit. The amount shrinks to fit and reports its value to the parent.">
   <div className="grid gap-6 px-4 py-5 md:grid-cols-[minmax(0,20rem)_1fr] md:items-center">
    <NumPad recipient={{ name: "Maya Chen", handle: "@maya" }} value={amount} onValueChange={setAmount} onSubmit={setSent} />
    <Stack gap="sm"><p className="typ-body-muted">Only whole currencies are not limited to two decimal places. Japanese yen, for example, removes the decimal key.</p><p className="typ-code break-all">value: {JSON.stringify(amount)}</p><p className="typ-body">Submitted: {sent === null ? "Nothing yet" : `₹${sent.toLocaleString("en-IN")}`}</p><Stack direction="row" gap="xs" wrap><Button size="sm" variant="outline" onClick={() => { setAmount("1234567.89"); setSent(null); }}>Long amount</Button><Button size="sm" variant="ghost" onClick={() => { setAmount(""); setSent(null); }}>Clear</Button></Stack></Stack>
   </div>
  </AtomSection>
  <AtomSection id="num-pad-locale" title="Another currency and locale" description="Euro formatting in German places the sign after the number and uses a comma for decimals. Presets stay controlled by the parent.">
   <div className="px-4 py-5"><NumPad recipient={{ name: "Jonas Berg" }} currency="EUR" locale="de-DE" defaultValue="42,50" max={1000} balance={1250.75} presets={[10, 25, 50]} onSubmit={(value) => console.log("EUR submitted", value)} /></div>
  </AtomSection>
  <AtomSection id="num-pad-plain" title="Numeric keypad" description="Omit the recipient and submission callback for a reusable numeric entry surface. The controlled value remains a decimal string.">
   <div className="grid gap-6 px-4 py-5 md:grid-cols-[minmax(0,20rem)_1fr] md:items-center"><NumPad label="Invoice amount" currency="USD" balance={0} presets={[]} value={plain} onValueChange={setPlain} /><div><p className="typ-body-bold">Amount</p><p className="typ-code mt-2">{plain || "0"}</p><p className="typ-hint mt-2">No payment or transfer behavior is assumed.</p></div></div>
  </AtomSection>
  <AtomSection id="num-pad-disabled" title="Disabled"><div className="px-4 py-5"><NumPad label="Amount unavailable" defaultValue="25" disabled onSubmit={() => undefined} /></div></AtomSection>
  <AtomUsage label="NumPad" code={`import { NumPad } from "@twodb/blocks/elements";\n\nconst [amount, setAmount] = useState("20");\n\n<NumPad\n  recipient={{ name: "Maya Chen", handle: "@maya" }}\n  currency="INR"\n  locale="en-IN"\n  max={2500}\n  presets={[20, 50, 100]}\n  value={amount}\n  onValueChange={setAmount}\n  onSubmit={(value) => send(value)}\n/>`} />
 </AtomShowcase>;
}

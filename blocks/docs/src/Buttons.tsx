import { useState } from "react";
import { Button, ButtonGroup, IconButton } from "@twodb/blocks/atoms";
import { ArrowLeft, ArrowRight, Check, Plus, Settings, Trash2 } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const variants = ["primary", "secondary", "outline", "ghost", "info", "success", "warning", "danger"] as const;

export function ButtonsExample() {
 const [alignment, setAlignment] = useState("center");
 const [pressed, setPressed] = useState(false);
 return (
  <AtomShowcase title="Buttons" description="Actions, icon actions, sizes, states, and segmented groups.">
   <AtomSection id="button-variants" title="Variants" count={variants.length} description="Use the visual tone to communicate the action, not to decorate the interface.">
    <div className="grid grid-cols-2 md:grid-cols-4">{variants.map((variant) => <div key={variant} className="flex min-w-0 flex-col items-start gap-3 border-b border-outline px-4 py-4"><code className="typ-code">{variant}</code><Button variant={variant}>{variant === "danger" ? "Delete item" : variant === "primary" ? "Save changes" : `${variant[0]!.toUpperCase()}${variant.slice(1)} action`}</Button></div>)}</div>
   </AtomSection>

   <AtomSection id="button-sizes" title="Sizes" count={5} description="Every variant at a given size uses typ-body-bold: the same 13px size and normal weight.">
    <div className="flex flex-wrap items-end gap-x-6 gap-y-4 px-4 py-5">{(["xs", "compact", "sm", "md", "lg"] as const).map((size) => <div key={size} className="flex flex-col items-start gap-2"><code className="typ-code">{size}</code><Button size={size} variant={size === "md" ? "primary" : "secondary"}>Button</Button></div>)}</div>
   </AtomSection>

   <div className="grid gap-6 lg:grid-cols-2">
    <AtomSection id="button-states" title="States" count={4}>
     <div className="grid grid-cols-2">{[
      ["loading", <Button loading>Saving</Button>],
      ["disabled", <Button disabled variant="secondary">Unavailable</Button>],
      ["selected", <Button variant="selected">Selected</Button>],
      ["interactive", <Button variant={pressed ? "success" : "outline"} onClick={() => setPressed(!pressed)}>{pressed ? <Check /> : <Plus />}{pressed ? "Added" : "Add item"}</Button>],
     ].map(([label, example]) => <div key={label as string} className="flex flex-col items-start gap-3 border-b border-outline px-4 py-4"><code className="typ-code">{label}</code>{example}</div>)}</div>
    </AtomSection>

    <AtomSection id="icon-actions" title="Icon actions" count={4}>
     <div className="flex flex-wrap items-center gap-4 px-4 py-5"><IconButton label="Previous page"><ArrowLeft /></IconButton><IconButton label="Next page" variant="outline"><ArrowRight /></IconButton><IconButton label="Settings" variant="solid"><Settings /></IconButton><IconButton label="Delete item" variant="danger"><Trash2 /></IconButton></div>
     <p className="typ-hint border-t border-outline px-4 py-3">Every icon-only action has an accessible label.</p>
    </AtomSection>
   </div>

   <AtomSection id="button-group" title="Segmented group" description="Adjacent buttons share borders; the selected segment has a filled background.">
    <div className="flex flex-wrap items-center gap-5 px-4 py-5"><ButtonGroup aria-label="Text alignment">{["left", "center", "right"].map((value) => <Button key={value} variant={alignment === value ? "selected" : "secondary"} onClick={() => setAlignment(value)} aria-pressed={alignment === value}>{value}</Button>)}</ButtonGroup><p className="typ-caption">Selected alignment: {alignment}</p></div>
   </AtomSection>

   <AtomUsage label="Buttons" code={`<Button variant="primary">Save changes</Button>\n<Button variant="secondary">Cancel</Button>\n<Button loading>Saving</Button>\n<IconButton label="Settings"><Settings /></IconButton>`} />
  </AtomShowcase>
 );
}


import { useState } from "react";
import { toast, Toaster, type ToastData } from "@twodb/blocks/elements";
import { Button, Stack } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

export function ToastExample() {
 const [saved, setSaved] = useState(false);
 const [undoCount, setUndoCount] = useState(0);
 const [legacy, setLegacy] = useState<ToastData[]>([]);
 const promise = () => {
  const work = new Promise<string>((resolve, reject) => window.setTimeout(() => saved ? reject(new Error("The server declined the change")) : resolve("Workspace saved"), 900));
  void toast.promise(work, { loading: "Saving workspace…", success: (result) => ({ title: result, description: "Your changes are available to everyone." }), error: (error) => ({ title: "Could not save", description: error instanceof Error ? error.message : "Try again." }) }).catch(() => undefined);
 };
 return <AtomShowcase category="elements" title="Toast" description="Global, accessible feedback with variants, actions, undo, and promise-based progress. AppShell mounts the toast viewport automatically.">
  <AtomSection id="toast-variants" title="Variants" description="Call toast from an event, an async callback, or any module. No local React state is needed.">
   <Stack direction="row" gap="xs" wrap className="px-4 py-5">
    <Button variant="outline" onClick={() => toast("Draft saved", { description: "Only you can see this draft." })}>Default</Button>
    <Button variant="outline" onClick={() => toast.success("Changes saved", { description: "Your workspace is up to date." })}>Success</Button>
    <Button variant="outline" onClick={() => toast.info("A new version is available")}>Info</Button>
    <Button variant="outline" onClick={() => toast.warning("Storage is almost full")}>Warning</Button>
    <Button variant="outline" onClick={() => toast.error("Could not connect", { description: "Check your connection and try again." })}>Error</Button>
   </Stack>
  </AtomSection>
  <AtomSection id="toast-promise" title="Promise and undo" description="A loading toast updates in place when the promise settles. Actions close the toast after running.">
   <Stack direction="row" gap="xs" wrap className="px-4 py-5">
    <Button onClick={promise}>Save with promise</Button>
    <Button variant="outline" onClick={() => setSaved((current) => !current)}>{saved ? "Next save will fail" : "Next save will succeed"}</Button>
    <Button variant="secondary" onClick={() => toast("Item removed", { action: { label: "Undo", onClick: () => setUndoCount((count) => count + 1) }, duration: 6000 })}>Show undo</Button>
    <Button variant="ghost" onClick={() => toast.dismiss()}>Dismiss all</Button>
   </Stack>
   <p className="typ-caption px-4 pb-4">Undo clicked {undoCount} times.</p>
  </AtomSection>
  <AtomSection id="toast-controlled" title="Existing controlled Toaster" description="The previous ToastData and onDismiss API remains available for callers that own their list.">
   <Stack gap="sm" className="px-4 py-5"><Button variant="outline" onClick={() => setLegacy([{ id: Date.now(), message: "Controlled toast", tone: "info" }])}>Show controlled toast</Button><Toaster toasts={legacy} onDismiss={(id) => setLegacy((current) => current.filter((item) => item.id !== id))} position="bottom-right" /></Stack>
  </AtomSection>
  <AtomUsage label="toast" code={`// AppShell mounts ToastProvider automatically.\nimport { toast, useToast } from "@twodb/blocks";\n\ntoast.success("Changes saved");\ntoast.error("Could not save", { description: "Try again." });\ntoast("Item removed", { undo: restoreItem });\n\nawait toast.promise(saveWorkspace(), {\n  loading: "Saving…",\n  success: "Workspace saved",\n  error: (error) => ({ title: "Could not save", description: error.message }),\n});\n\n// Outside AppShell:\n<ToastProvider>{children}</ToastProvider>`} />
 </AtomShowcase>;
}


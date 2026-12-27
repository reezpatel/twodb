import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { Button } from "../src/button";
import { cn } from "../src/utils";
import { useScrollLock } from "../src/use-scroll-lock";

export function AlertDialog(props: React.ComponentProps<typeof AlertDialogPrimitive.Root>) { return <AlertDialogPrimitive.Root {...props} />; }
export function AlertDialogTrigger(props: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) { return <AlertDialogPrimitive.Trigger {...props} />; }
export function AlertDialogAction(props: React.ComponentProps<typeof AlertDialogPrimitive.Action>) { return <AlertDialogPrimitive.Action {...props} />; }
export function AlertDialogCancel(props: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) { return <AlertDialogPrimitive.Cancel {...props} />; }
export function AlertDialogTitle(props: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
 return <AlertDialogPrimitive.Title data-slot="alert-dialog-title" className={cn("typ-heading-4 -mb-2", props.className)} {...props} />;
}
export function AlertDialogDescription(props: React.ComponentProps<typeof AlertDialogPrimitive.Description>) { return <AlertDialogPrimitive.Description className={cn("typ-body-muted", props.className)} {...props} />; }

export function AlertDialogOverlay(props: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
 return <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/10 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" {...props} />;
}

/** A blocking alert that requires an explicit decision before continuing. */
export function AlertDialogContent({ className, ref, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Content>) {
 const [present, setPresent] = React.useState(false);
 useScrollLock(present);
 const setContentRef = React.useCallback((node: HTMLDivElement | null) => {
  if (typeof ref === "function") ref(node);
  else if (ref) ref.current = node;
  setPresent(node !== null);
 }, [ref]);
 return <AlertDialogPrimitive.Portal><AlertDialogOverlay /><AlertDialogPrimitive.Content ref={setContentRef} data-slot="alert-dialog-content" className={cn("fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-[10px] border border-outline bg-elevation-2 p-6 shadow-2xl", className)} {...props} /></AlertDialogPrimitive.Portal>;
}
export function AlertDialogFooter(props: React.ComponentProps<"div">) { return <div className={cn("flex justify-end gap-2", props.className)} {...props} />; }
export { Button as AlertDialogButton };


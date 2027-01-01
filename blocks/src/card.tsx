import * as React from "react";
import { cn } from "./utils";

/** The striped band at the top of a hatched card. */
function CardHatch({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      data-slot="card-hatch"
      className={cn("h-6 shrink-0 border-b border-outline", className)}
      style={{ background: "repeating-linear-gradient(135deg, var(--stone-hatch) 0 1px, transparent 1px 7px)" }}
    />
  );
}

function Card({ className, hatched = false, children, ...props }: React.ComponentProps<"div"> & { hatched?: boolean }) {
  return (
    <div data-slot="card" className={cn("overflow-hidden rounded-[10px] border border-outline", hatched ? "bg-elevation-1" : "bg-card", className)} {...props}>
      {hatched ? <CardHatch /> : null}
      {children}
    </div>
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("flex flex-col gap-1 p-4 pb-0", className)} {...props} />;
}

function CardTitle({ className, ...props }: React.ComponentProps<"h3">) {
  return <h3 data-slot="card-title" className={cn("typ-heading-4  leading-6 ", className)} {...props} />;
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="card-description" className={cn("typ-base-muted  leading-[22px] ", className)} {...props} />;
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("typ-base-muted p-4 leading-[22px] ", className)} {...props} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-footer" className={cn("flex items-center gap-2 p-4 pt-0", className)} {...props} />;
}

export { Card, CardHatch, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };

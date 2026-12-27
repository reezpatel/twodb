import * as React from "react";
import { cn } from "./utils";

/**
 * Table primitives styled with the Isometric-Lab B+W tokens. Ported from a
 * shadcn-style table component, re-themed: hairline `outline` borders, ink
 * header text, stone hover wash, no color-mix tricks.
 */

export function Table({ className, ...props }: React.ComponentProps<"table">): React.ReactElement {
  return (
    <div data-slot="table-container" tabIndex={0} className="relative w-full overflow-x-auto">
      <table data-slot="table" className={cn("typ-body w-full caption-bottom ", className)} {...props} />
    </div>
  );
}

export function TableHeader({ className, ...props }: React.ComponentProps<"thead">): React.ReactElement {
  return <thead data-slot="table-header" className={cn("[&_tr]:border-b [&_tr]:border-outline", className)} {...props} />;
}

export function TableBody({ className, ...props }: React.ComponentProps<"tbody">): React.ReactElement {
  return <tbody data-slot="table-body" className={cn("[&_tr:last-child]:border-0 [&_tr]:border-b [&_tr]:border-outline", className)} {...props} />;
}

export function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">): React.ReactElement {
  return <tfoot data-slot="table-footer" className={cn("typ-body-bold border-t border-outline bg-stone [&>tr]:last:border-b-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: React.ComponentProps<"tr">): React.ReactElement {
  return (
    <tr
      data-slot="table-row"
      className={cn("relative border-b border-outline transition-colors hover:bg-stone data-[state=selected]:bg-ink/5", className)}
      {...props}
    />
  );
}

export function TableHead({ className, align, ...props }: Omit<React.ComponentProps<"th">, "align"> & { /** `end` for numbers. */ align?: "end" }): React.ReactElement {
  return (
    <th
      data-slot="table-head"
      className={cn("typ-body-muted h-9 whitespace-nowrap px-2.5 text-left align-middle leading-none ", align && "text-right", className)}
      {...props}
    />
  );
}

export function TableCell({ className, wrap = false, align, ...props }: Omit<React.ComponentProps<"td">, "align"> & { /** `end` for numbers. */ align?: "end"; /** Long text goes on in the next line. */ wrap?: boolean }): React.ReactElement {
  return <td data-slot="table-cell" className={cn("p-2.5", wrap ? "min-w-24 align-top leading-5 [overflow-wrap:anywhere]" : "whitespace-nowrap align-middle leading-none", align && "text-right tabular-nums", className)} {...props} />;
}

export function TableCaption({ className, ...props }: React.ComponentProps<"caption">): React.ReactElement {
  return <caption data-slot="table-caption" className={cn("typ-body-muted mt-4 ", className)} {...props} />;
}

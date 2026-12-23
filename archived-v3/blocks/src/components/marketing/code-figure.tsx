import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * CodeFigure — a static code sample as a figure (not an editor).
 * Flat stone or ink surface, mono text, optional filename tab.
 */
const codeFigureVariants = cva("overflow-hidden rounded-[10px] font-mono text-[13px] leading-6", {
  variants: {
    tone: {
      stone: "bg-stone text-ink",
      ink: "bg-ink text-paper",
      paper: "bg-paper text-ink",
    },
    size: { sm: "text-[12px] leading-5", md: "text-[13px] leading-6", lg: "text-sm leading-7" },
  },
  defaultVariants: { tone: "ink", size: "md" },
});

export interface CodeFigureProps extends React.ComponentProps<"figure">, VariantProps<typeof codeFigureVariants> {
  filename?: React.ReactNode;
  code: string;
  /** Lines rendered dimmer (comments, …) — matched by prefix. */
  dimPrefix?: string;
}

function CodeFigure({ tone, size, filename, code, dimPrefix = "#", className, ...props }: CodeFigureProps) {
  const inverse = tone !== "stone" && tone !== "paper";
  return (
    <figure data-slot="code-figure" className={cn("min-w-0 max-w-full", codeFigureVariants({ tone, size }), className)} {...props}>
      {filename ? (
        <figcaption
          className={cn(
            "flex items-center gap-2 px-4 py-2 text-[11px] uppercase tracking-[0.14em]",
            inverse ? "bg-paper/10 text-paper/70" : "bg-ink/5 text-ink-muted",
          )}
        >
          <span aria-hidden className="size-1.5 rounded-full bg-pin" />
          {filename}
        </figcaption>
      ) : null}
      <pre className="max-w-full overflow-x-auto px-4 py-4">
        <code>
          {code.split("\n").map((line, i) => {
            const idx = line.indexOf(dimPrefix);
            if (idx === -1)
              return (
                <span key={i} className="block">
                  {line || " "}
                </span>
              );
            return (
              <span key={i} className="block">
                {line.slice(0, idx)}
                <span className={inverse ? "text-paper/50" : "text-ink-muted"}>{line.slice(idx)}</span>
              </span>
            );
          })}
        </code>
      </pre>
    </figure>
  );
}

export { CodeFigure, codeFigureVariants };

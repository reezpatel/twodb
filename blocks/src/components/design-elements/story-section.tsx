import * as React from "react";
import { cva } from "class-variance-authority";
import { Code2 } from "lucide-react";
import reactElementToJSXString from "react-element-to-jsx-string";
import { CodeBlock } from "./atoms/code-block/code-block";
import { Button } from "./atoms/button/button";
import { Text } from "../ui/text/text";

/** Global default for every section: set from the Storybook toolbar ("Code" switch). */
export const CodeVisibilityContext = React.createContext<boolean>(true);

const bodyVariants = cva("grid items-start gap-4", {
  variants: {
    code: {
      /** Preview left, code right from `md`; stacked (preview first) below. */
      shown: "grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]",
      hidden: "grid-cols-1",
    },
  },
  defaultVariants: { code: "shown" },
});

const previewVariants = cva("flex min-w-0 flex-wrap gap-3", {
  variants: { align: { center: "items-center", end: "items-end gap-4" } },
  defaultVariants: { align: "center" },
});

function toSource(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .map((child) =>
      React.isValidElement(child)
        ? reactElementToJSXString(child, { showFunctions: false, useBooleanShorthandSyntax: true, filterProps: ["key"], maxInlineAttributesLineLength: 100 })
        : String(child),
    )
    .join("\n");
}

/**
 * Shared layout for design-element stories: heading, optional note, the live example (left) and its
 * code (right; below on narrow screens). The snippet is generated from `children`; pass `code` to
 * override it, or `code={false}` to omit it. The "Code" button collapses one section; the toolbar
 * switch sets the default for all of them.
 */
export function StorySection({ title, note, code, align = "center", children }: { title: string; note?: string; code?: string | false; align?: "center" | "end"; children: React.ReactNode }) {
  const source = code === false ? null : (code ?? toSource(children));
  const globalShown = React.useContext(CodeVisibilityContext);
  const [override, setOverride] = React.useState<boolean | null>(null);
  // A toolbar change resets every section to follow the global setting again.
  React.useEffect(() => setOverride(null), [globalShown]);
  const shown = override ?? globalShown;

  return (
    <section className="grid gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="grid gap-1">
          <Text variant="heading">{title}</Text>
          {note ? <Text variant="muted">{note}</Text> : null}
        </div>
        {source ? (
          <Button type="button" variant={shown ? "selectedHighlight" : "quiet"} size="compact" aria-pressed={shown} onClick={() => setOverride(!shown)}>
            <Code2 /> Code
          </Button>
        ) : null}
      </div>
      <div className={bodyVariants({ code: source && shown ? "shown" : "hidden" })}>
        <div className={previewVariants({ align })}>{children}</div>
        {source && shown ? <CodeBlock code={source} lineNumbers={false} className="min-w-0" /> : null}
      </div>
    </section>
  );
}

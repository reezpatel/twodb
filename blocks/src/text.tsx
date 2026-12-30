import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

/** Semantic typography roles. Prefer `type` or the equivalent `typ-*` class. */
export const TEXT_ROLES = [
  "display", "title", "heading-1", "heading-2", "heading-2-muted", "heading-3", "heading-4", "heading-5", "heading-6",
  "base", "base-strong", "base-muted", "body", "body-bold", "body-bold-inverse", "body-muted", "hint", "hint-strong", "hint-inverse",
  "label", "caption", "caption-strong", "chip", "micro", "tag", "planner-hour", "code", "code-strong", "inverse",
  "success", "danger", "warning", "info", "success-body", "danger-body", "warning-body", "info-body",
] as const;
export type TextRole = (typeof TEXT_ROLES)[number];
const roleClass = Object.fromEntries(TEXT_ROLES.map((role) => [role, `typ-${role}`])) as Record<TextRole, string>;

const textVariants = cva("", {
  variants: {
    /** @deprecated Use `type` or the semantic typ-* class directly. */
    variant: {
      title: "typ-title",
      heading: "typ-heading-5",
      subheading: "typ-hint-strong",
      body: "typ-body",
      "body-bold": "typ-body-bold",
      "body-muted": "typ-body-muted",
      muted: "typ-base-muted",
      caption: "typ-caption",
      base: "typ-base",
      tiny: "typ-hint",
      hint: "typ-hint",
      label: "typ-label",
      mono: "typ-code",
      danger: "typ-danger",
      success: "typ-success",
    },
    truncate: { true: "truncate", false: "" },
    /** Break words that are longer than a line. */
    wrap: { anywhere: "min-w-0 [overflow-wrap:anywhere]", normal: "" },
    align: { start: "", center: "text-center" },
    grow: { true: "min-w-0 flex-1", false: "" },
  },
  defaultVariants: { variant: "body", truncate: false, wrap: "normal", align: "start", grow: false },
});

type TextTag = "p" | "span" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "code" | "small" | "strong" | "div";
type TextLayoutProps = Omit<VariantProps<typeof textVariants>, "variant"> & {
  variant?: VariantProps<typeof textVariants>["variant"] | TextRole;
};
export interface TextProps extends Omit<React.HTMLAttributes<HTMLElement>, "color">, TextLayoutProps {
  as?: TextTag;
  ref?: React.Ref<HTMLElement>;
  /** Semantic type class. The plain `className="typ-…"` is equivalent. */
  type?: TextRole;
}

/** Optional Text convenience component; the shared typ-* classes are the API. */
function Text({ as = "p", type, variant, truncate, wrap, align, grow, className, ...props }: TextProps) {
  return React.createElement(as, {
    "data-slot": "text",
    // With a `type` there is no variant, not even the usual one. Its class would win over some roles, such as the headings.
    className: cn(type && roleClass[type], textVariants({ variant: type ? null : (variant as VariantProps<typeof textVariants>["variant"]), truncate, wrap, align, grow }), className),
    ...props,
  });
}

export { Text, textVariants };

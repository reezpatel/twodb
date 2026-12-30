import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { cn } from "./utils";
import { Button } from "./button";

const alertVariants = cva("typ-body flex items-start gap-2.5 rounded-sm border border-transparent bg-elevation-2 px-3 py-2 leading-5", {
  variants: {
    tone: {
      neutral: "border-l-[3px] border-l-stone-hatch typ-body",
      info: "border-l-[3px] border-l-info typ-info",
      success: "border-l-[3px] border-l-success typ-success",
      warning: "border-l-[3px] border-l-warning typ-warning",
      danger: "border-l-[3px] border-l-destructive typ-danger",
    },
    /** Neutral hairline border around the alert (on by default; the left accent keeps the tone color). Set false to remove it. */
    bordered: { true: "", false: "" },
    iconSize: { md: "", sm: "" },
    /** `banner`: full-bleed bar (flush edges, no accent). */
    layout: { box: "", banner: "items-center rounded-none border-x-0 border-t-0 px-4" },
  },
  compoundVariants: [
    { bordered: true, tone: "neutral", className: "border-outline border-l-stone-hatch" },
    { bordered: true, tone: "info", className: "border-outline border-l-info" },
    { bordered: true, tone: "success", className: "border-outline border-l-success" },
    { bordered: true, tone: "warning", className: "border-outline border-l-warning" },
    { bordered: true, tone: "danger", className: "border-outline border-l-destructive" },
  ],
  defaultVariants: { tone: "neutral", layout: "box", bordered: true, iconSize: "md" },
});

type AlertTone = NonNullable<VariantProps<typeof alertVariants>["tone"]>;

const TONE_ICON: Record<AlertTone, React.ComponentType<{ className?: string }>> = {
  neutral: Info,
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
};

/** The action button takes the alert's color. */
const TONE_BUTTON: Record<AlertTone, "secondary" | "info" | "success" | "warning" | "danger"> = {
  neutral: "secondary",
  info: "info",
  success: "success",
  warning: "warning",
  danger: "danger",
};

export interface AlertAction {
  label: React.ReactNode;
  onClick?: () => void;
  href?: string;
}

export interface AlertProps extends Omit<React.ComponentProps<"div">, "title">, VariantProps<typeof alertVariants> {
  /** Optional strong heading above the alert content. */
  title?: React.ReactNode;
  /** Leading icon. `true` uses the tone's default icon; pass a node for a custom one. */
  icon?: React.ReactNode | boolean;
  /** A button on the right, colored to match the tone. */
  action?: AlertAction;
}

/** Inline status message. `danger` announces as an alert, others as status. */
function Alert({ className, tone, layout, bordered = true, iconSize, role, icon, action, title, children, ...props }: AlertProps) {
  const resolved: AlertTone = tone ?? "neutral";
  const Default = TONE_ICON[resolved];
  const iconNode = icon === true ? <Default /> : icon || null;
  return (
    <div
      data-slot="alert"
      role={role ?? (tone === "danger" ? "alert" : "status")}
      className={cn(alertVariants({ tone, layout, bordered }), className)}
      {...props}
    >
      {iconNode ? (
        <span aria-hidden className={cn("mt-0.5 flex shrink-0 items-center justify-center", iconSize === "sm" ? "size-3 [&_svg]:size-3" : "size-4 [&_svg]:size-4")}>
          {iconNode}
        </span>
      ) : null}
      {/* Banners without an action keep their children as direct flex items (callers lay out their own buttons). */}
      {layout === "banner" && !action ? (
        children
      ) : (
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {title ? <div className="typ-body-bold mb-0.5 ">{title}</div> : null}
          {children}
        </div>
      )}
      {action ? (
        <Button size="sm" variant={TONE_BUTTON[resolved]} className="-my-0.5 shrink-0" onClick={action.onClick} {...(action.href ? { asChild: true } : {})}>
          {action.href ? <a href={action.href}>{action.label}</a> : action.label}
        </Button>
      ) : null}
    </div>
  );
}

export { Alert, alertVariants };

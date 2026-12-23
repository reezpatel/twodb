import type { ReactNode } from "react";
import { EmptyState, type EmptyStateProps } from "../../../ui/empty-state/empty-state";
import { Text } from "../../../ui/text/text";

export interface EmptyStateBlockProps extends EmptyStateProps {
  /** Centered content width; use `full` inside an existing panel. */
  width?: "md" | "full";
  children?: ReactNode;
}

/** Centered empty-state composition for a page, panel, or dialog. */
export function EmptyStateBlock({ width = "md", children, className, title, description, ...props }: EmptyStateBlockProps) {
  return (
    <section className="flex w-full items-center justify-center bg-paper px-6 py-12 text-ink">
      <div className={width === "md" ? "w-full max-w-md" : "w-full"}>
        <EmptyState
          className={className ? `gap-4 ${className}` : "gap-4"}
          title={
            <Text as="span" variant="heading" weight="medium">
              {title}
            </Text>
          }
          description={
            description ? (
              <Text as="span" variant="body">
                {description}
              </Text>
            ) : undefined
          }
          {...props}
        />
        {children}
      </div>
    </section>
  );
}

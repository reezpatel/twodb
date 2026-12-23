import * as React from "react";
import { Text } from "./text";

export interface SectionProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Buttons at the right of the title. */
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

/** A titled part of a page. */
function Section({ title, description, actions, children }: SectionProps) {
  return (
    <section data-slot="section" className="mb-8 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Text as="h3" variant="heading">
            {title}
          </Text>
          {description ? <Text as="div" variant="hint">{description}</Text> : null}
        </div>
        {actions ? <div className="flex shrink-0 gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export { Section };

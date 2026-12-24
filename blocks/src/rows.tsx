import * as React from "react";
import { Text } from "./text";

/** Rows in one box, with lines between them. */
function Rows({ children }: { children: React.ReactNode }) {
  return (
    <ul data-slot="rows" className="divide-y divide-outline overflow-hidden rounded-[10px] border border-outline bg-card">
      {children}
    </ul>
  );
}

export interface RowProps {
  /** An icon or avatar. */
  media?: React.ReactNode;
  title: React.ReactNode;
  /** Badges after the title. */
  badges?: React.ReactNode;
  description?: React.ReactNode;
  /** Buttons at the right. */
  actions?: React.ReactNode;
}

function Row({ media, title, badges, description, actions }: RowProps) {
  return (
    <li data-slot="row" className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2.5">
      {media ? <span className="flex shrink-0 text-ink-muted [&_svg]:size-4">{media}</span> : null}
      <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-wrap items-center gap-2 [&>*]:max-w-full">
          <Text as="span" truncate>
            {title}
          </Text>
          {badges}
        </div>
        {description ? <Text as="div" variant="hint">{description}</Text> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </li>
  );
}

export { Rows, Row };

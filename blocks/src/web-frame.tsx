import * as React from "react";
import { cn } from "./utils";

export interface WebFrameProps {
  /** Read by screen readers. */
  title: string;
  /** Of another origin than this page: a page of the same one could reach everything here. */
  src: string;
}

/** Shows another program in the page, such as an editor. It fills its place, and can neither replace the page around it nor look into it. */
export function WebFrame({ title, src }: WebFrameProps) {
  const [ready, setReady] = React.useState(false);
  return (
    <div data-slot="web-frame" aria-busy={!ready} className="relative min-h-0 w-full flex-1 bg-background">
      <iframe
        title={title}
        src={src}
        onLoad={() => setReady(true)}
        sandbox="allow-same-origin allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
        allow="clipboard-read; clipboard-write; fullscreen"
        referrerPolicy="no-referrer"
        className={cn("absolute inset-0 size-full border-0 transition-opacity", !ready && "opacity-0")}
      />
    </div>
  );
}

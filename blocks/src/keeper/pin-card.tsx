import { FileText, Image as ImageIcon } from "lucide-react";import * as React from "react";
import { Card } from "../card";
import { Text } from "../text";
import { cn } from "../utils";

export interface KeeperPinCardProps {
  title: string;
  description?: string;
  addedAt: string;
  addedAtTitle?: string;
  previewUrl?: string;
  previewAlt?: string;
  faviconUrl?: string;
  note?: boolean;
  onOpen: () => void;
}

/** A pin is a visual card, not a tag list. The media surface is always 4:3. */
export function KeeperPinCard({ title, description, addedAt, addedAtTitle, previewUrl, previewAlt = "", faviconUrl, note = false, onOpen }: KeeperPinCardProps) {
  const [previewFailed, setPreviewFailed] = React.useState(false);
  const [faviconFailed, setFaviconFailed] = React.useState(false);
  React.useEffect(() => setPreviewFailed(false), [previewUrl]);
  React.useEffect(() => setFaviconFailed(false), [faviconUrl]);
  return <li data-slot="keeper-pin-card" className="min-w-0 list-none">
    <Card className="h-full transition-colors hover:border-ion-deep focus-within:border-ion-deep">      <button type="button" onClick={onOpen} className="flex h-full w-full min-w-0 flex-col rounded-[10px] text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ion-deep" aria-label={`Open pin: ${title}`}>
        <span data-slot="keeper-pin-preview" className="typ-body relative flex aspect-[4/3] w-full shrink-0 items-center justify-center overflow-hidden rounded-t-[9px] border-b border-outline bg-elevation-2">
          {previewUrl && !previewFailed ? <img src={previewUrl} alt={previewAlt} className="size-full object-cover" onError={() => setPreviewFailed(true)} /> : <Text as="span" type="caption" className="flex flex-col items-center gap-2 [&_svg]:size-8"><span aria-hidden className="contents">{note ? <FileText /> : <ImageIcon />}</span>{note ? "Note" : "Pin preview"}</Text>}
        </span>
        <span className="typ-body flex min-w-0 flex-1 flex-col gap-2 p-4">
          <Text as="span" data-slot="keeper-pin-title" type="heading-4" className="line-clamp-2 [overflow-wrap:anywhere]">{title}</Text>
          <Text as="span" data-slot="keeper-pin-description" type="body-muted" className={cn("line-clamp-2 min-h-10 leading-5 [overflow-wrap:anywhere]", !description && "typ-hint")}>{description || "No description"}</Text>
          <Text as="span" type="caption" className="mt-auto flex min-w-0 items-center justify-between gap-3 border-t border-outline pt-3">
            <Text as="span" type="caption" className="truncate" title={addedAtTitle}>{addedAt}</Text>
            {faviconUrl && !faviconFailed ? <img data-slot="keeper-pin-favicon" src={faviconUrl} alt="" width={20} height={20} className="size-5 shrink-0 rounded-sm object-contain" onError={() => setFaviconFailed(true)} /> : null}
          </Text>
        </span>
      </button>
    </Card>
  </li>;
}

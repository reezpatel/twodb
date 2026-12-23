import { Download } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { formatFileSize } from "../../../lib/format";
import { fileExt, fileIcon } from "../../ui/file-tile/file-tile";
import { Text } from "../../ui/text/text";
import type { MailAttachment } from "../engage-types";

const chipVariants = cva("flex items-center gap-2.5 rounded-[8px] border border-outline bg-paper text-left outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { size: { sm: "px-2 py-1.5", md: "px-3 py-2" }, width: { auto: "", full: "w-full" } },
  defaultVariants: { size: "md", width: "auto" },
});

export interface AttachmentChipProps extends VariantProps<typeof chipVariants> {
  attachment: MailAttachment;
  onOpen?: (id: string) => void;
  className?: string;
}

/** One attachment: type icon, name, size. */
export function AttachmentChip({ attachment, onOpen, size, width, className }: AttachmentChipProps) {
  const Icon = fileIcon(fileExt(attachment.name, attachment.mime), attachment.mime);
  return (
    <button type="button" data-slot="attachment-chip" onClick={() => onOpen?.(attachment.id)} className={cn(chipVariants({ size, width }), className)}>
      <Icon aria-hidden className="size-5 shrink-0 text-ink-muted" strokeWidth={1.5} />
      <span className="min-w-0 flex-1">
        <Text variant="body" truncate>{attachment.name}</Text>
        <Text variant="tiny">{formatFileSize(attachment.size)}</Text>
      </span>
      <Download aria-hidden className="size-4 shrink-0 text-ink-muted" />
    </button>
  );
}

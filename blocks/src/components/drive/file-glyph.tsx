import { File as FileIcon, FileImage, FileSpreadsheet, FileText, FolderOpen } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { driveFileKind, type DriveEntry, type DriveFileKind } from "./drive-types";

const glyphVariants = cva("shrink-0", {
  variants: {
    size: { sm: "size-3.5", md: "size-[15px]", lg: "size-8" },
    kind: {
      folder: "text-ion",
      pdf: "text-destructive",
      doc: "text-info",
      sheet: "text-success",
      image: "text-warning",
    },
  },
  defaultVariants: { size: "md" },
});

const ICONS: Record<DriveFileKind, typeof FileIcon> = { folder: FolderOpen, pdf: FileIcon, doc: FileText, sheet: FileSpreadsheet, image: FileImage };

export interface FileGlyphProps extends Pick<VariantProps<typeof glyphVariants>, "size"> {
  entry: Pick<DriveEntry, "type" | "name" | "previewType">;
  className?: string;
}

/** Icon for a file/folder entry, coloured by kind. */
function FileGlyph({ entry, size, className }: FileGlyphProps) {
  const kind = driveFileKind(entry);
  const Icon = ICONS[kind];
  return <Icon aria-hidden className={cn(glyphVariants({ size, kind }), className)} />;
}

export { FileGlyph };

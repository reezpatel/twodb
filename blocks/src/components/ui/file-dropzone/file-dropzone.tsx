import { Image as ImageIcon, Upload } from "lucide-react";
import * as React from "react";

export interface FileDropzoneProps {
  /** Selected file (single mode) or files (multiple mode). Pass the matching one for the mode you use. */
  file?: File | null;
  files?: File[];
  /** Single mode: the chosen file (or null when cleared). */
  onFile?: (file: File | null) => void;
  /** Multiple mode: the chosen files in pick order. Enables multi-select. */
  onFiles?: (files: File[]) => void;
  accept?: string;
  prompt?: string;
}

/** Click-to-choose file well. Single file by default; pass `onFiles` to allow several at once. */
function FileDropzone({ file, files, onFile, onFiles, accept, prompt = "Click to choose a file" }: FileDropzoneProps) {
  const ref = React.useRef<HTMLInputElement>(null);
  const multiple = onFiles !== undefined;
  const chosen = multiple ? (files ?? []) : file ? [file] : [];
  const summary = chosen.length <= 1 ? (chosen[0]?.name ?? "") : `${chosen.length} files`;
  return (
    <>
      <button
        type="button"
        data-slot="file-dropzone"
        onClick={() => ref.current?.click()}
        className="flex h-28 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-outline text-ink-muted transition-colors outline-none hover:border-ion-deep hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"
      >
        {chosen.length > 0 ? (
          <>
            <ImageIcon className="size-6" />
            <span className="max-w-full truncate px-2 text-xs" title={chosen.map((f) => f.name).join(", ")}>
              {summary}
            </span>
          </>
        ) : (
          <>
            <Upload className="size-6" />
            <span className="text-xs">{multiple ? `${prompt} (you can pick several)` : prompt}</span>
          </>
        )}
      </button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (multiple) onFiles?.(list);
          else onFile?.(list[0] ?? null);
          e.target.value = "";
        }}
      />
    </>
  );
}

export { FileDropzone };


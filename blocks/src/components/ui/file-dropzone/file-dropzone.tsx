import { Image as ImageIcon, Upload } from "lucide-react";
import * as React from "react";

export interface FileDropzoneProps {
  file: File | null;
  onFile: (file: File | null) => void;
  accept?: string;
  prompt?: string;
}

/** Click-to-choose file well. */
function FileDropzone({ file, onFile, accept, prompt = "Click to choose a file" }: FileDropzoneProps) {
  const ref = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        data-slot="file-dropzone"
        onClick={() => ref.current?.click()}
        className="flex h-28 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-outline text-ink-muted transition-colors outline-none hover:border-ion-deep hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"
      >
        {file ? (
          <>
            <ImageIcon className="size-6" />
            <span className="max-w-full truncate px-2 text-xs">{file.name}</span>
          </>
        ) : (
          <>
            <Upload className="size-6" />
            <span className="text-xs">{prompt}</span>
          </>
        )}
      </button>
      <input ref={ref} type="file" accept={accept} hidden onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </>
  );
}

export { FileDropzone };

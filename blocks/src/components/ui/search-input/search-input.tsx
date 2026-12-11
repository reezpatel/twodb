import * as React from "react";
import { Search } from "lucide-react";
import { cn } from "../../../lib/utils";

export interface SearchInputProps extends Omit<React.ComponentProps<"input">, "size" | "type"> {}

/** Compact rounded search field with a leading magnifier. */
function SearchInput({ className, ...props }: SearchInputProps) {
  return (
    <span data-slot="search-input" className="relative block w-full">
      <Search aria-hidden className="pointer-events-none absolute left-2 top-2 size-3.5 text-ink-muted" />
      <input
        type="search"
        className={cn(
          "h-7 w-full rounded-full border border-outline bg-paper pr-2 pl-7 font-sans text-xs text-ink outline-none transition-colors placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-ion-deep",
          className,
        )}
        {...props}
      />
    </span>
  );
}

export { SearchInput };

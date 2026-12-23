import { Search } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Input, type InputProps } from "../../design-elements/atoms/input/input";

export interface SearchInputProps extends Omit<InputProps, "type"> {}

/** Compact rounded search field with a leading magnifier, built on the shared Input. */
function SearchInput({ className, size = "sm", ...props }: SearchInputProps) {
  return (
    <span data-slot="search-input" className="relative block w-full">
      <Search aria-hidden className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
      <Input
        type="search"
        size={size}
        {...props}
        className={cn("rounded-full pr-2 pl-7 text-xs", className)}
      />
    </span>
  );
}

export { SearchInput };

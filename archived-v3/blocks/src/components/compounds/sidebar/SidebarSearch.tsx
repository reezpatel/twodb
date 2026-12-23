import { Search } from "lucide-react";
import { Input } from "../../design-elements/atoms/input/input";
import type { SidebarSearchConfig } from "./types";

/** Controlled search field shared by chat, resource, and session sidebars. */
function SidebarSearch({ value, onChange, placeholder = "Search…", label = "Search sidebar", disabled }: SidebarSearchConfig) {
  return (
    <div data-slot="business-sidebar-search" className="shrink-0 pb-2">
      <Input
        type="search"
        size="md"
        appearance="filled"
        startIcon={<Search aria-hidden />}
        aria-label={label}
        inputMode="search"
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export { SidebarSearch };

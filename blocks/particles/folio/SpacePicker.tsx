import { Boxes, ChevronDown, Plus } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, Text } from "../../src";
import type { ScreenProps } from "./types";

/** One space at a time. In production this is supplied by app-kit's OneSpace, above Folio. */
export function SpacePicker({ query, setQuery, toast }: Pick<ScreenProps, "query" | "setQuery" | "toast">) {
  const space = query.get("space") === "personal" ? "personal" : "atlas";
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button variant="control" size="compact" width="full" align="start" aria-label={`Space: ${space === "atlas" ? "Atlas team" : "Personal"}`}><Boxes /><Text as="span" truncate grow>{space === "atlas" ? "Atlas team" : "Personal"}</Text><ChevronDown /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      <DropdownMenuLabel>One space at a time</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={space} onValueChange={(next) => { if (next !== space) { setQuery({ space: next === "atlas" ? null : next }); toast(`Opened the ${next === "atlas" ? "Atlas team" : "Personal"} space.`); } }}>
        <DropdownMenuRadioItem value="atlas">Atlas team</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="personal">Personal</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => toast("Spaces are created by the workspace owner in the hub.", "info")}><Plus /> New space in the hub</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}


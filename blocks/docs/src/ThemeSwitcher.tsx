import { Check, ChevronDown, Moon, Palette, Sun } from "lucide-react";
import { Button, Stack } from "@twodb/blocks/atoms";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@twodb/blocks/compound";
import { Text } from "@twodb/blocks/photons";
import { themes, themeDefinition, type ThemeId } from "./themes";

export function ThemeSwitcher({ value, onChange }: { value: ThemeId; onChange: (id: ThemeId) => void }) {
 const selected = themeDefinition(value);
 return (
  <DropdownMenu>
   <DropdownMenuTrigger asChild>
    <Button variant="outline" size="sm" className="max-w-48 sm:max-w-64" aria-label="Choose theme" title={`Theme: ${selected.name}`}>
     <Palette /><span className="typ-body-bold hidden min-w-0 truncate sm:inline">{selected.name}</span><ChevronDown className="hidden sm:block" />
    </Button>
   </DropdownMenuTrigger>
   <DropdownMenuContent align="end" className="w-80">
    <DropdownMenuLabel><Stack gap="xs"><Text variant="heading">Theme</Text><Text variant="tiny">Applies to every live example</Text></Stack></DropdownMenuLabel>
    {(["Blocks", "Layers"] as const).map((family, index) => <div key={family}>
     {index ? <DropdownMenuSeparator /> : null}
     <DropdownMenuLabel className="typ-label pt-2">{family}{family === "Layers" ? " · diagram palette previews" : ""}</DropdownMenuLabel>
     {themes.filter((theme) => theme.family === family).map((theme) => <DropdownMenuItem key={theme.id} onSelect={() => onChange(theme.id)} className="py-2">
      <span aria-hidden="true" className="flex size-7 shrink-0 overflow-hidden rounded-md border border-outline">
       <span aria-hidden="true" className="w-1/2" style={{ background: theme.colors.paper }} />
       <span aria-hidden="true" className="w-1/2" style={{ background: theme.colors.accent }} />
      </span>
      <span role="presentation" className="grid min-w-0 flex-1 gap-0.5"><span className="typ-body-bold truncate">{theme.name}</span><span className="typ-hint flex items-center gap-1">{theme.mode === "dark" ? <Moon className="size-3" /> : <Sun className="size-3" />}{theme.description}</span></span>
      {theme.id === value ? <Check className="typ-success ml-auto" /> : null}
     </DropdownMenuItem>)}
    </div>)}
   </DropdownMenuContent>
  </DropdownMenu>
 );
}


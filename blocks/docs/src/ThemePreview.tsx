import { Badge } from "@twodb/blocks/atoms";
import { ShellPreview } from "./ShellPreview";
import { themeDefinition, themes, type ThemeId } from "./themes";

export function ThemePreviewExample({ themeId, onThemeChange }: { themeId: ThemeId; onThemeChange: (id: ThemeId) => void }) {
 const theme = themeDefinition(themeId);
 return (
  <div data-slot="theme-preview-page" className="w-full">
   <header className="border-b border-outline bg-paper px-4 py-5 sm:px-6">
    <div className="mx-auto max-w-7xl">
     <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
       <h4>Theme preview</h4>
       <p className="typ-body-muted mt-1">A shared palette across every component and surface.</p>
      </div>
      <code className="typ-code">@twodb/blocks/photons</code>
     </div>
    </div>
   </header>

   <main className="mx-auto max-w-7xl space-y-6 px-4 py-5 sm:px-6 sm:py-6">
    <ShellPreview />

    <section aria-labelledby="layers-roles" className="overflow-hidden rounded-lg border border-outline bg-card">
     <header className="flex min-h-10 items-center justify-between gap-3 border-b border-outline px-3 py-2"><p id="layers-roles" className="typ-caption-strong uppercase tracking-wider">Layers color roles</p><Badge size="sm">{Object.keys(theme.colors).length}</Badge></header>
     <p className="typ-hint border-b border-outline px-3 py-2">Layers drawings use roles, never hardcoded component colors. These values become <code>--layers-*</code> variables on a board.</p>
     <div className="grid grid-cols-2 lg:grid-cols-4">{Object.entries(theme.colors).map(([name, value]) => <div key={name} className="min-w-0 border-b border-outline p-3"><div className="h-16 rounded-md border border-outline" style={{ background: value }} /><p className="typ-body-bold mt-3 capitalize">{name}</p><p className="typ-code mt-1">{value}</p><p className="typ-code mt-1 break-all">--layers-{name}</p></div>)}</div>
    </section>

    <section aria-labelledby="available-themes" className="overflow-hidden rounded-lg border border-outline bg-card">
     <SectionTitle id="available-themes" title="Available themes" count={themes.length} />
     <p className="typ-hint border-b border-outline px-3 py-2">Select any theme to apply it to every live example.</p>
     <div className="grid md:grid-cols-2 xl:grid-cols-3">{themes.map((option) => <button key={option.id} type="button" aria-pressed={option.id === themeId} aria-label={`Use ${option.name} theme`} onClick={() => onThemeChange(option.id)} className="min-w-0 border-b border-outline bg-card p-4 text-left outline-none transition-colors hover:bg-paper-grid focus-visible:bg-paper-grid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep aria-pressed:bg-paper"><div className="flex h-12 overflow-hidden rounded-md border border-outline">{Object.values(option.colors).slice(0, 6).map((value, index) => <div key={index} className="flex-1" style={{ background: value }} />)}</div><div className="mt-3 flex items-center gap-2"><h3 className="typ-caption-strong uppercase tracking-wider">{option.name}</h3>{option.id === themeId ? <Badge size="sm" tone="success">Active</Badge> : null}</div><p className="typ-hint mt-2">{option.description}</p></button>)}</div>
    </section>
   </main>
  </div>
 );
}

function SectionTitle({ id, title, count }: { id: string; title: string; count?: number }) {
 return <header className="flex min-h-10 items-center justify-between gap-3 border-b border-outline px-3 py-2"><p id={id} className="typ-caption-strong uppercase tracking-wider">{title}</p>{count !== undefined ? <Badge size="sm">{count}</Badge> : null}</header>;
}


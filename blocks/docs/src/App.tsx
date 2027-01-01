import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
 Breadcrumb, Card, CardContent, CardDescription, CardFooter,
 CardHeader, CardTitle, Sidebar,
} from "@twodb/blocks/elements";
import { Badge, Button, IconButton, Stack } from "@twodb/blocks/atoms";
import { Text } from "@twodb/blocks/photons";
import {
 AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain,
} from "@twodb/blocks/elements";
import { Figure, Figures } from "@twodb/blocks/compound";
import {
 ArrowRight, ArrowUpRight, Atom, Blocks, Box, Check, ChevronRight,
 Code2, Component, Copy, Layers3, LayoutGrid, Menu, Orbit, Search, Sparkles,
} from "lucide-react";
import { catalog, type CatalogCategory, type CatalogItem, type CategoryId, type ExampleId } from "./catalog";
import { examples } from "./examples";
import { particles } from "@twodb/blocks/particles";
import { ParticleViewer } from "./ParticleViewer";
import { ThemePreviewExample } from "./ThemePreview";
import { ColorsExample } from "./Colors";
import { TypographyExample } from "./Typography";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { applyTheme, saveTheme, storedTheme, themeDefinition, themes, type ThemeId } from "./themes";

function exampleFromHash(): ExampleId | null {
 // What follows is the screen of a particle.
 const id = window.location.hash.slice(1).split(/[/?]/)[0] as ExampleId;
 return catalog.some((category) => category.items.some((item) => item.id === id)) ? id : null;
}

function categoryOf(id: ExampleId): CategoryId {
 return catalog.find((category) => category.items.some((item) => item.id === id))?.id ?? "photons";
}

const fullWidthExamples = new Set<ExampleId>(["typography", "colors", "theme-preview", "accordion", "avatars", "badges", "breadcrumb", "buttons", "fab", "floating-toolbar", "mobile-bottom-nav", "rack-builder", "attachments", "cell-column-trend", "card", "checkbox", "chips", "dialog", "input", "popover", "menu", "select", "switch", "textarea", "alert-dialog", "multi-select", "calendar", "confirm-dialog", "date-picker", "date-range-picker", "date-time-picker", "time-picker", "collapsible", "drawer", "kbd", "progress", "radio-group", "tabs", "separator", "skeleton", "slider", "scrubber", "spinner", "toggle-group", "fab", "floating-toolbar", "attachments", "cell-column-trend", "pagination", "comment-thread", "activity-list", "num-pad", "receipt-printer", "time-zone-planner", "build-pipeline", "storage-overview", "allocation-slider", "markdown-editor", "interactions", "command-palette", "ai-composer", "plan", "context-meter", "drag-number", "slosh-gauge", "activity-heatmap", "daily-agenda", "calendar-agenda", "pr-list", "task-board", "toast", "empty-state", "feedback", "file-tree", "chat-thread", "chat-surface", "gauge", "tile", "sidebar-shell", "ribbon-shell", "brand-icon", "model-picker", "pagination", "comment-thread", "activity-list"]);

const categoryIcons = { photons: Sparkles, atoms: Atom, elements: Component, compound: Layers3, particles: Orbit };

export function App() {
 const [selectedId, setSelectedId] = useState<ExampleId | null>(exampleFromHash);
 const [category, setCategory] = useState<CategoryId | "all">(() => { const id = exampleFromHash(); return id ? categoryOf(id) : "all"; });
 const [query, setQuery] = useState("");
 const [navigationOpen, setNavigationOpen] = useState(false);
 const [themeId, setThemeId] = useState<ThemeId>(() => window.location.hash === "#colors" ? "dark" : storedTheme());
 const theme = themeDefinition(themeId);

 useEffect(() => {
  const onHash = () => {
   const id = exampleFromHash();
   setSelectedId(id);
   if (id) setCategory(categoryOf(id));
  };
  window.addEventListener("hashchange", onHash);
  window.addEventListener("popstate", onHash);
  return () => {
   window.removeEventListener("hashchange", onHash);
   window.removeEventListener("popstate", onHash);
  };
 }, []);

 useEffect(() => { applyTheme(themeId); saveTheme(themeId); }, [themeId]);

 const currentCategory = catalog.find((item) => item.id === category);
 const currentItem = catalog.flatMap((item) => item.items).find((item) => item.id === selectedId);
 const particle = particles.find((item) => item.id === selectedId);
 const visible = useMemo(() => {
  const needle = query.trim().toLowerCase();
  return catalog
   .filter((item) => category === "all" || item.id === category)
   .map((item) => ({ ...item, items: item.items.filter((example) => !needle || `${example.name} ${example.description} ${example.keywords} ${example.imports}`.toLowerCase().includes(needle)) }))
   .filter((item) => item.items.length);
 }, [category, query]);
 const visibleCount = visible.reduce((count, item) => count + item.items.length, 0);

 function selectCategory(id: CategoryId | "all") {
  setCategory(id);
  setSelectedId(null);
  setQuery("");
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  setNavigationOpen(false);
 }

 function selectExample(id: ExampleId) {
  setSelectedId(id);
  setCategory(categoryOf(id));
  window.history.pushState(null, "", `#${id}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  setNavigationOpen(false);
 }

 return (
  <AppShell>
   <AppShellBody>
    <Sidebar
     title="Blocks"
     logo={<span aria-hidden="true" className="typ-inverse grid size-7 place-items-center rounded-lg bg-ink"><Blocks className="size-4" /></span>}
     variant="responsive"
     open={navigationOpen}
     onOpenChange={setNavigationOpen}
     defaultWidth={264}
     minWidth={232}
     maxWidth={320}
     search={{ value: query, onChange: setQuery, placeholder: "Find a component…", label: "Search components" }}
     items={[{ id: "overview", label: "Overview", icon: <LayoutGrid /> }]}
     activeId={selectedId ?? (category === "all" ? "overview" : category)}
     onSelect={(item) => {
      if (item.id === "overview") selectCategory("all");
      else if (catalog.some((entry) => entry.id === item.id)) selectCategory(item.id as CategoryId);
      else selectExample(item.id as ExampleId);
     }}
     sections={catalog.map((entry) => {
      return { id: entry.id, label: entry.title, onSelect: () => selectCategory(entry.id), items: [...entry.items].sort((a, b) => a.name.localeCompare(b.name)).filter((item) => !query || visible.some((group) => group.items.some((example) => example.id === item.id))).map((item) => ({ id: item.id, label: item.name })) };
     })}
     footer={<Stack gap="xs"><Text variant="tiny">TwoDB design library</Text><Text as="div" variant="caption">@twodb/blocks · v0.1.0</Text></Stack>}
    />
    <AppShellMain>
     <AppShellHeader bordered size="lg" inset="wide" weight="normal">
      <IconButton label="Open component navigation" className="lg:hidden" onClick={() => setNavigationOpen(true)}><Menu /></IconButton>
      <div className="min-w-0 flex-1"><Breadcrumb items={[{ label: "Blocks", onOpen: () => selectCategory("all"), href: "#" }, ...(currentItem ? [{ label: currentCategory?.title ?? "Components", onOpen: () => selectCategory(currentItem ? categoryOf(currentItem.id) : "all"), href: "#" }, { label: currentItem.name }] : [{ label: currentCategory?.title ?? "Overview" }])]} /></div>
      <ThemeSwitcher value={themeId} onChange={setThemeId} />
     </AppShellHeader>
     <AppShellContent className={particle ? "p-0" : fullWidthExamples.has(currentItem?.id as ExampleId) ? "p-0" : "px-5 py-8 sm:px-8 sm:py-10 lg:px-12"}>
      <div className={particle ? "flex min-h-0 flex-1 flex-col" : fullWidthExamples.has(currentItem?.id as ExampleId) ? "w-full" : "mx-auto w-full max-w-6xl"}>
       {particle ? <ParticleViewer key={particle.id} particle={particle} /> : currentItem ? <ExampleView item={currentItem} category={categoryOf(currentItem.id)} themeId={themeId} themeName={theme.name} onThemeChange={setThemeId} /> : query ? <SearchResults groups={visible} count={visibleCount} query={query} onSelect={selectExample} /> : category !== "all" ? <CategoryView category={catalog.find((entry) => entry.id === category)!} onSelect={selectExample} /> : <Overview onCategory={selectCategory} onSelect={selectExample} />}
      </div>
     </AppShellContent>
    </AppShellMain>
   </AppShellBody>
  </AppShell>
 );
}

function Overview({ onCategory, onSelect }: { onCategory: (id: CategoryId) => void; onSelect: (id: ExampleId) => void }) {
 return (
  <Stack gap="xl">
   <Stack gap="lg" className="max-w-3xl py-4 sm:py-8">
    <Badge tone="info" shape="pill" icon={<Box />}>TwoDB design system</Badge>
    <Stack gap="md">
     <h1 className="typ-display">Build once.<br /><span className="typ-base-muted">Use it everywhere.</span></h1>
     <Text variant="base-muted" className="max-w-2xl">Blocks is the shared React component library for TwoDB. Explore foundational colors, themes, and typography in photons, basic atoms, composite elements, feature-level compound components, and particles: whole plugins to review.</Text>
    </Stack>
    <Stack direction="row" gap="sm" wrap>
     <Button size="lg" onClick={() => onCategory("atoms")}>Explore components <ArrowRight /></Button>
     <Button size="lg" variant="outline" onClick={() => onSelect("dashboard")}><LayoutGrid /> View a compound</Button>
    </Stack>
   </Stack>
   <Figures><Figure label="Categories" value={String(catalog.length)} hint="One shared vocabulary" /><Figure label="Live examples" value={String(catalog.flatMap((category) => category.items).length)} hint="Interactive documentation" /><Figure label="Themes" value={String(themes.length)} hint="Blocks and Layers" /><Figure label="Import paths" value={String(catalog.length + 1)} hint="Root + each category" /></Figures>
   <section aria-labelledby="categories-heading">
    <Stack gap="md">
     <Stack gap="xs"><Text as="h2" variant="title">A place for every piece</Text><Text variant="caption">The categories describe complexity, not importance. Each one is reusable and product-agnostic.</Text></Stack>
     <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {catalog.map((entry) => {
       const Icon = categoryIcons[entry.id];
       return <Card key={entry.id}><CardHeader><span aria-hidden="true" className="mb-2 grid size-9 place-items-center rounded-lg border border-outline bg-paper"><Icon className="size-4" /></span><CardTitle>{entry.title}</CardTitle><CardDescription>{entry.items.length} examples in this gallery</CardDescription></CardHeader><CardContent><Text variant="caption" className="leading-5">{entry.description}</Text></CardContent><CardFooter><Button variant="ghost" size="sm" onClick={() => onCategory(entry.id)}>Explore {entry.title.toLowerCase()} <ArrowUpRight /></Button></CardFooter></Card>;
      })}
     </div>
    </Stack>
   </section>
   <Card hatched>
    <CardHeader><CardTitle>One import, the same component</CardTitle><CardDescription>Use the original root entrypoint or make the component’s role explicit.</CardDescription></CardHeader>
    <CardContent><pre className="overflow-x-auto rounded-lg border border-outline bg-paper p-4 typ-code"><code>{`import { Button } from "@twodb/blocks";\nimport { Text } from "@twodb/blocks/photons";\nimport { Button } from "@twodb/blocks/atoms";\nimport { ConfirmDialog } from "@twodb/blocks/elements";\nimport { PinsList } from "@twodb/blocks/compound";`}</code></pre></CardContent>
   </Card>
  </Stack>
 );
}

function CategoryView({ category, onSelect }: { category: CatalogCategory; onSelect: (id: ExampleId) => void }) {
 const Icon = categoryIcons[category.id];
 return (
  <Stack gap="xl">
   <Stack gap="md" className="max-w-3xl">
    <Badge shape="pill" icon={<Icon />}>{category.items.length} examples</Badge>
    <Text as="h1" variant="title" >{category.title}</Text>
    <Text variant="base-muted">{category.description}</Text>
   </Stack>
   <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
    {category.items.map((item) => <ComponentCard key={item.id} item={item} onSelect={onSelect} />)}
   </div>
  </Stack>
 );
}

function ComponentCard({ item, onSelect }: { item: CatalogItem; onSelect: (id: ExampleId) => void }) {
 return <Card><CardHeader><CardTitle >{item.name}</CardTitle><CardDescription >{item.description}</CardDescription></CardHeader><CardFooter><Button variant="ghost" size="sm" onClick={() => onSelect(item.id)}>View live example <ArrowRight /></Button></CardFooter></Card>;
}

function SearchResults({ groups, count, query, onSelect }: { groups: typeof catalog; count: number; query: string; onSelect: (id: ExampleId) => void }) {
 return (
  <Stack gap="xl">
   <Stack gap="sm"><Text as="h1" variant="title" >Search components</Text><Text variant="muted">{count} {count === 1 ? "result" : "results"} for “{query}”</Text></Stack>
   {groups.length ? groups.map((group) => <section key={group.id}><Stack gap="md"><Text as="h2" variant="heading">{group.title}</Text><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{group.items.map((item) => <ComponentCard key={item.id} item={item} onSelect={onSelect} />)}</div></Stack></section>) : <Card><CardContent className="py-10 text-center"><Search className="mx-auto mb-3 size-8 " /><Text variant="heading">No matching components</Text><Text variant="caption" className="mt-2">Try a component name, category, or a term like “form” or “navigation”.</Text></CardContent></Card>}
  </Stack>
 );
}

function ExampleView({ item, category, themeId, themeName, onThemeChange }: { item: CatalogItem; category: CategoryId; themeId: ThemeId; themeName: string; onThemeChange: (id: ThemeId) => void }) {
 if (item.id === "colors") return <ColorsExample themeId={themeId} />;
 if (item.id === "typography") return <TypographyExample />;
 if (item.id === "theme-preview") return <ThemePreviewExample themeId={themeId} onThemeChange={onThemeChange} />;
 if (category === "particles") return null;
 const Example: ComponentType = examples[item.id as keyof typeof examples];
 if (fullWidthExamples.has(item.id)) return <Example />;
 const [copied, setCopied] = useState(false);
 async function copyCode() {
  try {
   await navigator.clipboard.writeText(item.code);
   setCopied(true);
   window.setTimeout(() => setCopied(false), 1800);
  } catch {
   setCopied(false);
  }
 }
 return (
  <Stack gap="xl">
   <Stack gap="md" className="max-w-3xl">
    <Badge shape="pill">{catalog.find((entry) => entry.id === category)?.title}</Badge>
    <Text as="h1" variant="title" >{item.name}</Text>
    <Text variant="base-muted">{item.description}</Text>
    <Text as="code" variant="mono" wrap="anywhere">@twodb/blocks/{category}</Text>
   </Stack>
   <section aria-labelledby="live-example">
    <Card>
     <CardHeader className="border-b border-outline pb-4"><Stack direction="row" align="center" justify="between" gap="md"><Stack gap="xs"><CardTitle id="live-example" >Live example</CardTitle><CardDescription >Interactive · {themeName}</CardDescription></Stack><Badge size="sm" tone="success" icon={<Check />}>Ready</Badge></Stack></CardHeader>
     <CardContent className="overflow-x-auto p-4 sm:p-6"><Example /></CardContent>
    </Card>
   </section>
   <section aria-labelledby="usage-example">
    <Card>
     <CardHeader className="border-b border-outline pb-4"><Stack direction="row" align="center" justify="between" gap="md"><Stack gap="xs"><CardTitle id="usage-example" >Usage</CardTitle><CardDescription >Import from the {category} entrypoint.</CardDescription></Stack><Button variant="ghost" size="sm" onClick={() => void copyCode()}>{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}</Button></Stack></CardHeader>
     <CardContent className="p-0"><div className="border-b border-outline px-4 py-3"><Stack direction="row" align="center" gap="sm"><Code2 className="size-4 " /><Text variant="mono" wrap="anywhere">import {"{ "}{item.imports}{" }"} from "@twodb/blocks/{category}";</Text></Stack></div><pre className="overflow-x-auto p-4 typ-code sm:p-5"><code>{item.code}</code></pre></CardContent>
    </Card>
   </section>
   <Stack direction="row" align="center" gap="sm" ><ChevronRight className="size-3.5" /><Text variant="caption">Keep product data and callbacks in your app. Add shared visual treatments as Blocks variants.</Text></Stack>
  </Stack>
 );
}

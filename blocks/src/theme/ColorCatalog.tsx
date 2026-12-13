import { Stack, Text } from "../index";
const NEUTRALS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
const SEMANTIC = [
  ["paper", "Page / canvas", "Background for the whole application."],
  ["card", "Card / header", "Raised panel and local header surface."],
  ["surface", "Sidebar / inspector", "Navigation and secondary workspace surfaces."],
  ["surface-muted", "Inset / composer", "Recessed fields, chat messages and inspector wells."],
  ["popover", "Floating surface", "Menus, dialogs and popovers."],
  ["stone", "Selected / secondary", "Secondary controls and active navigation."],
  ["paper-grid", "Grid / hover", "Drafting grid and subtle hover background."],
  ["outline", "Hairline", "Borders, separators and input outlines."],
  ["outline-strong", "Strong line", "Diagram and emphasized neutral lines."],
  ["ink", "Foreground", "Primary text and solid primary controls."],
  ["ink-muted", "Secondary text", "Descriptions, metadata and inactive icons."],
  ["disabled", "Disabled background", "Fill for disabled controls."],
  ["disabled-foreground", "Disabled text", "Text and icons on disabled controls."],
  ["muted-foreground", "Navigation text", "Neutral muted foreground for navigation chrome."],
] as const;
const ELEVATION_USE: Record<string, string> = {
  paper: "elevation-1", card: "elevation-2", surface: "elevation-2", "surface-muted": "elevation-3", stone: "elevation-3", popover: "elevation-3",
};
const ELEVATIONS = [
  ["bg-elevation-1", 1, "Canvas · paper"],
  ["bg-elevation-2", 2, "Card · surface"],
  ["bg-elevation-3", 3, "Inset · stone · surface-muted · popover"],
  ["bg-elevation-4", 4, "Raised"],
  ["bg-elevation-5", 5, "Raised"],
  ["bg-elevation-6", 6, "Highest"],
] as const;

const ACCENTS = ["ion", "ion-deep", "tritium", "transmute", "materials", "glow", "pin"] as const;
const STATES = ["info", "success", "warning", "destructive"] as const;

function Value({ token }: { token: string }) {
  return <code className="font-mono text-[11px] text-ink-muted">{token}</code>;
}

function NeutralScale() {
  return (
    <section className="grid gap-4">
      <div>
        <Text variant="heading">Neutral ramp</Text>
        <Text variant="muted">11 steps (10 intervals), numbered from the theme background upward. 50–500 describe elevation and lines; 600–950 describe foreground contrast.</Text>
      </div>
      <div className="overflow-hidden rounded-md border border-outline">
        {NEUTRALS.map((step) => (
          <div key={step} className="flex min-h-14 items-center gap-4 border-b border-outline bg-card px-4 last:border-b-0" style={{ "--swatch": `var(--neutral-${step})` } as React.CSSProperties}>
            <span className="w-12 font-mono text-xs text-ink">{step}</span>
            <span className="size-6 rounded-sm border border-outline bg-[var(--swatch)]" />
            <code className="font-mono text-xs text-ink-muted">--neutral-{step}</code>
            <span className="ml-auto text-xs text-ink-muted">{step <= 500 ? "surface / elevation / border" : "foreground / emphasis"}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Elevation() {
  return (
    <section className="grid gap-4">
      <div>
        <Text variant="heading">Elevation</Text>
        <Text variant="muted">--elevation-1 (base canvas) to --elevation-6 (highest). Semantic surfaces are mapped onto this ramp.</Text>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {ELEVATIONS.map(([bg, n, use]) => (
          <div key={n} className="grid gap-2 rounded-md border border-outline bg-card p-3">
            <span className={`h-14 rounded-sm border border-outline ${bg}`} />
            <Text variant="label">Elevation {n}</Text>
            <Value token={`--elevation-${n}`} />
            <Text variant="caption">{use}</Text>
          </div>
        ))}
      </div>
    </section>
  );
}

function ElevationStack() {
  return (
    <section className="grid gap-4">
      <div>
        <Text variant="heading">Stacked containers</Text>
        <Text variant="muted">Each container sits one elevation above its parent, so the step between surfaces is visible.</Text>
      </div>
      <div className="grid gap-3 rounded-md border border-outline bg-elevation-1 p-4">
        <Value token="elevation-1" />
        <div className="grid gap-3 rounded-md border border-outline bg-elevation-2 p-4">
          <Value token="elevation-2" />
          <div className="grid gap-3 rounded-md border border-outline bg-elevation-3 p-4">
            <Value token="elevation-3" />
            <div className="grid gap-3 rounded-md border border-outline bg-elevation-4 p-4">
              <Value token="elevation-4" />
              <div className="grid gap-3 rounded-md border border-outline bg-elevation-5 p-4">
                <Value token="elevation-5" />
                <div className="grid gap-3 rounded-md border border-outline bg-elevation-6 p-4">
                  <Value token="elevation-6" />
                  <Text variant="body">Primary text on the highest surface</Text>
                  <Text variant="muted">Secondary text on the highest surface</Text>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ColorCatalog() {
  return (
    <Stack gap="xl" padding="lg" className="bg-paper text-ink">
      <header className="grid max-w-3xl gap-2">
        <Text variant="label">Design Elements / Theme</Text>
        <Text as="h1" variant="title">Color</Text>
        <Text variant="muted">Semantic tokens for the Isometric Lab theme. Use the Storybook theme toolbar to compare light and dark.</Text>
      </header>
      <NeutralScale />
      <Elevation />
      <ElevationStack />
      <section className="grid gap-4">
        <Text variant="heading">Semantic surfaces &amp; foreground</Text>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SEMANTIC.map(([token, name, description]) => (
            <div key={token} className="grid gap-3 rounded-md border border-outline bg-card p-4" style={{ "--token": `var(--${token})` } as React.CSSProperties}>
              <span className="h-14 rounded-sm border border-outline bg-[var(--token)]" />
              <Text variant="label">{name}</Text>
              <Value token={`--${token}`} />
              {ELEVATION_USE[token] && <Value token={`→ --${ELEVATION_USE[token]}`} />}
              <Text variant="caption">{description}</Text>
            </div>
          ))}
        </div>
      </section>
      <section className="grid gap-4">
        <Text variant="heading">Accents &amp; states</Text>
        <Text variant="muted">Ion identifies interactive focus and links. The pastel zone colors categorize content; status colors communicate success, warning, information and errors.</Text>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {[...ACCENTS, ...STATES].map((token) => (
            <div key={token} className="grid gap-2 rounded-md border border-outline bg-card p-3">
              <span className="h-14 rounded-sm bg-[var(--token)]" style={{ "--token": `var(--${token})` } as React.CSSProperties} />
              <Text variant="label">{token}</Text>
              <Value token={`--${token}`} />
            </div>
          ))}
        </div>
      </section>
    </Stack>
  );
}

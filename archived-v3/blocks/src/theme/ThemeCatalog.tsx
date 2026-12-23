import { Check } from "lucide-react";
import { Badge, Button, IconButton, Input, Sidebar, SidebarRow, Stack, Text } from "../index";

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
  ["muted-foreground", "Navigation text", "Neutral muted foreground for navigation chrome."],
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
        <Text variant="muted">
          11 steps (10 intervals), numbered from the theme background upward. 50–500 describe elevation and lines; 600–950 describe foreground contrast.
        </Text>
      </div>
      <div className="overflow-hidden rounded-md border border-outline">
        {NEUTRALS.map((step) => (
          <div
            key={step}
            className="flex min-h-14 items-center gap-4 border-b border-outline bg-[var(--swatch)] px-4 last:border-b-0"
            style={{ "--swatch": `var(--neutral-${step})` } as React.CSSProperties}
          >
            <span className="w-12 font-mono text-xs text-ink">{step}</span>
            <span className="size-6 rounded-sm border border-ink/15 bg-[var(--swatch)]" />
            <code className="font-mono text-xs text-ink-muted">--neutral-{step}</code>
            <span className="ml-auto text-xs text-ink-muted">{step <= 500 ? "surface / elevation / border" : "foreground / emphasis"}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ThemeCatalog() {
  return (
    <Stack gap="xl" padding="lg" className="bg-paper text-ink">
      <header className="grid max-w-3xl gap-2">
        <Text variant="label">TwoDB / Blocks</Text>
        <h1 className="text-3xl font-semibold tracking-tight">Isometric Lab theme</h1>
        <Text variant="muted">
          Warm paper in light mode, graphite in dark mode. Semantic tokens are preferred over hard-coded Tailwind palette colors. Use the Storybook theme
          toolbar to compare both modes.
        </Text>
      </header>
      <NeutralScale />
      <section className="grid gap-4">
        <Text variant="heading">Semantic surfaces &amp; foreground</Text>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SEMANTIC.map(([token, name, description]) => (
            <div
              key={token}
              className="grid gap-3 rounded-md border border-outline bg-[var(--token)] p-4"
              style={{ "--token": `var(--${token})` } as React.CSSProperties}
            >
              <span className="size-8 rounded-sm border border-outline bg-[var(--token)]" />
              <Text variant="label">{name}</Text>
              <Value token={`--${token}`} />
              <Text variant="caption">{description}</Text>
            </div>
          ))}
        </div>
      </section>
      <section className="grid gap-4">
        <Text variant="heading">Accents &amp; states</Text>
        <Text variant="muted">
          Ion identifies interactive focus and links. The pastel zone colors categorize content; status colors communicate success, warning, information and
          errors.
        </Text>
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
      <section className="grid gap-4">
        <Text variant="heading">Applied tokens</Text>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex overflow-hidden rounded-md border border-outline">
            <Sidebar title="Workspace">
              <SidebarRow label="Sessions" active onSelect={() => {}} />
              <SidebarRow label="Agents" badge={3} onSelect={() => {}} />
            </Sidebar>
            <Stack gap="md" padding="lg" className="min-w-0 flex-1 bg-paper">
              <Text variant="heading">Components</Text>
              <Input aria-label="Example input" placeholder="Search components…" />
              <Stack direction="row" gap="sm" wrap>
                <Button>Primary</Button>
                <Button variant="secondary">Secondary</Button>
                <IconButton label="Confirm">
                  <Check />
                </IconButton>
              </Stack>
              <Stack direction="row" gap="sm" wrap>
                {STATES.map((tone) => (
                  <Badge key={tone} tone={tone === "destructive" ? "danger" : tone}>
                    {tone}
                  </Badge>
                ))}
              </Stack>
            </Stack>
          </div>
          <div className="grid content-start gap-4 rounded-md border border-outline bg-card p-5">
            <Text variant="heading">Typography</Text>
            <p className="text-2xl font-semibold tracking-tight">Interface heading / 24</p>
            <p className="text-[15px] leading-6">Body copy uses Outfit, with calm line lengths and clear hierarchy.</p>
            <Text variant="muted">Secondary information uses the muted ink token.</Text>
            <code className="rounded-sm bg-surface-muted p-3 font-mono text-xs">const theme = "semantic";</code>
            <Text variant="caption">JetBrains Mono is used for code, identifiers and numeric metadata.</Text>
          </div>
        </div>
      </section>
      <section className="grid gap-3">
        <Text variant="heading">Shape, spacing &amp; motion</Text>
        <Text variant="muted">
          Spacing follows a 4px rhythm. Small controls use 4px corners; cards and dialogs use 10px; pills use a full radius. Use subtle motion and avoid
          decorative shadows. Focus uses ion-deep.
        </Text>
      </section>
    </Stack>
  );
}

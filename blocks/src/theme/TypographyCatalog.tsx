import { Stack, Text } from "../index";

const VARIANTS = [
  ["title", "Title", "text-xl · 20px · semibold"],
  ["heading", "Heading", "15px · semibold"],
  ["subheading", "Subheading", "text-sm · 14px · medium · ink-muted"],
  ["body", "Body", "text-sm · 14px · regular"],
  ["muted", "Muted", "text-sm · 14px · ink-muted"],
  ["caption", "Caption", "text-xs · 12px · ink-muted"],
  ["tiny", "Tiny", "11px · ink-muted"],
  ["label", "Label", "text-xs · 12px · semibold · uppercase · tracking-wide"],
  ["mono", "Mono", "font-mono · 12px"],
  ["danger", "Danger", "text-sm · destructive"],
  ["success", "Success", "text-sm · success"],
] as const;

const TEXT_COLORS = [
  ["text-ink", "ink", "Primary text and headings (also foreground, card-foreground)"],
  ["text-ink-muted", "ink-muted", "Secondary text, descriptions, metadata"],
  ["text-muted-foreground", "muted-foreground", "Navigation and sidebar chrome"],
  ["text-disabled-foreground", "disabled-foreground", "Disabled text and icons"],
  ["text-ion-deep", "ion-deep", "Links, focus and interactive accents"],
  ["text-info", "info", "Informational messages"],
  ["text-success", "success", "Success messages"],
  ["text-warning", "warning", "Warnings"],
  ["text-destructive", "destructive", "Errors and destructive actions"],
] as const;

const ON_FILL = [
  ["bg-ink text-primary-foreground", "primary-foreground on ink", "Text on primary buttons"],
  ["bg-destructive text-destructive-foreground", "destructive-foreground on destructive", "Text on destructive fills"],
  ["bg-success text-success-foreground", "success-foreground on success", "Text on success fills"],
  ["bg-warning text-warning-foreground", "warning-foreground on warning", "Text on warning fills"],
  ["bg-info text-info-foreground", "info-foreground on info", "Text on info fills"],
  ["bg-disabled text-disabled-foreground", "disabled-foreground on disabled", "Text on disabled controls"],
] as const;

const SAMPLE = "The quick brown fox jumps over the lazy dog";

export function TypographyCatalog() {
  return (
    <Stack gap="xl" padding="lg" className="bg-paper text-ink">
      <header className="grid max-w-3xl gap-2">
        <Text variant="label">Design Elements / Theme</Text>
        <Text as="h1" variant="title">Typography</Text>
        <Text variant="muted">Outfit for interface text, JetBrains Mono for code, identifiers and numeric metadata. Always use the Text component variants.</Text>
      </header>
      <section className="grid gap-4">
        <Text variant="heading">Font families</Text>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2 rounded-md border border-outline bg-card p-4">
            <Text variant="label">Sans · --font-sans</Text>
            <p className="font-sans text-3xl">Aa Bb Cc 0123</p>
            <Text variant="caption">Outfit Variable, Helvetica Neue, Arial, system-ui</Text>
          </div>
          <div className="grid gap-2 rounded-md border border-outline bg-card p-4">
            <Text variant="label">Mono · --font-mono</Text>
            <p className="font-mono text-3xl">Aa Bb Cc 0123</p>
            <Text variant="caption">JetBrains Mono Variable, ui-monospace, Menlo</Text>
          </div>
        </div>
      </section>
      <section className="grid gap-4">
        <Text variant="heading">Type scale</Text>
        <div className="overflow-hidden rounded-md border border-outline">
          {VARIANTS.map(([variant, name, spec]) => (
            <div key={variant} className="grid items-baseline gap-2 border-b border-outline bg-card px-4 py-3 last:border-b-0 md:grid-cols-[160px_1fr_320px]">
              <Text variant="label">{name}</Text>
              <Text variant={variant}>{SAMPLE}</Text>
              <Text as="code" variant="tiny">{spec}</Text>
            </div>
          ))}
        </div>
      </section>
      <section className="grid gap-4">
        <Text variant="heading">Text colors</Text>
        <div className="overflow-hidden rounded-md border border-outline">
          {TEXT_COLORS.map(([cls, token, use]) => (
            <div key={token} className="grid items-baseline gap-2 border-b border-outline bg-card px-4 py-3 last:border-b-0 md:grid-cols-[160px_1fr_320px]">
              <Text as="code" variant="mono">{token}</Text>
              <p className={`font-sans text-base ${cls}`}>{SAMPLE}</p>
              <Text variant="caption">{use}</Text>
            </div>
          ))}
        </div>
      </section>
      <section className="grid gap-4">
        <Text variant="heading">Text on fills</Text>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ON_FILL.map(([cls, token, use]) => (
            <div key={token} className={`grid gap-1 rounded-md border border-outline p-4 ${cls}`}>
              <p className="font-sans text-sm font-semibold">{token}</p>
              <p className="font-sans text-xs">{use}</p>
            </div>
          ))}
        </div>
      </section>
    </Stack>
  );
}

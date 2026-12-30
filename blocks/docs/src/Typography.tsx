import { Badge } from "@twodb/blocks/atoms";
import { CodePreview } from "@twodb/blocks/compound";
import { otherTailwindTokens } from "./themes";

const bodyRoles = [
  ["base", "Base interface and reading text", "15px", "ink", "light"],
  ["base-strong", "Strong base text", "15px", "ink", "normal"],
  ["base-muted", "Muted base description", "15px", "ink-muted", "light"],
  ["body", "Light body and interface text", "13px", "ink", "light"],
  ["body-bold", "Normal-weight emphasized body text", "13px", "ink", "normal"],
  ["body-bold-inverse", "Normal-weight text on a solid ink surface", "13px", "paper", "normal"],
 ["body-muted", "Muted body text", "13px", "ink-muted", "light"],
  ["hint", "Field hints and small supporting text", "12px", "ink-muted", "light"],
  ["hint-strong", "Emphasized supporting text", "14px", "ink-muted", "medium"],
  ["label", "Uppercase labels", "12px", "ink-muted", "normal"],
  ["caption", "Captions and metadata", "12px", "ink-muted", "300"],
  ["caption-strong", "Emphasized caption", "12px", "ink-muted", "medium"],
  ["chip", "Compact Chip label", "12px", "current tone", "light"],
  ["micro", "Dense metadata", "10px", "ink-muted", "normal"],
] as const;

const codeRoles = [
  ["code", "Monospace code and tokens"],
  ["code-strong", "Emphasized code"],
] as const;

const statusRoles = [
  ["success", "Successful result", "14px"],
  ["success-body", "Body-sized successful result", "13px"],
  ["danger", "Error or destructive state", "14px"],
  ["danger-body", "Body-sized error", "13px"],
  ["warning", "Warning state", "14px"],
  ["warning-body", "Body-sized warning", "13px"],
  ["info", "Informational state", "14px"],
  ["info-body", "Body-sized information", "13px"],
] as const;

export function TypographyExample() {
  const fonts = otherTailwindTokens.filter((token) => token.name.startsWith("font-"));
  return (
    <div data-slot="typography-page" className="w-full">
      <header className="border-b border-outline bg-paper px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4>Typography</h4>
              <p className="typ-body-muted mt-1">A semantic type scale for every TwoDB surface.</p>
            </div>
            <code className="typ-code">@twodb/blocks/photons</code>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6 sm:py-6">
        <section aria-labelledby="typefaces" className="overflow-hidden rounded-lg border border-outline bg-card">
          <SectionTitle id="typefaces" title="Typefaces" count={fonts.length} />
          <div className="grid md:grid-cols-2">
            {fonts.map((font) => {
              const sans = font.name === "font-sans";
              const family = sans ? "Outfit" : "JetBrains Mono";
              const usage = sans ? "Interface & reading" : "Code & data";
              const sampleClass = sans ? "docs-specimen-sans" : "docs-specimen-mono";
              return <div key={font.name} className="flex flex-col border-b border-outline px-5 py-5 last:border-b-0 md:border-b-0 md:not-last:border-r">
                <div className="flex items-baseline justify-between gap-4">
                  <div><h3 className="typ-heading-5">{family}</h3><p className="typ-hint mt-0.5">{usage}</p></div>
                  <Badge size="sm">{sans ? "Sans" : "Mono"}</Badge>
                </div>
                <div className={`${sampleClass} mt-5 flex items-baseline gap-5`}>
                  <span aria-hidden="true" className="docs-specimen-display">Aa</span>
                  <div className="min-w-0 flex-1">
                    <p className="typ-body docs-specimen-sample">Designed to fit together.</p>
                    <p className="typ-body docs-specimen-characters mt-2">ABCDEFGHIJKLM<br />0123456789</p>
                  </div>
                </div>
                <div className="mt-5 border-t border-outline pt-3">
                  <p className={sans ? "typ-body" : "typ-code"}>{sans ? "The quick brown fox jumps over the lazy dog." : "const typography = 'shared';"}</p>
                  <div className="mt-3 flex items-center justify-between gap-3"><span className="typ-hint">{sans ? "Variable · sans serif" : "Variable · monospace"}</span><span className="typ-code">{font.variable}</span></div>
                </div>
              </div>;
            })}
          </div>
        </section>

        <section aria-labelledby="headings" className="overflow-hidden rounded-lg border border-outline bg-card">
          <SectionTitle id="headings" title="Heading hierarchy" count={7} />
          <p className="typ-hint border-b border-outline px-3 py-2">Native <code>h1</code>–<code>h6</code> automatically use the matching <code>typ-heading-*</code> class.</p>
          <div>
            {Array.from({ length: 6 }, (_, index) => index + 1).map((level) => {
  const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  return <div key={level} className="border-b border-outline px-4 py-4 last:border-b-0">
                <div className="flex items-center justify-between gap-3"><span className="typ-code">h{level}</span><span className="typ-code">typ-heading-{level}</span></div>
                <Tag className={`typ-heading-${level} mt-3`}>{level === 1 ? "Build a shared language" : level === 2 ? "Structure every surface" : level === 3 ? "Components and patterns" : level === 4 ? "Section title" : level === 5 ? "Subsection title" : "Compact heading"}</Tag>
              </div>;
            })}
            <div className="border-t border-outline px-4 py-4"><span className="typ-code">typ-heading-2-muted</span><p className="typ-heading-2-muted mt-3">Quiet secondary emphasis</p></div>
          </div>
        </section>

        <section aria-labelledby="body-text" className="overflow-hidden rounded-lg border border-outline bg-card">
          <SectionTitle id="body-text" title="Body & emphasis" count={bodyRoles.length} />
          <div className="grid md:grid-cols-2">
            {bodyRoles.map(([role, sample, size, color, weight]) => <div key={role} className="border-b border-outline px-4 py-3 md:[&:nth-last-child(-n+2)]:border-b-0">
              <div className="flex items-center justify-between gap-3"><span className="typ-code">typ-{role}</span><span className="typ-hint">{size} · {color} · {weight}</span></div>
              <p className={`typ-${role} mt-2`}>{sample}</p>
            </div>)}
          </div>
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-labelledby="code-text" className="overflow-hidden rounded-lg border border-outline bg-card">
            <SectionTitle id="code-text" title="Code" count={codeRoles.length} />
            {codeRoles.map(([role, sample]) => <div key={role} className="border-b border-outline px-4 py-3 last:border-b-0"><span className="typ-hint">typ-{role}</span><p className={`typ-${role} mt-2`}>{role === "code" ? sample : "const typography = semantic;"}</p></div>)}
          </section>
          <section aria-labelledby="status-text" className="overflow-hidden rounded-lg border border-outline bg-card">
            <SectionTitle id="status-text" title="Status text" count={statusRoles.length} />
            <div className="grid grid-cols-2">
              {statusRoles.map(([role, sample]) => <div key={role} className="border-b border-outline px-4 py-3 last:border-b-0"><span className="typ-hint">typ-{role}</span><p className={`typ-${role} mt-2`}>{sample}</p></div>)}
            </div>
          </section>
        </div>

        <section aria-labelledby="special-text" className="overflow-hidden rounded-lg border border-outline bg-card">
          <SectionTitle id="special-text" title="Display, title, inverse & tag" count={5} />
          <div className="border-b border-outline px-4 py-5"><span className="typ-code">typ-display</span><span className="typ-hint float-right">ink · medium · normal spacing</span><p className="typ-display mt-3">A distinctive opening.</p></div>
          <div className="border-b border-outline px-4 py-4"><span className="typ-code">typ-title</span><span className="typ-hint float-right">24px / 30px · ink · normal</span><p className="typ-title mt-2">A feature or documentation title.</p></div>
          <div className="bg-ink px-4 py-4"><span className="typ-code typ-inverse">typ-inverse</span><span className="typ-hint-inverse float-right">15px · paper · light</span><p className="typ-inverse mt-2">Readable text on a solid ink surface.</p></div>
          <div className="bg-ink border-t border-paper/20 px-4 py-4"><span className="typ-code typ-inverse">typ-hint-inverse</span><span className="typ-hint-inverse float-right">12px · paper · light</span><p className="typ-hint-inverse mt-2">Compact supporting text on a solid ink surface.</p></div>
          <div className="border-t border-outline px-4 py-4"><span className="typ-code">typ-tag</span><span className="typ-hint float-right">10px · colour of the badge · medium</span><p className="typ-info-body typ-tag mt-2">IP</p></div>
        </section>

        <section aria-labelledby="text-layout" className="overflow-hidden rounded-lg border border-outline bg-card">
          <SectionTitle id="text-layout" title="Text layout" />
          <div className="grid md:grid-cols-3">
            <div className="border-b border-outline px-4 py-4 md:border-b-0 md:border-r"><Badge size="sm">wrap="anywhere"</Badge><p className="typ-body mt-3 [overflow-wrap:anywhere]">Long identifiers wrap safely: --color-destructive-foreground</p></div>
            <div className="border-b border-outline px-4 py-4 md:border-b-0 md:border-r"><Badge size="sm">truncate</Badge><p className="typ-body mt-3 truncate" title="Truncate a long label while preserving its value">Truncate a long label while preserving its value</p></div>
            <div className="px-4 py-4"><Badge size="sm">align="center"</Badge><p className="typ-hint mt-3 text-center">Center-aligned supporting text</p></div>
          </div>
        </section>

        <section aria-labelledby="native-elements" className="overflow-hidden rounded-lg border border-outline bg-card">
          <SectionTitle id="native-elements" title="Native elements" />
          <CodePreview label="Native element typography usage" fileName="Typography.tsx" language="jsx" code={`<h1>Heading one</h1>
<h2>Heading two</h2>
<h6>Heading six</h6>
<p className="typ-body">Body text</p>
<p className="typ-body-muted">Muted body text</p>
<code className="typ-code">const shared = true;</code>`} />
        </section>
      </main>
    </div>
  );
}

function SectionTitle({ id, title, count }: { id: string; title: string; count?: number }) {
  return <header className="flex min-h-10 items-center justify-between gap-3 border-b border-outline px-3 py-2"><p id={id} className="typ-caption-strong uppercase tracking-wider">{title}</p>{count !== undefined ? <Badge size="sm">{count}</Badge> : null}</header>;
}

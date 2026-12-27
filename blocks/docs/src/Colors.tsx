import { useEffect, useState } from "react";
import { Badge } from "@twodb/blocks/atoms";
import { Text } from "@twodb/blocks/photons";
import { Check, Copy } from "lucide-react";
import { colorGroups, colorTokens, otherTailwindTokens, resolvedVariable, type ThemeId } from "./themes";

async function copy(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); return true; } catch { return false; }
}

export function ColorsExample({ themeId = "dark" }: { themeId?: ThemeId }) {
  const [copied, setCopied] = useState("");
  const [, refresh] = useState(0);
  useEffect(() => { const frame = requestAnimationFrame(() => refresh((value) => value + 1)); return () => cancelAnimationFrame(frame); }, [themeId]);
  async function copyToken(value: string) {
    if (await copy(value)) { setCopied(value); window.setTimeout(() => setCopied(""), 1500); }
  }

  return (
    <div data-slot="colors-page" className="w-full">
      <header className="border-b border-outline bg-paper px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4>Colors</h4>
              <p className="typ-body-muted mt-1">Tailwind color roles, live values, and utility names.</p>
            </div>
            <code className="typ-code">@twodb/blocks/photons</code>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-6">
        <div className="space-y-4">
          {colorGroups.map((name) => {
            const tokens = colorTokens.filter((token) => token.group === name);
            return (
              <section key={name} aria-label={name} className="overflow-hidden rounded-lg border border-outline bg-card">
                <header className="flex min-h-10 items-center justify-between gap-3 border-b border-outline px-3 py-2">
                  <Text as="p" variant="caption-strong" className="uppercase tracking-wider">{name}</Text>
                  <Badge size="sm">{tokens.length}</Badge>
                </header>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
                  {tokens.map((token) => <ColorSwatch key={token.name} token={token} copied={copied === `bg-${token.name}`} onCopy={() => void copyToken(`bg-${token.name}`)} />)}
                </div>
              </section>
            );
          })}
        </div>

        <section aria-labelledby="other-tokens" className="mt-6 overflow-hidden rounded-lg border border-outline bg-card">
     <header className="flex min-h-10 items-center justify-between gap-3 border-b border-outline px-3 py-2"><p id="other-tokens" className="typ-caption-strong uppercase tracking-wider">Other Tailwind variables</p><Badge size="sm">{otherTailwindTokens.length}</Badge></header>
          <div className="grid md:grid-cols-2">
            {otherTailwindTokens.map((token) => <div key={token.name} className="border-b border-outline px-3 py-3 last:border-b-0 md:[&:nth-last-child(-n+2)]:border-b-0">
              <div className="flex items-center justify-between gap-3"><span className="typ-code">{token.variable}</span><span className="typ-hint">{token.name.startsWith("font-") ? `font-${token.name.slice(5)}` : token.name.startsWith("radius-") ? `rounded-${token.name.slice(7)}` : `max-w-${token.name.slice(10)}`}</span></div>
              <p className="typ-hint mt-1 break-all">{token.reference}</p>
            </div>)}
          </div>
        </section>
      </main>
    </div>
  );
}

function ColorSwatch({ token, copied, onCopy }: { token: (typeof colorTokens)[number]; copied: boolean; onCopy: () => void }) {
  const reference = token.reference.startsWith("var(") ? token.reference.slice(4, -1) : "";
  const colorValue = resolvedVariable(reference || token.variable) || token.reference;
  return (
    <button type="button" onClick={onCopy} className="group flex min-h-[4.5rem] min-w-0 items-center gap-3 border-b border-outline px-3 py-3 text-left outline-none transition-colors last:border-b-0 hover:bg-elevation-3 focus-visible:bg-elevation-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep sm:[&:nth-last-child(-n+2)]:border-b-0 xl:[&:nth-last-child(-n+3)]:border-b-0" aria-label={`Copy bg-${token.name}. ${token.variable}`}>
      <span aria-hidden="true" className="h-11 w-11 shrink-0 rounded-md border border-outline shadow-sm" style={{ background: reference ? `var(${reference})` : colorValue }} />
      <span role="presentation" className="min-w-0 flex-1">
        <span className="typ-body-bold flex items-center gap-1.5 truncate">{token.name}{copied ? <Check className="typ-success size-3.5 shrink-0" /> : <Copy className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-60" />}</span>
        <span className="typ-code mt-0.5 block truncate">{token.variable}</span>
        <span className="typ-hint mt-0.5 block truncate" title={colorValue}>{colorValue}</span>
      </span>
      <span className="typ-code hidden shrink-0 lg:block">bg-{token.name}</span>
    </button>
  );
}


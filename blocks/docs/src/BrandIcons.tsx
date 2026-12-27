import { BrandIcon, Tile, brandNames } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const Gallery = ({ colored }: { colored?: boolean }) => (
 <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-4 px-4 py-5">
  {brandNames.map((brand) => <div key={brand} className="grid justify-items-center gap-2"><BrandIcon brand={brand} colored={colored} className="size-6 text-ink" /><code className="typ-code">{brand}</code></div>)}
 </div>
);

export function BrandIconExample() {
 return (
  <AtomShowcase title="Brand icon" description="Logos of common providers of AI models.">
   <AtomSection id="brand-colored" title="Colored" count={brandNames.length} description="Logos that are black or white take the color of the text."><Gallery colored /></AtomSection>
   <AtomSection id="brand-plain" title="In the color of the text"><Gallery /></AtomSection>
   <AtomSection id="brand-tile" title="In a tile"><div className="flex flex-wrap items-end gap-4 px-4 py-5">{(["sm", "md", "lg"] as const).map((size) => <Tile key={size} size={size} name="Claude" icon={<BrandIcon brand="claude" colored />} />)}</div></AtomSection>
   <AtomUsage label="Brand icon" code={`<BrandIcon brand="claude" colored />\n<Tile name="Claude" icon={<BrandIcon brand="claude" colored />} />`} />
  </AtomShowcase>
 );
}

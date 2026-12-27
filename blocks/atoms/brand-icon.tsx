import { brands } from "./brands";

export type Brand = keyof typeof brands;
export const brandNames = Object.keys(brands) as Brand[];

export interface BrandIconProps {
  brand: Brand;
  /** In the color of the brand, if it has one. Otherwise in that of the text. */
  colored?: boolean;
  className?: string;
}

/** The logo of a provider of AI models. It has the size of an icon, and its name has to be beside it. */
export function BrandIcon({ brand, colored = false, className = "size-4" }: BrandIconProps) {
  const { color, paths } = brands[brand];
  return (
    <svg data-slot="brand-icon" data-brand={brand} aria-hidden viewBox="0 0 24 24" fill={(colored && color) || "currentColor"} fillRule="evenodd" clipRule="evenodd" className={className}>
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

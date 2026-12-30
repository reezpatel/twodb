export interface AmountNotation {
  sign: string;
  signAfter: boolean;
  group: string;
  point: string;
  digits: number;
  /** Digits from the right which have a group separator before them. */
  breaks: (whole: string) => number[];
}

const currencyCode = /^[a-z]{3}$/i;

/** Locale-specific signs and grouping for an ISO currency or a supplied symbol. */
export function amountNotation(currency: string, locale: string): AmountNotation {
  const code = currencyCode.test(currency);
  const formatter = new Intl.NumberFormat(locale, code
    ? { style: "currency", currency, currencyDisplay: "narrowSymbol" }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const parts = formatter.formatToParts(1234567.89);
  const part = (type: Intl.NumberFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  const signAt = parts.findIndex((item) => item.type === "currency");
  const integerAt = parts.findIndex((item) => item.type === "integer");
  return {
    sign: part("currency") ?? currency,
    signAfter: signAt > integerAt,
    group: part("group") ?? ",",
    point: part("decimal") ?? ".",
    digits: formatter.resolvedOptions().maximumFractionDigits ?? 2,
    breaks: (whole) => {
      const groups = formatter.formatToParts(Number(whole)).filter((item) => item.type === "integer").map((item) => item.value.length);
      return groups.map((_, index) => groups.slice(index + 1).reduce((total, length) => total + length, 0));
    },
  };
}

export function amountFormatter(currency: string, locale: string, digits?: Intl.NumberFormatOptions): (value: number) => string {
  const code = currencyCode.test(currency);
  const formatter = new Intl.NumberFormat(locale, code ? { style: "currency", currency, ...digits } : { minimumFractionDigits: 2, maximumFractionDigits: 2, ...digits });
  return (value) => code ? formatter.format(value) : `${currency}${formatter.format(value)}`;
}

/** The spoken value retains entered decimal digits but excludes ghost zeros. */
export function amountAccessibleValue(text: string, currency: string, locale: string): string {
  const notation = amountNotation(currency, locale);
  const formatted = amountFormatter(currency, locale, { trailingZeroDisplay: "stripIfInteger" })(Number.parseFloat(text || "0"));
  const point = text.indexOf(".");
  if (point === -1 || notation.digits === 0) return formatted;
  const typed = text.slice(point + 1);
  if (!typed || /^0+$/.test(typed)) return formatted;
  const amount = amountFormatter(currency, locale, { minimumFractionDigits: typed.length, maximumFractionDigits: typed.length })(Number.parseFloat(text));
  return amount;
}

/** Append one key, returning null when the currency's digit capacity is full. */
export function appendAmountKey(text: string, key: string, digits: number, wholeDigits: number): string | null {
  const point = text.indexOf(".");
  if (key === ".") {
    if (point !== -1 || digits === 0) return null;
    return text ? `${text}.` : "0.";
  }
  if (!/^\d$/.test(key)) return null;
  if ((point !== -1 && text.length - point > digits) || (point === -1 && text.length >= wholeDigits)) return null;
  return text === "0" ? key : `${text}${key}`;
}

export interface AmountGlyph { key: string; char: string; kind: "digit" | "separator" | "ghost" }
export interface AmountCharacter { id: number; char: string }

/** Grouping is attached to its following digit so a separator slides with it. */
export function amountGlyphs(characters: AmountCharacter[], notation: AmountNotation): AmountGlyph[] {
  const point = characters.findIndex((item) => item.char === ".");
  const whole = point === -1 ? characters : characters.slice(0, point);
  const breaks = notation.breaks(whole.map((item) => item.char).join(""));
  const glyphs: AmountGlyph[] = [];
  whole.forEach((item, index) => {
    const fromRight = whole.length - index;
    if (index > 0 && breaks.includes(fromRight)) glyphs.push({ key: `group-${item.id}`, char: notation.group, kind: "separator" });
    glyphs.push({ key: `digit-${item.id}`, char: item.char, kind: "digit" });
  });
  if (point === -1) return glyphs;
  const cents = characters.slice(point + 1);
  glyphs.push({ key: `point-${characters[point]!.id}`, char: notation.point, kind: "separator" });
  for (const item of cents) glyphs.push({ key: `digit-${item.id}`, char: item.char, kind: "digit" });
  for (let index = cents.length; index < notation.digits; index++) glyphs.push({ key: `ghost-${index}`, char: "0", kind: "ghost" });
  return glyphs;
}

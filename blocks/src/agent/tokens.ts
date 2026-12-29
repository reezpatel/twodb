export interface ComposerTokenSource {
  id: string;
  label: string;
}

export interface ComposerTokenCommand {
  id: string;
  name: string;
}

export interface ComposerSourceToken<T extends ComposerTokenSource = ComposerTokenSource> {
  source: T;
  start: number;
  end: number;
}

export interface ComposerHighlight {
  start: number;
  end: number;
  tone: "info" | "success";
}

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

/** Only exact, known sources become tokens. Longest labels win where one prefixes another. */
export function findSourceTokens<T extends ComposerTokenSource>(value: string, sources: T[]): Array<ComposerSourceToken<T>> {
  const known = sources.filter((source) => source.label.length > 0);
  if (!known.length) return [];
  const byLabel = new Map(known.map((source) => [source.label, source]));
  const labels = [...known].sort((a, b) => b.label.length - a.label.length).map((source) => source.label.replace(REGEX_SPECIALS, "\\$&"));
  const pattern = new RegExp(`@(${labels.join("|")})(?![\\w-]|\\.(?=[\\w-]))`, "g");
  return [...value.matchAll(pattern)].flatMap((match) => {
    const source = byLabel.get(match[1] ?? "");
    return source && match.index !== undefined ? [{ source, start: match.index, end: match.index + match[0].length }] : [];
  });
}

/** A command is a complete word at the start of the message, as in the command suggestions. */
export function findCommandToken(value: string, commands: ComposerTokenCommand[]): { start: number; end: number } | undefined {
  const command = commands.find((item) => item.name && value.startsWith(`/${item.name}`) && (value.length === item.name.length + 1 || /\s/.test(value.charAt(item.name.length + 1))));
  return command ? { start: 0, end: command.name.length + 1 } : undefined;
}

export function composerHighlights<T extends ComposerTokenSource>(value: string, sources: T[], commands: ComposerTokenCommand[]): ComposerHighlight[] {
  const command = findCommandToken(value, commands);
  return [
    ...findSourceTokens(value, sources).map(({ start, end }) => ({ start, end, tone: "info" as const })),
    ...(command ? [{ ...command, tone: "success" as const }] : []),
  ];
}


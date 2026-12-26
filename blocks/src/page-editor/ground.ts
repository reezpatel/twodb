/** What the parts of the editor share: its state that is not in the document, and what the app gives. */
import type { ThingView } from "./nodes";

/** Something small that opens beside a block. */
export type Asked = { is: "icon" | "language" | "menu"; id: string; at: HTMLElement } | { is: "link" };
/** What `/`, `@` or `[[` have begun. */
export interface Typed {
  is: "block" | "page";
  /** Where the sign is, and the end of the letters after it. */
  from: number;
  to: number;
  text: string;
}
export interface Look {
  /** Marked text that can be formatted. */
  marked: boolean;
  typed?: Typed;
  asked?: Asked;
  focused: boolean;
}

/** Something that tells React when it has changed. */
export class Told<T> {
  now: T;
  private listeners = new Set<() => void>();
  constructor(now: T) {
    this.now = now;
  }
  get = () => this.now;
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  set(now: T) {
    if (Object.is(now, this.now)) return;
    this.now = now;
    this.listeners.forEach((l) => l());
  }
}

const LANGUAGES: Record<string, string> = {
  "": "Plain text", bash: "Shell", c: "C", cpp: "C++", csharp: "C#", css: "CSS", diff: "Diff", go: "Go", graphql: "GraphQL", html: "HTML", java: "Java", javascript: "JavaScript", json: "JSON", kotlin: "Kotlin", lua: "Lua", markdown: "Markdown", nix: "Nix", php: "PHP", python: "Python", ruby: "Ruby", rust: "Rust", scala: "Scala", sql: "SQL", swift: "Swift", toml: "TOML", typescript: "TypeScript", xml: "XML", yaml: "YAML",
};
const ALSO: Record<string, string> = { js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", py: "python", rs: "rust", sh: "bash", shell: "bash", zsh: "bash", yml: "yaml", md: "markdown", rb: "ruby", kt: "kotlin", "c++": "cpp", "c#": "csharp", text: "", plaintext: "", txt: "" };
export const languages = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }));

export class Ground {
  look = new Told<Look>({ marked: false, focused: false });
  /** Toggles that are open. Not saved; at the start all are closed. */
  open = new Set<string>();
  links = new Set<{ show(): void }>();
  things = new Things();
  titleOf: (page: string) => string | undefined = () => undefined;
  addressOf: (page: string) => string = () => "#";
  canEdit = () => true;
  change: (id: string, attrs: Record<string, unknown>) => void = () => {};
  toggle: (id: string) => void = () => {};
  languageName = (language: string) => LANGUAGES[ALSO[language.toLowerCase()] ?? language.toLowerCase()] ?? language;
  ask = (asked: Asked | undefined) => this.set({ asked });
  set(part: Partial<Look>) {
    const now = this.look.now;
    if (Object.entries(part).some(([k, v]) => now[k as keyof Look] !== v)) this.look.set({ ...now, ...part });
  }
}
/** The places that React fills. */
class Things extends Told<readonly ThingView[]> {
  private all = new Set<ThingView>();
  private asked = false;
  constructor() {
    super([]);
  }
  private tell() {
    // Many at once, such as when a page opens.
    if (this.asked) return;
    this.asked = true;
    queueMicrotask(() => {
      this.asked = false;
      this.set([...this.all]);
    });
  }
  add(t: ThingView) {
    this.all.add(t);
    this.tell();
  }
  remove(t: ThingView) {
    this.all.delete(t);
    this.tell();
  }
  changed(_: ThingView) {
    this.tell();
  }
}

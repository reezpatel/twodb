// Official ESM entries avoid Node selecting the packages' CommonJS `main`.
// Their public APIs are declared by the corresponding package entry points.
// @ts-expect-error
import { Terminal } from "@xterm/xterm/lib/xterm.mjs";
// @ts-expect-error
import { FitAddon } from "@xterm/addon-fit/lib/addon-fit.mjs";
// @ts-expect-error
import { ClipboardAddon } from "@xterm/addon-clipboard/lib/addon-clipboard.mjs";
// @ts-expect-error
import { WebFontsAddon } from "@xterm/addon-web-fonts/lib/addon-web-fonts.mjs";
// @ts-expect-error
import { WebLinksAddon } from "@xterm/addon-web-links/lib/addon-web-links.mjs";

export { Terminal, FitAddon, ClipboardAddon, WebFontsAddon, WebLinksAddon };

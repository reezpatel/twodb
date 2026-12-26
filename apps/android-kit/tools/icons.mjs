// Writes the icons, the emoji and prints the colors, all from what the web uses: node apps/android-kit/tools/icons.mjs, in the root of the repository.
import fs from "fs"; import path from "path";
const dir = fs.readdirSync("node_modules/.pnpm").find((d) => d.startsWith("lucide-react@1.96.0"));
const base = `node_modules/.pnpm/${dir}/node_modules/lucide-react/dist/esm/icons/`;
const names = `archive archive-restore arrow-left arrow-down at-sign bell bell-off camera check check-check chevron-right circle-alert circle-check circle-dot clock cloud-off copy download ellipsis ellipsis-vertical eraser file forward image image-plus info keyboard link lock log-out message-square message-square-plus messages-square mic notebook-pen paperclip pause pencil phone pin pin-off play plus refresh-cw reply rotate-cw search send settings share-2 smile smile-plus square star star-off trash-2 triangle-alert user-plus users-round video wifi-off x chevron-down building-2 volume-2 mail mail-open mails inbox calendar-days contact menu octagon-alert file-text tag reply-all chevron-left users user-round user-round-x filter sliders-horizontal server arrow-up bold italic underline list list-ordered smartphone battery-charging move map-pin repeat circle-help`.split(/\s+/);
const n = (x) => Number(x ?? 0);
const toPath = ([tag, a]) => {
  if (tag === "path") return a.d;
  if (tag === "line") return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
  if (tag === "circle") { const [x, y, r] = [n(a.cx), n(a.cy), n(a.r)]; return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`; }
  if (tag === "ellipse") { const [x, y, r, s] = [n(a.cx), n(a.cy), n(a.rx), n(a.ry)]; return `M${x - r} ${y}a${r} ${s} 0 1 0 ${2 * r} 0a${r} ${s} 0 1 0 ${-2 * r} 0z`; }
  if (tag === "rect") { const [x, y, w, h] = [n(a.x), n(a.y), n(a.width), n(a.height)]; const r = n(a.rx ?? a.ry); return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`; }
  if (tag === "polyline" || tag === "polygon") return "M" + a.points.trim().split(/[\s,]+/).reduce((all, x, i) => all + (i === 0 ? "" : i % 2 ? " " : "L") + x, "") + (tag === "polygon" ? "z" : "");
  throw new Error(tag);
};
let out = `package io.twodb.kit

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** Lucide, as on the web. Written by apps/android-kit/tools/icons.mjs. */
object Icons {
    private fun icon(name: String, vararg paths: String, turns: Boolean = false) = lazy(LazyThreadSafetyMode.PUBLICATION) {
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f, autoMirror = turns).apply {
            for (p in paths) addPath(addPathNodes(p), stroke = SolidColor(Color.Black), strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        }.build()
    }

`;
const turn = new Set(["arrow-left", "chevron-left", "chevron-right", "reply", "reply-all", "forward", "send", "log-out"]);
for (const name of names) {
  let f = base + name + ".mjs"; let text = fs.readFileSync(f, "utf8");
  const m = text.match(/const __iconData = (\{[\s\S]*?\n\});/);
  if (!m) { const r = text.match(/from '\.\/(.+?)\.mjs'/); text = fs.readFileSync(base + r[1] + ".mjs", "utf8"); }
  const data = eval("(" + (m ?? text.match(/const __iconData = (\{[\s\S]*?\n\});/))[1] + ")");
  const id = name.split("-").map((p) => p[0].toUpperCase() + p.slice(1)).join("");
  out += `    val ${id} by icon("${name}", ${data.node.map((x) => JSON.stringify(toPath(x))).join(", ")}${turn.has(name) ? ", turns = true" : ""})\n`;
}
out += "}\n";
fs.writeFileSync("apps/android-kit/src/main/kotlin/io/twodb/kit/Icons.kt", out);
// Emoji
const ed = JSON.parse(fs.readFileSync(fs.realpathSync("node_modules/.pnpm/" + fs.readdirSync("node_modules/.pnpm").find((d) => d.startsWith("emojibase-data")) + "/node_modules/emojibase-data/en/compact.json"), "utf8"));
fs.mkdirSync("apps/cord-android/app/src/main/assets", { recursive: true });
fs.writeFileSync("apps/cord-android/app/src/main/assets/emoji.tsv", ed.filter((e) => e.group !== undefined && e.group !== 2).map((e) => [e.unicode, e.group, e.label, (e.tags ?? []).join(" ")].join("\t")).join("\n") + "\n");
// Colors
const css = fs.readFileSync("blocks/src/styles.css", "utf8");
const ok = (L, C, H) => { const h = (H * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h); const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3; const g = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]; return "#" + g.map((x) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))).toString(16).padStart(2, "0")).join(""); };
for (const which of ["light", "dark"]) {
  const block = css.slice(css.indexOf(which === "light" ? ":root,\n" : '[data-theme="dark"] {')); const body = block.slice(0, block.indexOf("\n}"));
  const v = Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const get = (x) => { const s = v[x] ?? x; const r = s.match(/^var\(--([\w-]+)\)$/); if (r) return get(r[1]); const o = s.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/); return o ? ok(+o[1], +o[2], +o[3]) : s; };
  console.log(which, ["elevation-1", "elevation-2", "elevation-3", "elevation-4", "elevation-5", "elevation-6", "ink", "ink-muted", "outline", "stone-hatch", "ion", "ion-deep", "disabled", "disabled-foreground", "destructive", "destructive-foreground", "success", "warning", "info-foreground"].map((x) => x + " " + get(x)).join("  "));
}

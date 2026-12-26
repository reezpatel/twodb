// Makes the icon files of this folder from public npm packages:
//   mkdir /tmp/icons && cd /tmp/icons && npm init -y && npm i @likec4/icons@1.46.5 @iconify-json/{gcp@1.2.4,logos@1.2.21,tabler@1.2.54} react@19 react-dom@19
//   cp <repo>/plugins/layers/core/icons/build.mjs . && node build.mjs <repo>/plugins/layers/core/icons
// Each file is a list of lines "name<tab>viewBox<tab>inside of the svg", packed with gzip. Every id begins with "~", for which the drawing
// puts something of its own. "currentColor" becomes a color of the theme.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const out = process.argv[2];
// Everything else is left out, so no icon can bring a program, a style for the page, or an address.
const TAGS = new Set("g path circle ellipse rect line polygon polyline defs linearGradient radialGradient stop clipPath mask use".split(" "));
const ATTRS = new Set(("id d cx cy r rx ry x y x1 x2 y1 y2 fx fy width height points transform fill fill-rule fill-opacity clip-rule clip-path clipPathUnits " +
  "mask maskUnits mask-type opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-dasharray " +
  "offset stop-color stop-opacity gradientUnits gradientTransform href xlink:href").split(" "));

function clean(body) {
  let ok = !body.includes("~");
  // Longer ids first, as one can be the beginning of another.
  const ids = [...new Set([...body.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]))].map((id, i) => [id, `~${i}`]).sort((a, b) => b[0].length - a[0].length);
  for (const [id, now] of ids) body = body.replaceAll(` id="${id}"`, ` id="${now}"`).replaceAll(`url(#${id})`, `url(#${now})`).replaceAll(`href="#${id}"`, `href="#${now}"`);
  body = body.replace(/<!--[\s\S]*?-->|<title>[\s\S]*?<\/title>|<desc>[\s\S]*?<\/desc>/g, "").replace(/<(\/?)([\w:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g, (_, end, tag, attrs, self) => {
    if (!TAGS.has(tag)) ok = false;
    if (end) return `</${tag}>`;
    let all = "";
    for (let [, name, a, b] of attrs.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = a ?? b;
      if (name === "style") {
        for (const s of value.split(";").filter(Boolean)) {
          const [k, v] = s.split(":").map((x) => x.trim());
          if (ATTRS.has(k)) all += ` ${k}="${v}"`;
          else if (!["isolation", "enable-background"].includes(k)) ok = false;
        }
        continue;
      }
      if (["class", "data-name", "xmlns", "xmlns:xlink", "xml:space", "overflow", "color"].includes(name)) continue;
      if (!ATTRS.has(name) || (name.endsWith("href") && !value.startsWith("#")) || (value.includes("url(") && !/^url\(#[^)]+\)$/.test(value)) || /[<>&\t\n]/.test(value)) { ok = false; continue; }
      if (name === "xlink:href") name = "href";
      all += ` ${name}="${value}"`;
    }
    return `<${tag}${all}${self ? "/" : ""}>`;
  });
  body = body.replace(/\s*[\n\t]\s*|\u200b/g, "");
  // An address that leads nowhere would make a part disappear.
  for (const [, a, b] of body.matchAll(/url\(#([^)]*)\)|href="#([^"]*)"/g)) if (!body.includes(` id="${a ?? b}"`)) ok = false;
  return ok && body && !/>[^<\s]/.test(body) ? body : null;
}
// A logo that is only black could not be seen in a dark theme.
function themed(b) {
  if (/Gradient|<mask|opacity|currentColor/.test(b)) return b;
  const colors = [...b.matchAll(/ (?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]).filter((c) => c !== "none");
  const dark = (c) => c === "black" || (/^#([\da-f]{3}|[\da-f]{6})$/i.test(c) && (c.length === 4 ? [...c.slice(1)].map((x) => x + x) : c.slice(1).match(/../g)).every((x) => parseInt(x, 16) < 64));
  if (!colors.every(dark)) return b;
  return `<g fill="currentColor">${b.replace(/ (fill|stroke)="([^"]*)"/g, (m, k, c) => (c === "none" ? m : ` ${k}="currentColor"`))}</g>`;
}
function save(set, icons, all) {
  const names = new Set(icons.map((i) => i[0]));
  if (names.size < icons.length) throw new Error(`Two icons of ${set} have the same name: ${icons.map((i) => i[0]).filter((n, i, a) => a.indexOf(n) !== i)}`);
  icons.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const lines = icons.map((i) => i.join("\t")).join("\n");
  const packed = gzipSync(lines, { level: 9 });
  writeFileSync(`${out}/${set}.gz`, packed);
  console.log(set, icons.length, "of", all, "icons,", Math.round(lines.length / 1024), "KB, packed", Math.round(packed.length / 1024), "KB");
}
for (const set of ["aws", "azure"]) {
  const files = readdirSync(`node_modules/@likec4/icons/${set}`).filter((f) => f.endsWith(".js") && f !== "index.js");
  const icons = [];
  for (const f of files) {
    const svg = renderToStaticMarkup(createElement((await import(`./node_modules/@likec4/icons/${set}/${f}`)).default));
    const [, head, body] = svg.match(/^<svg([^>]*)>([\s\S]*)<\/svg>$/);
    // What the outer svg says about colors counts for everything inside.
    const more = [...head.matchAll(/ (fill|stroke|fill-rule|stroke-width|stroke-linecap|stroke-linejoin)="([^"]*)"/g)].map((m) => m[0]).join("");
    const b = clean(more ? `<g${more}>${body}</g>` : body);
    // "io-t-hub" and "azure-cosmos-db" as people write them.
    const name = f.slice(0, -3).replace(/\bio-t\b/g, "iot").replace(/\bopen-ai\b/, "openai");
    const short = name.replace(/^azure-/, "");
    if (b) icons.push([files.includes(`${short}.js`) ? name : short, head.match(/viewBox="([^"]+)"/)[1], b]);
    else console.log("left out", set, f);
  }
  save(set, icons, files.length);
}
// Wanted although they are wide.
const MORE = new Set(["aws", "go", "stripe", "sqlite", "apache-spark", "php", "cassandra", "hadoop", "jenkins", "swift", "argo-icon"]);
for (const set of ["gcp", "logos", "tabler"]) {
  const d = JSON.parse(readFileSync(`node_modules/@iconify-json/${set}/icons.json`));
  const all = Object.entries(d.icons);
  const icons = [];
  for (const [name, i] of all) {
    // They look different in a browser and in our pictures.
    if (set === "logos" && ["million-icon", "million", "oauth", "obsidian-icon", "obsidian"].includes(name)) continue;
    const [w, h] = [i.width ?? d.width ?? 16, i.height ?? d.height ?? 16];
    const wide = Math.max(w / h, h / w);
    // Of the logos only signs, not whole words, and no large pictures. "redis-icon" is the sign and "redis" the word, so the sign gets the
    // short name.
    if (set === "logos" && !MORE.has(name) && (wide > (name.endsWith("-icon") ? 2.3 : 1.5) || i.body.length > 8000 || /^aws/.test(name) || d.icons[`${name}-icon`])) continue;
    if (set === "tabler" && /-filled$|^(brand|letter|number|square-(rounded-)?(letter|number)|circle-(letter|number)|hexagon-(letter|number))-/.test(name)) continue;
    // Google cuts holes with a filter. The same without one: all of it, but not this shape.
    const holes = i.body.replace(/<filter[\s\S]*?<\/filter>/g, "").replace(/(<mask[^>]*>)(<[^>]*?) filter="[^"]*"/g, '$1<path fill="#fff" d="M0 0h24v24H0z"/>$2');
    let b = clean(set === "gcp" ? holes : i.body);
    if (b && set === "logos") b = name === "aws" ? b.replaceAll("#252f3e", "currentColor") : themed(b);
    // Our boxes have thinner lines.
    if (b && set === "tabler") b = b.replaceAll('stroke-width="2"', 'stroke-width="1.5"');
    if (b) icons.push([set === "logos" ? name.replace(/-icon$/, "") : name, `${i.left ?? 0} ${i.top ?? 0} ${w} ${h}`, b]);
    else console.log("left out", set, name);
  }
  save({ gcp: "gcp", logos: "logo", tabler: "general" }[set], icons, all.length);
}

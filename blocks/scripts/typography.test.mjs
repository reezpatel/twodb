import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const component = readFileSync(new URL("../src/text.tsx", import.meta.url), "utf8");
const lint = new URL("../scripts/lint-typography.mjs", import.meta.url).pathname;
const cwd = new URL("../..", import.meta.url).pathname;

test("semantic typography scale and Text types stay in sync", () => {
  const required = ["display", "title", "heading-1", "heading-2", "heading-2-muted", "heading-3", "heading-4", "heading-5", "heading-6", "base", "base-strong", "base-muted", "body", "body-bold", "body-bold-inverse", "body-muted", "hint", "hint-strong", "hint-inverse", "label", "caption", "caption-strong", "chip", "micro", "planner-hour", "code", "code-strong", "inverse", "success", "danger", "warning", "info", "success-body", "danger-body", "warning-body", "info-body"];
  for (const role of required) {
    assert.match(css, new RegExp(`\\.typ-${role}(?:, [^{]+)? \\{ @apply `), `missing CSS role ${role}`);
    assert.match(component, new RegExp(`"${role}"`), `missing Text type ${role}`);
  }
  const roles = [...css.matchAll(/^  \.typ-([a-z0-9-]+) \{ @apply /gm)].map((match) => match[1]);
  assert.equal(new Set(roles).size, roles.length, "typography roles must be unique");
  assert.match(css, /\.typ-body, \.simple-markdown-writing p \{ @apply [^}]*text-\[13px\][^}]*font-light[^}]*\}/);
  assert.match(css, /\.typ-body-bold \{ @apply [^}]*font-normal[^}]*\}/);
  assert.match(css, /\.typ-body-bold-inverse \{ @apply [^}]*font-normal[^}]*\}/);
  assert.match(css, /\.typ-base \{ @apply [^}]*text-\[15px\][^}]*font-light[^}]*\}/);
  assert.match(css, /\.typ-inverse \{ @apply [^}]*text-\[15px\][^}]*font-light[^}]*text-paper[^}]*\}/);
  assert.match(css, /\.typ-base-strong \{ @apply [^}]*font-normal[^}]*\}/);
  assert.match(css, /\.typ-label \{ @apply [^}]*font-normal[^}]*\}/);
  assert.match(css, /\.typ-base-muted \{ @apply [^}]*text-\[15px\][^}]*font-light[^}]*\}/);
  assert.match(css, /\.typ-hint, \.simple-markdown-writing p\.is-editor-empty:first-child::before \{ @apply [^}]*font-light[^}]*\}/);
  assert.match(css, /\.typ-micro \{ @apply [^}]*text-\[10px\][^}]*font-normal[^}]*text-ink-muted[^}]*\}/);
  assert.match(css, /\.typ-hint-inverse \{ @apply [^}]*text-xs[^}]*font-light[^}]*text-paper[^}]*\}/);
  assert.match(css, /\.typ-title \{ @apply [^}]*font-normal[^}]*\}/);
  assert.match(css, /\.typ-body-muted, \.simple-markdown-writing blockquote \{ @apply [^}]*font-light[^}]*\}/);
  for (let level = 1; level <= 6; level++) assert.match(css, new RegExp(`h${level}, \\.typ-heading-${level}(?:, [^{]+)? \\{ @apply `), `h${level} must use its semantic class`);
  for (let level = 3; level <= 6; level++) assert.match(css, new RegExp(`h${level}, \\.typ-heading-${level}(?:, [^{]+)? \\{ @apply [^}]*font-${level === 4 ? "normal" : "medium"}`), `h${level} must use its intended weight`);
  assert.match(css, /\.typ-body, \.simple-markdown-writing p \{ @apply /, "editor paragraphs must share the body role");
  assert.match(css, /\.typ-heading-4, \.simple-markdown-writing h2 \{ @apply /, "editor h2 must share heading-4");
  assert.match(css, /\.typ-code, \.simple-markdown-writing pre, \.simple-markdown-writing code \{ @apply /, "editor code must share the code role");
  assert.match(css, /\.typ-info-body, \.simple-markdown-writing a \{ @apply /, "editor links must share the informational body role");
  assert.doesNotMatch(css, /typ-body-strong/);
  assert.doesNotMatch(component, /\bweight\s*[?:]/, "Text must not expose font weight customization");
  for (const role of ["info", "success", "warning", "danger", "info-body", "success-body", "warning-body", "danger-body"]) {
    const rule = css.match(new RegExp(`\.typ-${role}(?:, [^{]+)? \\{ @apply ([^}]+)\\}`));
    assert.ok(rule, `missing ${role}`);
    assert.doesNotMatch(rule[1], /font-(?:sans|mono)/, `${role} must inherit the surrounding font family`);
  }
});

test("Blocks and docs pass the blocking typography lint", () => {
  const result = spawnSync(process.execPath, [lint], { encoding: "utf8", cwd });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Passed\. All text uses semantic typ-\* roles/);
});

test("code preview highlights JSX tokens and preserves all text", () => {
  const source = readFileSync(new URL("../compound/code-preview.tsx", import.meta.url), "utf8");
  assert.match(source, /data-slot="code-preview"/);
  assert.match(source, /navigator\.clipboard\.writeText\(code\)/);
  assert.match(source, /comment: "typ-code typ-hint italic"/);
  assert.match(source, /string: "typ-code typ-success"/);
  assert.match(source, /keyword: "typ-code typ-info"/);
  assert.match(source, /attribute: "typ-code typ-warning"/);
});

test("invalid font size, weight, color, and Text weight fail by default", () => {
  const folder = mkdtempSync(join(tmpdir(), "blocks-typography-"));
  writeFileSync(join(folder, "Bad.tsx"), `<><p className="text-xl font-bold text-ink">Wrong</p><div className="[&_h1]:text-xl [&_p]:font-bold [&_a]:text-ink">Wrong nested styles</div><Text weight="medium">Wrong</Text></>`);
  const result = spawnSync(process.execPath, [lint, folder], { encoding: "utf8", cwd });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ERROR/);
  assert.match(result.stderr, /text-xl/);
  assert.match(result.stderr, /font-bold/);
  assert.match(result.stderr, /\[&_h1\]:text-xl/);
  assert.match(result.stderr, /Text: choose a semantic/);
  const allowed = spawnSync(process.execPath, [lint, "--warn", folder], { encoding: "utf8", cwd });
  assert.equal(allowed.status, 0);
  assert.match(allowed.stdout, /Warning override/);
});

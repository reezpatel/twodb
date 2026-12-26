/** How the parts of a page look. The editor draws them without React, as a page can have thousands. */
import { cn } from "../utils";

export const page = cn(
  "relative min-h-8 font-sans text-[15px] leading-6 text-ink outline-none [overflow-wrap:anywhere] whitespace-pre-wrap [font-variant-ligatures:none]",
  "[&_a[href]]:cursor-pointer [&_a[href]]:text-ion-deep [&_a[href]]:underline [&_a[href]]:underline-offset-2",
  "[&_strong]:font-semibold [&_code]:rounded-[3px] [&_code]:bg-ink/[0.07] [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[13px]",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
);
/** For a long page: what is not seen is not drawn. */
export const long = "[&>*]:[content-visibility:auto] [&>*]:[contain-intrinsic-size:auto_1.875rem]";
export const block = "group/block relative flex items-start gap-1.5 rounded-[3px] py-[3px] data-[marked]:bg-ion/30 data-[hidden]:hidden";
const words = "min-w-0 flex-1 outline-none data-[hint]:before:pointer-events-none data-[hint]:before:float-left data-[hint]:before:h-0 data-[hint]:before:text-ink-muted data-[hint]:before:content-[attr(data-hint)]";
const heading = ["mt-5 text-2xl leading-8 font-semibold", "mt-4 text-xl leading-7 font-semibold", "mt-2.5 text-[17px] leading-6 font-semibold"];
export const text = (kind: string, level: number, done: boolean) =>
  cn(words, kind === "heading" && heading[level - 1], kind === "todo" && done && "text-ink-muted line-through", kind === "quote" && "border-l-[3px] border-ink/40 pl-3", kind === "callout" && "py-2 pr-3");
export const callout = "my-1 rounded-md bg-ink/[0.06] pl-2.5";
export const sign = "flex h-6 w-6 shrink-0 select-none items-center justify-center";
export const bullet = "text-ink before:size-1.5 before:rounded-full before:bg-current data-[ring]:before:border data-[ring]:before:border-current data-[ring]:before:bg-transparent";
export const number = "w-auto min-w-6 justify-end tabular-nums text-ink-muted";
const button = "cursor-pointer rounded-[4px] outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep disabled:cursor-default";
export const toggle = cn(button, "text-ink [&_svg]:size-4 [&_svg]:transition-transform aria-expanded:[&_svg]:rotate-90");
export const icon = cn(button, "mt-2 text-lg leading-none");
export const box = cn(
  "mx-[3px] my-[3px] flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-ink/50 bg-paper text-paper outline-none transition-colors",
  "aria-checked:border-ink aria-checked:bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ion-deep disabled:cursor-default [&_svg]:size-3.5 [&_svg]:opacity-0 aria-checked:[&_svg]:opacity-100",
);
export const code = "relative my-1 min-w-0 flex-1 rounded-md bg-ink/[0.06]";
export const codeText = "overflow-x-auto px-4 pt-9 pb-3 font-mono text-[13px] leading-5 whitespace-pre outline-none [tab-size:4] [overflow-wrap:normal]";
export const language = cn(button, "absolute top-1.5 left-2 px-2 py-0.5 font-sans text-xs text-ink-muted hover:text-ink");
export const divider = "my-2.5 h-px w-full bg-ink/25";
export const note = "min-w-0 basis-full";

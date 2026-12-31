/** How the parts of a page look. The editor draws them without React, as a page can have thousands. */
import { cn } from "../utils";

export const page = cn(
  "typ-base relative min-h-8 leading-6 outline-none [overflow-wrap:anywhere] whitespace-pre-wrap [font-variant-ligatures:none]",
  "[&_a[href]]:cursor-pointer [&_a[href]]:typ-link [&_a[href]]:underline [&_a[href]]:underline-offset-2",
  "[&_strong]:typ-base-strong [&_code]:rounded-[3px] [&_code]:bg-ink/[0.07] [&_code]:px-1 [&_code]:py-px [&_code]:typ-code",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
);
/** For a long page: what is not seen is not drawn. */
export const long = "[&>*]:[content-visibility:auto] [&>*]:[contain-intrinsic-size:auto_1.875rem]";
export const block = "group/block relative flex items-start gap-1.5 rounded-[3px] py-[3px] data-[marked]:bg-ion/30 data-[hidden]:hidden data-[line=todo]:mt-1";
const words = "min-w-0 flex-1 outline-none data-[hint]:before:pointer-events-none data-[hint]:before:float-left data-[hint]:before:h-0 data-[hint]:before:typ-base-muted data-[hint]:before:content-[attr(data-hint)]";
const heading = ["typ-heading-3 mt-5 leading-8", "typ-heading-4 mt-4 leading-7", "typ-heading-5 mt-2.5 leading-6", "typ-heading-6 mt-2 leading-6"];
export const text = (kind: string, level: number, done: boolean) =>
  cn(kind === "heading" ? heading[Math.max(0, Math.min(3, level - 1))] : "typ-base", words, kind === "todo" && done && "typ-base-muted line-through", kind === "quote" && "border-l-[3px] border-ink/40 pl-3", kind === "callout" && "py-2 pr-3");
export const callout = "my-1 rounded-md bg-ink/[0.06] pl-2.5";
export const sign = "flex h-6 w-6 shrink-0 select-none items-center justify-center";
export const bullet = "typ-base before:size-1.5 before:rounded-full before:bg-current data-[ring]:before:border data-[ring]:before:border-current data-[ring]:before:bg-transparent";
export const number = "typ-base-muted w-auto min-w-6 justify-end";
const button = "cursor-pointer rounded-[4px] outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep disabled:cursor-default";
export const toggle = cn(button, "typ-base [&_svg]:size-4 [&_svg]:transition-transform aria-expanded:[&_svg]:rotate-90");
export const icon = cn(button, "typ-heading-5 mt-2 leading-none");
export const box = cn(
  "mx-[3px] my-[3px] flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-ink/50 bg-paper text-paper outline-none transition-colors",
  "aria-checked:border-ink aria-checked:bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ion-deep disabled:cursor-default [&_svg]:size-3.5 [&_svg]:opacity-0 aria-checked:[&_svg]:opacity-100",
);
export const code = "relative my-1 min-w-0 flex-1 rounded-md bg-ink/[0.06]";
export const codeText = "typ-code overflow-x-auto px-4 pt-9 pb-3 leading-5 whitespace-pre outline-none [tab-size:4] [overflow-wrap:normal]";
export const language = cn(button, "typ-caption absolute top-1.5 left-2 px-2 py-0.5 hover:typ-base");
export const divider = "my-2.5 h-px w-full bg-ink/25";
export const note = "min-w-0 basis-full";

import { Mail, Lock, Server } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import type { ProviderKind } from "../engage-types";

const markVariants = cva("flex shrink-0 items-center justify-center border border-outline text-ink", {
  variants: {
    provider: { gmail: "bg-materials", imap: "bg-stone", proton: "bg-transmute" },
    size: { sm: "size-7 [&_svg]:size-3.5", md: "size-10 [&_svg]:size-5", lg: "size-14 [&_svg]:size-7" },
    shape: { square: "rounded-[8px]", circle: "rounded-full" },
  },
  defaultVariants: { size: "md", shape: "square" },
});

export const PROVIDER_LABEL: Record<ProviderKind, string> = { gmail: "Gmail", imap: "IMAP / SMTP", proton: "Proton Mail" };
const ICON = { gmail: Mail, imap: Server, proton: Lock } as const;

export interface ProviderMarkProps extends Omit<VariantProps<typeof markVariants>, "provider"> {
  provider: ProviderKind;
  className?: string;
}

/** Provider glyph tile. */
export function ProviderMark({ provider, size, shape, className }: ProviderMarkProps) {
  const Icon = ICON[provider];
  return <span data-slot="provider-mark" aria-hidden className={cn(markVariants({ provider, size, shape }), className)}><Icon strokeWidth={1.5} /></span>;
}

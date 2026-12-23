import { ChevronRight } from "lucide-react";
import { Text } from "../../ui/text/text";
import type { ProviderKind } from "../engage-types";
import { PROVIDER_LABEL, ProviderMark } from "./provider-mark";

const DESC: Record<ProviderKind, string> = {
  gmail: "Mail, calendar and contacts through Google sign-in.",
  proton: "Through Proton Bridge. Calendar and contacts stay in Engage.",
  imap: "Any provider with IMAP and SMTP. Calendar via CalDAV when available.",
};

export interface ConnectPickerProps {
  onPick?: (provider: ProviderKind) => void;
  providers?: ProviderKind[];
}

/** First step of connecting an account. */
export function ConnectPicker({ onPick, providers = ["gmail", "proton", "imap"] }: ConnectPickerProps) {
  return (
    <div data-slot="connect-picker" className="flex flex-col gap-3 p-4">
      {providers.map((p) => (
        <button key={p} type="button" onClick={() => onPick?.(p)} className="flex items-center gap-3 rounded-[10px] border border-outline bg-paper p-3 text-left outline-none hover:bg-stone/50 focus-visible:outline-2 focus-visible:outline-ion-deep">
          <ProviderMark provider={p} size="lg" />
          <span className="min-w-0 flex-1"><Text variant="heading">{PROVIDER_LABEL[p]}</Text><Text variant="caption">{DESC[p]}</Text></span>
          <ChevronRight className="size-4 text-ink-muted" />
        </button>
      ))}
    </div>
  );
}

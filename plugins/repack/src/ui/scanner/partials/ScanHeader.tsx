import { IconButton } from "@twodb/blocks";
import { Flashlight, FlashlightOff, SwitchCamera, X } from "lucide-react";

export function ScanHeader({
  title,
  subtitle,
  torch,
  onTorch,
  canSwitch,
  onSwitch,
  onClose,
}: {
  title: string;
  subtitle?: string;
  torch: { supported: boolean; on: boolean };
  onTorch: () => void;
  canSwitch: boolean;
  onSwitch: () => void;
  onClose: () => void;
}) {
  return (
    <div className="pointer-events-auto flex items-center gap-2 p-3">
      <IconButton label="Close scanner" variant="overlay" size="lg" className="size-10" onClick={onClose}>
        <X className="size-5" />
      </IconButton>
      <div className="min-w-0 flex-1 px-1 text-white drop-shadow">
        <div className="truncate font-semibold">{title}</div>
        {subtitle && <div className="truncate text-xs text-white/70">{subtitle}</div>}
      </div>
      {torch.supported && (
        <IconButton label="Toggle flashlight" variant="overlay" size="lg" className="size-10" onClick={onTorch}>
          {torch.on ? <FlashlightOff className="size-5" /> : <Flashlight className="size-5" />}
        </IconButton>
      )}
      {canSwitch && (
        <IconButton label="Switch camera" variant="overlay" size="lg" className="size-10" onClick={onSwitch}>
          <SwitchCamera className="size-5" />
        </IconButton>
      )}
    </div>
  );
}

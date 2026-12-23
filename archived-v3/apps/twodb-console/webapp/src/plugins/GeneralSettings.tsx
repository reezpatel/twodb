import { useState } from "react";
import { Check, CloudOff, Download, Loader2, RefreshCw } from "lucide-react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@twodb/blocks";
import { PackageUpgradesSettings } from "./PackageUpgradesSettings";

export function GeneralSettings({
  online,
  installed,
  canInstall,
  updateAvailable,
  applyingUpdate,
  onInstall,
  onApplyUpdate,
  canAdmin,
  onPackagesChanged,
}: {
  online: boolean;
  installed: boolean;
  canInstall: boolean;
  updateAvailable: boolean;
  applyingUpdate: boolean;
  onInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
  onApplyUpdate: () => void;
  canAdmin: boolean;
  onPackagesChanged: () => Promise<void>;
}) {
  const [installing, setInstalling] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const install = async () => {
    setInstalling(true);
    try {
      setDismissed((await onInstall()) === "dismissed");
    } finally {
      setInstalling(false);
    }
  };
  return (
    <div className="plugin-info-page general-settings">
      <header className="plugin-info-header">
        <div className="plugin-info-heading">
          <img className="twodb-settings-icon" src="/assets/icon-192.png" alt="" />
          <div>
            <h1>General</h1>
            <p>Console appearance, installation, and updates.</p>
          </div>
        </div>
      </header>
      <Card className="general-settings-card">
        <CardHeader>
          <CardTitle>Install TwoDB</CardTitle>
          <CardDescription>Open TwoDB in its own window with a faster, cached console shell and plugin code.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="general-install-row">
            <div>
              <strong>{installed ? "TwoDB is installed" : "TwoDB Console"}</strong>
              <p>
                {installed
                  ? "You’re using the installed app. Live workspace data still requires a connection."
                  : canInstall
                    ? "Install from this browser’s secure installation prompt."
                    : "Installation is unavailable here. Use a supported browser and HTTPS, or open TwoDB from your browser’s install menu."}
              </p>
            </div>
            {installed ? (
              <span className="general-installed">
                <Check size={17} /> Installed
              </span>
            ) : (
              <Button onClick={() => void install()} disabled={!canInstall || installing || !online}>
                {installing ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
                {installing ? "Installing…" : "Install TwoDB"}
              </Button>
            )}
          </div>
          {dismissed && <p className="general-settings-note">Installation was dismissed. You can try again when the browser makes the prompt available.</p>}
          {!online && (
            <p className="general-settings-note">
              <CloudOff size={14} /> You’re offline. Cached code may open, but live data and changes need a connection.
            </p>
          )}
          {updateAvailable && (
            <div className="general-update-row">
              <span>A new console shell is ready.</span>
              <Button variant="secondary" onClick={onApplyUpdate} disabled={applyingUpdate}>
                <RefreshCw className={applyingUpdate ? "spin" : undefined} size={15} />
                {applyingUpdate ? "Updating…" : "Reload to update"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      {canAdmin && <PackageUpgradesSettings online={online} onChanged={onPackagesChanged} />}
    </div>
  );
}

import { PackagePlus } from "lucide-react";
import { Button, Input } from "@twodb/blocks";

/** Standalone installation page, including the first app in an empty console. */
export function PluginInstallPage({
  source,
  installing,
  onSourceChange,
  onInstall,
}: {
  source: string;
  installing: boolean;
  onSourceChange: (source: string) => void;
  onInstall: () => Promise<boolean>;
}) {
  return (
    <div className="plugin-info-page">
      <header className="plugin-info-header">
        <div className="plugin-info-heading">
          <span className="plugin-info-icon" aria-hidden>
            <PackagePlus size={23} strokeWidth={1.4} />
          </span>
          <div>
            <div className="plugin-info-title-row">
              <h1>Add app</h1>
            </div>
            <p>Install an app from an absolute plugin package path.</p>
          </div>
        </div>
      </header>
      <form
        className="add-app-form"
        onSubmit={async (event) => {
          event.preventDefault();
          await onInstall();
        }}
      >
        <div className="install-row">
          <Input
            id="plugin-source"
            aria-label="Plugin package path"
            placeholder="/absolute/path/to/plugin"
            required
            value={source}
            onChange={(event) => onSourceChange(event.target.value)}
          />
          <Button type="submit" disabled={installing || !source.trim()}>
            {installing ? "Installing…" : "Install"}
          </Button>
        </div>
      </form>
    </div>
  );
}

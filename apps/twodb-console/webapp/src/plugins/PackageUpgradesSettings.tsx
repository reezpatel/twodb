import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, CircleAlert, CloudOff, Loader2, PackageCheck, RefreshCw, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, EmptyState, ItemList, ListItem } from "@twodb/blocks";
import type { PackageCheckIssue, PackageUpgrade, PackageUpgradeBatch } from "./types";

async function responseJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? body.error ?? "Package request failed");
  return body;
}

/** Installed remote packages and their available registry releases. Checks never execute downloaded package code. */
export function PackageUpgradesSettings({ online, onChanged }: { online: boolean; onChanged: () => Promise<void> }) {
  const [upgrades, setUpgrades] = useState<PackageUpgrade[]>([]);
  const [issues, setIssues] = useState<PackageCheckIssue[]>([]);
  const [checkedAt, setCheckedAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [upgrading, setUpgrading] = useState(false);
  const [result, setResult] = useState<PackageUpgradeBatch | null>(null);
  const generation = useRef(0);

  const check = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/plugins/upgrades", { credentials: "include" });
      const body = await responseJson(response);
      if (generation.current !== current) return;
      setUpgrades(body.upgrades ?? []);
      setIssues(body.issues ?? []);
      setCheckedAt(body.checkedAt ?? "");
    } catch (cause) {
      if (generation.current === current) setError(cause instanceof Error ? cause.message : "Unable to check package upgrades");
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (online) void check();
    else setLoading(false);
    return () => {
      generation.current++;
    };
  }, [check, online]);

  const upgradeAll = async () => {
    if (!upgrades.length || upgrading) return;
    if (
      !window.confirm(
        `Upgrade ${upgrades.length} ${upgrades.length === 1 ? "package" : "packages"}?\n\nEach plugin is health-checked before its new release takes over. If an upgrade fails, its current release is kept and the remaining packages continue.`,
      )
    )
      return;
    const current = ++generation.current;
    setUpgrading(true);
    setResult(null);
    setError("");
    let refreshWarning = "";
    try {
      const response = await fetch("/api/admin/plugins/upgrades", { method: "POST", credentials: "include" });
      const batch = (await responseJson(response)) as PackageUpgradeBatch;
      if (generation.current !== current) return;
      setResult(batch);
      setIssues(batch.checkIssues ?? []);
      await onChanged().catch((cause) => {
        refreshWarning = `Packages were processed, but the app list could not be refreshed: ${cause instanceof Error ? cause.message : "refresh failed"}`;
      });
    } catch (cause) {
      if (generation.current === current) setError(cause instanceof Error ? cause.message : "Unable to upgrade packages");
    } finally {
      if (generation.current === current) {
        setUpgrading(false);
        // A registry failure after the batch is an inline check error, not a reason to leave the button disabled.
        await check();
        if (generation.current === current) setError(refreshWarning);
      }
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="package-upgrades-heading">
          <div>
            <CardTitle>Package upgrades</CardTitle>
            <CardDescription>Update installed apps from their npm or GHCR package sources.</CardDescription>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void check()} disabled={loading || upgrading || !online}>
            <RefreshCw className={loading ? "spin" : undefined} size={14} />
            {loading ? "Checking…" : "Check again"}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {!online ? (
          <Alert tone="neutral" icon={<CloudOff />}>
            Connect to the internet to check for and install package upgrades.
          </Alert>
        ) : error ? (
          <Alert tone="danger" icon={true} action={{ label: "Try again", onClick: () => void check() }}>
            {error}
          </Alert>
        ) : null}
        {result && (
          <Alert tone={result.failed ? "warning" : "success"} icon={result.failed ? <CircleAlert /> : <CheckCircle2 />}>
            {result.succeeded} {result.succeeded === 1 ? "package" : "packages"} upgraded
            {result.failed ? `; ${result.failed} failed. The other packages were still processed.` : "."}
          </Alert>
        )}
        {issues.map((issue) => (
          <div className="package-check-issue" key={issue.id}>
            <Alert tone="warning" icon={true}>
              <strong>{issue.name}</strong> could not be checked. {issue.message}
            </Alert>
          </div>
        ))}
        {result?.results.map((item) => (
          <div className="package-upgrade-result" key={item.id}>
            <div className="package-upgrade-result-description">
              <div>
                <strong>{item.name}</strong>
                {item.version ? <span>v{item.version}</span> : null}
              </div>
              {item.message ? <p>{item.message}</p> : null}
            </div>
            <Badge tone={item.status === "upgraded" ? "success" : "danger"} size="sm">
              {item.status === "upgraded" ? <Check size={12} /> : <XCircle size={12} />}
              {item.status === "upgraded" ? "Upgraded" : "Failed"}
            </Badge>
          </div>
        ))}
        {!error && loading && online ? (
          <div className="package-upgrade-loading" role="status">
            <Loader2 className="spin" size={18} /> Checking package registries for new releases…
          </div>
        ) : null}
        {!error && !loading && online && !upgrades.length ? (
          <EmptyState
            size="sm"
            icon={<PackageCheck />}
            title={issues.length ? "No upgrades in the packages checked" : "All registry packages are up to date"}
            description={
              issues.length
                ? "Some packages could not be checked. Resolve the warnings above to see their available releases."
                : "Local packages and commit-pinned GitHub sources are not checked. Version-pinned npm and GHCR packages are included."
            }
          />
        ) : null}
        {upgrades.length ? (
          <ItemList aria-label="Available package upgrades">
            {upgrades.map((item) => (
              <ListItem density="compact" key={item.id}>
                <div className="package-upgrade-item">
                  <div>
                    <strong>{item.name}</strong>
                    <p>{item.id}</p>
                  </div>
                  <span className="package-version-change" aria-label={`${item.currentVersion} to ${item.availableVersion}`}>
                    <span>v{item.currentVersion}</span>
                    <span aria-hidden>→</span>
                    <strong>v{item.availableVersion}</strong>
                  </span>
                </div>
              </ListItem>
            ))}
          </ItemList>
        ) : null}
        {upgrading ? (
          <p className="package-upgrade-progress">
            Upgrading {upgrades.length} {upgrades.length === 1 ? "package" : "packages"} one at a time. Keep this page open…
          </p>
        ) : null}
        {checkedAt && !loading && !upgrading ? (
          <p className="package-upgrade-checked">
            Last checked <time dateTime={checkedAt}>{new Date(checkedAt).toLocaleString()}</time>
          </p>
        ) : null}
      </CardContent>
      {upgrades.length ? (
        <CardFooter>
          <Button onClick={() => void upgradeAll()} disabled={loading || upgrading || !online}>
            <RefreshCw className={upgrading ? "spin" : undefined} size={15} />
            {upgrading ? "Upgrading…" : `Upgrade all (${upgrades.length})`}
          </Button>
          <span className="package-upgrade-safety">Failed upgrades keep their current release.</span>
        </CardFooter>
      ) : null}
    </Card>
  );
}

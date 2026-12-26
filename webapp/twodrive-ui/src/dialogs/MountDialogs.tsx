import { Alert, Field, Input, Select } from "@twodb/blocks";
import { useState } from "react";
import { useDrive } from "../context.tsx";
import { cleanName } from "../domain.ts";
import { ActionForm } from "../parts/ActionForm.tsx";
import type { MountInfo } from "../api/twodrive.ts";

export function MountDialog({ mount, onClose }: { mount: MountInfo | null; onClose(): void }) {
  const { host, refresh, start } = useDrive();
  const [name, setName] = useState(mount?.drive.name ?? "");
  const [root, setRoot] = useState(mount?.root ?? start.mount_roots[0] ?? "");
  const [descendant, setDescendant] = useState(mount?.descendant ?? "");
  const [mode, setMode] = useState<"ro" | "rw">(mount?.mode ?? "ro");
  const [scan, setScan] = useState(String(mount?.scan_seconds ?? 300));
  const seconds = Number(scan);
  const validDescendant = !descendant || !descendant.startsWith("/") && !descendant.endsWith("/") && descendant.split("/").every((part) => part && part !== "." && part !== ".." && !part.includes("\\") && !part.includes("\0"));
  return <ActionForm title={mount ? "Configure mount" : "Register an approved host folder"} description={mount ? "The approved host root cannot change here. Create a new mount to use another root." : "Choose a root already approved by the server administrator. Host paths are never sent from this browser."} submit={mount ? "Save configuration" : "Register mount"} onClose={onClose} disabled={!name.trim() || (!mount && (!root || !validDescendant)) || !Number.isInteger(seconds) || seconds < 60} size="lg" onRun={async () => {
    if (mount) await host.call("twodrive.mounts.update", { mount_id: mount.id, name: cleanName(name, "Mount name"), mode, scan_seconds: seconds });
    else await host.call("twodrive.mounts.create", { name: cleanName(name, "Mount name"), root, descendant: descendant || null, mode, scan_seconds: seconds });
    await refresh();
  }}>
    <Field label="Display name" htmlFor="mount-name"><Input id="mount-name" autoFocus={!mount} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Studio NAS" /></Field>
    {!mount ? <><Field label="Approved root" htmlFor="mount-root" hint="These identifiers come from TWODB_MOUNT_ROOTS on the server."><Select id="mount-root" value={root} onValueChange={setRoot} options={start.mount_roots.map((root) => ({ value: root, label: root }))} disabled={!start.mount_roots.length} /></Field><Field label="Subfolder (optional)" htmlFor="mount-descendant" hint="A relative path below the approved root. No absolute paths or .. segments." error={validDescendant ? undefined : "Use a safe relative path without .. segments."}><Input id="mount-descendant" value={descendant} onChange={(event) => setDescendant(event.target.value)} placeholder="team/media" autoComplete="off" spellCheck={false} /></Field></> : null}
    {!mount && !start.mount_roots.length ? <Alert tone="warning" title="No approved mount roots">A server administrator must configure TWODB_MOUNT_ROOTS before a mount can be registered.</Alert> : null}
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Access mode" htmlFor="mount-mode"><Select id="mount-mode" value={mode} onValueChange={(value) => setMode(value as "ro" | "rw")} options={[{ value: "ro", label: "Read only" }, { value: "rw", label: "Read / write" }]} /></Field><Field label="Scan interval (seconds)" htmlFor="mount-scan" error={Number.isInteger(seconds) && seconds >= 60 ? undefined : "Use a whole number of at least 60 seconds."}><Input id="mount-scan" type="number" min={60} step={60} value={scan} onChange={(event) => setScan(event.target.value)} /></Field></div>
    {mode === "rw" ? <Alert tone="warning">Read-write changes, replacements and deletions affect host files directly. Public links remain read-only.</Alert> : <Alert tone="neutral">Read-only mounts refuse every mutation, including uploads, jobs and public/API-key paths.</Alert>}
  </ActionForm>;
}

export function RemoveMountDialog({ mount, onClose }: { mount: MountInfo; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [phrase, setPhrase] = useState("");
  return <ActionForm title={`Remove “${mount.drive.name}” registration?`} description="This disables the drive and eventually removes only TwoDrive’s index." submit="Remove mount registration" danger disabled={phrase !== "REMOVE MOUNT"} onClose={onClose} onRun={async () => {
    await host.call("twodrive.mounts.remove", { mount_id: mount.id, confirmation: phrase });
    await refresh();
  }}><Alert tone="warning" title="Host files are not deleted">The server or NAS folder and all its bytes stay exactly where they are. This is intentionally different from permanently deleting a mounted file.</Alert><Field label="Type “REMOVE MOUNT” to confirm" htmlFor="remove-mount"><Input id="remove-mount" value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" /></Field></ActionForm>;
}

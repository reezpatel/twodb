import { Database, FolderOpen, HardDrive } from "lucide-react";
import { Badge, Chip } from "@twodb/blocks";
import type { StorageRoot } from "../../../lib/api";
import { FeatureHeader } from "../../../components/FeatureStates";

export interface StorageHeaderProps {
  bucket: string | null;
  endpoint: string | null;
  region: string | null;
  root: StorageRoot;
  canBrowseBucket: boolean;
  canWrite: boolean;
  onSwitchRoot: (root: StorageRoot) => void;
}

/** Dumb/presentational — title + bucket line, and (superadmins only) the "This workspace / Whole bucket" chip toggle. */
export function StorageHeader({ bucket, endpoint, region, root, canBrowseBucket, canWrite, onSwitchRoot }: StorageHeaderProps) {
  return (
    <FeatureHeader
      icon={HardDrive}
      title="Storage"
      badges={
        <>
          {root === "bucket" ? <Badge tone="warning">whole bucket</Badge> : null}
          {!canWrite ? (
            <Badge tone="neutral" className="border-stone-hatch">
              read-only
            </Badge>
          ) : null}
        </>
      }
      description={
        bucket ? (
          <>
            Object storage for <code className="font-mono text-[12px] text-ink">{bucket}</code>
            {endpoint ? <span className="text-muted-foreground"> · {endpoint}</span> : null}
            {region ? <span className="text-muted-foreground"> · {region}</span> : null}
          </>
        ) : (
          "Object storage for this workspace."
        )
      }
      actions={
        canBrowseBucket ? (
          <div role="radiogroup" aria-label="Browse scope" className="flex flex-wrap gap-1.5">
            <Chip
              role="radio"
              aria-checked={root === "workspace"}
              selected={root === "workspace"}
              onClick={() => onSwitchRoot("workspace")}
              title="Objects under this workspace's prefix"
              className="gap-1.5 py-0.5 text-[12px] leading-[18px]"
            >
              <FolderOpen size={13} strokeWidth={1.6} aria-hidden />
              This workspace
            </Chip>
            <Chip
              role="radio"
              aria-checked={root === "bucket"}
              selected={root === "bucket"}
              onClick={() => onSwitchRoot("bucket")}
              title="Every prefix in the bucket, including other workspaces (superadmin)"
              className="gap-1.5 py-0.5 text-[12px] leading-[18px]"
            >
              <Database size={13} strokeWidth={1.6} aria-hidden />
              Whole bucket
            </Chip>
          </div>
        ) : undefined
      }
    />
  );
}


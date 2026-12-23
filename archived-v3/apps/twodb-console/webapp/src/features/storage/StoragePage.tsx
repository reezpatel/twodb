import * as React from "react";
import { storageApi } from "../../lib/api";
import { FeatureError, FeatureLoading } from "../../components/FeatureStates";
import { useStorage } from "./hooks/useStorage";
import { LoadMore } from "./partials/LoadMore";
import { StorageCrumbs } from "./partials/StorageCrumbs";
import { StorageHeader } from "./partials/StorageHeader";
import { StorageTable } from "./partials/StorageTable";
import { StorageToolbar } from "./partials/StorageToolbar";
import { StorageUnavailable } from "./partials/StorageUnavailable";

export interface StoragePageProps {
  workspaceId: string;
  isSuperadmin: boolean;
  /** Changes on pushState/popstate so the hook re-reads `?prefix` / `?root` from the URL. */
  locationKey: string;
}

/** Calls only its holding hook and renders partials. Downloads are plain navigations with the session cookie. */
export function StoragePage({ workspaceId, isSuperadmin, locationKey }: StoragePageProps) {
  const s = useStorage({ workspaceId, isSuperadmin, locationKey });
  const uploadInputRef = React.useRef<HTMLInputElement | null>(null);

  const upload = (files: FileList | null) => {
    void s.upload(files ?? []).then(() => {
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    });
  };
  const download = (entry: { key: string }) => {
    window.location.assign(storageApi.downloadUrl(workspaceId, s.root, entry.key));
  };

  const canWrite = Boolean(s.info?.canWrite);

  return (
    <div className="flex w-full flex-col gap-5">
      <StorageHeader
        bucket={s.info?.bucket ?? null}
        endpoint={s.info?.endpoint ?? null}
        region={s.info?.region ?? null}
        root={s.root}
        canBrowseBucket={s.canBrowseBucket}
        canWrite={canWrite}
        onSwitchRoot={s.switchRoot}
      />
      {s.error ? <FeatureError message={s.error} onDismiss={s.clearError} /> : null}
      {s.info === null ? (
        s.loading ? (
          <FeatureLoading label="Connecting to storage…" />
        ) : (
          <StorageUnavailable message="Object storage info could not be loaded. Check that the console has S3 access and try again." />
        )
      ) : s.listing === null ? (
        // A listing that fails outright (missing bucket, S3 down) is shown as a clear state, never as an empty folder.
        s.loading ? (
          <FeatureLoading label="Loading objects…" />
        ) : (
          <StorageUnavailable message={s.error ?? "This folder could not be listed."} />
        )
      ) : (
        <>
          <div className="overflow-hidden rounded-[10px] border border-outline bg-card">
            <StorageCrumbs
              bucket={s.info.bucket}
              root={s.root}
              crumbs={s.crumbs}
              loading={s.loading}
              truncated={Boolean(s.listing.truncated)}
              count={s.listing.folders.length + s.listing.objects.length}
              onRoot={() => s.openPrefix("")}
              onCrumb={s.openPrefix}
              onRefresh={() => void s.reload()}
            />
            <StorageToolbar canWrite={canWrite} busy={Boolean(s.busyKey)} uploadInputRef={uploadInputRef} onUpload={upload} />
            <StorageTable
              listing={s.listing}
              prefix={s.prefix}
              canWrite={canWrite}
              confirmingKey={s.confirmingKey}
              busyKey={s.busyKey}
              onOpenFolder={s.openFolder}
              onUp={s.up}
              onDownload={download}
              onStartRemove={(entry) => s.startRemove(entry.key)}
              onCancelRemove={s.cancelRemove}
              onConfirmRemove={(entry) => void s.confirmRemove(entry)}
            />
          </div>
          {s.listing.truncated && s.listing.nextCursor ? <LoadMore loading={s.loadingMore} onLoadMore={() => void s.loadMore()} /> : null}
        </>
      )}
    </div>
  );
}


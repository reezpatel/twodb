import { Loader2 } from "lucide-react";
import { Button } from "@twodb/blocks";

export interface LoadMoreProps {
  loading: boolean;
  onLoadMore: () => void;
}

/** Dumb/presentational — appends the next S3 page (the server caps a page at 500 entries). */
export function LoadMore({ loading, onLoadMore }: LoadMoreProps) {
  return (
    <div className="flex justify-center">
      <Button size="sm" variant="ghost" disabled={loading} onClick={onLoadMore} className="gap-1.5">
        {loading && <Loader2 size={13} className="animate-spin" aria-hidden />}
        {loading ? "Loading…" : "Load more"}
      </Button>
    </div>
  );
}


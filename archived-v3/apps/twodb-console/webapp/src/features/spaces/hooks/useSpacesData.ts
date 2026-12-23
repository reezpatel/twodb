import { useCallback, useEffect, useState } from "react";
import { spacesApi, type SpaceSummary } from "../../../lib/api";
import { errorMessage } from "../../../lib/format";

export interface UseSpacesDataResult {
  spaces: SpaceSummary[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/** Lists the workspace's Spaces with their reference counts. A reload keeps the current rows on screen. */
export function useSpacesData(workspaceId: string): UseSpacesDataResult {
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!workspaceId) {
      setSpaces([]);
      setLoading(false);
      return;
    }
    try {
      const { spaces: next } = await spacesApi.list(workspaceId);
      setSpaces(next);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause, "Unable to load Spaces"));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    setLoading(true);
    setSpaces([]);
    void reload();
  }, [reload]);

  return { spaces, loading, error, reload };
}


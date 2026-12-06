import { useCallback, useEffect, useState } from "react";
import { useInkeep } from "../../state/InkeepProvider";

/**
 * Holding hook for SettingsPage: loads the app settings and saves the
 * share-target default board.
 */
export function useSettings() {
  const { client } = useInkeep();
  const [defaultBoardId, setDefaultBoardId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    client
      .getSettings()
      .then((s) => {
        if (!cancelled) setDefaultBoardId(s.defaultBoardId);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const save = useCallback(
    async (boardId: string | null) => {
      setSaving(true);
      setSaved(false);
      try {
        setError(null);
        const s = await client.updateSettings(boardId);
        setDefaultBoardId(s.defaultBoardId);
        setSaved(true);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setSaving(false);
      }
    },
    [client],
  );

  return { defaultBoardId, setDefaultBoardId, loading, saving, error, saved, save };
}


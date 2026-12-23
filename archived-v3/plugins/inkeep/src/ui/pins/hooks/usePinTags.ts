import { useEffect, useState } from "react";
import { useInkeep } from "../../state/InkeepProvider";

/** Host-RPC state for the controlled Console tag filter. */
export function usePinTags() {
  const { client } = useInkeep();
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    client
      .listTags()
      .then((next) => {
        if (!cancelled) {
          setTags(next);
          setError(null);
        }
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  return { tags, loading, error };
}

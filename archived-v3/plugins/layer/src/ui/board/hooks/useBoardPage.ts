import { useCallback, useEffect, useState } from "react";
import type { Board } from "../../../shared/model.js";
import type { LayerClient } from "../../lib/layer-client";

/** Holding hook for BoardPage: which kind of board this is, and its name. */
export function useBoardPage(api: LayerClient, id: string) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setBoard(null);
    setError(null);
    api
      .getBoard(id)
      .then((r) => setBoard(r.board))
      .catch((e: Error) => setError(e.message));
  }, [api, id]);
  const rename = useCallback(
    async (name: string) => {
      const b = await api.updateBoard(id, { name });
      setBoard(b);
    },
    [api, id],
  );
  return { board, error, rename };
}


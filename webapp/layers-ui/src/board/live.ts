import { useQueryClient } from "@tanstack/react-query";
import { codeOf } from "@twodb/app-kit";
import { useEffect, useRef, useState } from "react";
import type { BoardInfo } from "../api/layers.ts";
import { listen } from "../lib/live.ts";
import { changed, useHost, useRead } from "../parts/data.ts";

/** A board that keeps itself up to date while it is shown. */
export function useBoard(id: BoardInfo["id"], ended?: (e: unknown) => void) {
  const host = useHost();
  const client = useQueryClient();
  const board = useRead("board", "layers.board.get", { id });
  const comments = useRead("comments", "layers.comment.list", { board: id, done: true });
  const changes = useRead("changes", "layers.change.list", { board: id });
  const [here, setHere] = useState<string[]>([]);
  const [online, setOnline] = useState<boolean>();
  const onEnd = useRef(ended);
  onEnd.current = ended;
  useEffect(() => {
    const all = () => void changed(client, "board", "comments", "changes", "chat");
    const { end, tryNow } = listen(host, id, {
      online: setOnline,
      onError: (e) => {
        onEnd.current?.(e);
        // It may be gone; then reading it says so.
        if (codeOf(e) === "layers.not_found") all();
      },
      tell: (news) => {
        if (news === "Ready" || news === "LoadAgain") all();
        else if (news === "Board") void changed(client, "board");
        else if (news === "Comments") void changed(client, "comments");
        else if (news === "Chat") void changed(client, "chat");
        else if (news === "StillHere") return;
        else if ("Here" in news) setHere(news.Here.users);
        else void changed(client, "board", "changes", "comments");
      },
    });
    const wake = () => document.visibilityState === "visible" && tryNow();
    window.addEventListener("online", tryNow);
    document.addEventListener("visibilitychange", wake);
    return () => {
      end();
      window.removeEventListener("online", tryNow);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [host, client, id]);
  return { board, comments, changes, here, offline: online === false };
}

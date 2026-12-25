import { useToasts } from "@twodb/app-kit";
import { giveToDecode } from "@twodb/decode-ui";
import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { ask, on, type Given } from "./native.ts";

/** What another app gives with "Share" waits until the user has chosen a session for it. */
export function useGiven(can: boolean) {
  const navigate = useNavigate();
  const { toast } = useToasts();
  useEffect(() => {
    if (!can) return;
    const take = async () => {
      const g = await ask<Given | null>("given");
      if (!g) return;
      const files: File[] = [];
      for (const [n, f] of g.files.entries()) {
        if (f.problem) toast(f.problem === "large" ? `${f.name} is larger than 20 MB.` : "A shared file could not be read.", { tone: "error" });
        else files.push(new File([await invoke<ArrayBuffer>("given_file", { n })], f.name, { type: f.kind }));
      }
      if (!g.text && !files.length) return;
      giveToDecode({ text: g.text, files });
      void navigate("/");
    };
    const now = () => void take().catch(() => toast("What was shared could not be read.", { tone: "error" }));
    now();
    return on("given", now);
  }, [can, navigate, toast]);
}

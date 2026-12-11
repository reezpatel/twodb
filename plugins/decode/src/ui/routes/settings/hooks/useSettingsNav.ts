import { useState } from "react";

export type SettingsTabId = "instruction" | "chat" | "skills";

/** Business hook for the settings dialog: which page is showing (remembered between opens). */
export function useSettingsNav() {
  const [tab, setTabState] = useState<SettingsTabId>("instruction");
  const setTab = (t: SettingsTabId) => {
    setTabState(t);
    localStorage.setItem("decode.settings.tab", t);
  };
  return { tab, setTab };
}

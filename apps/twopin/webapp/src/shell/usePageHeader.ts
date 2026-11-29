import { useEffect, useMemo, useRef } from "react";
import { useHeader, type HeaderConfig } from "./HeaderContext.js";

/**
 * Sets the shared TopBar content for the currently-mounted page.
 *
 * `onAction` is almost always an inline arrow (a new reference every render),
 * so the stored action is a stable wrapper that delegates to the latest one —
 * otherwise the effect would re-run every render and loop forever
 * (setConfig → re-render → setConfig).
 */
export function usePageHeader(config: HeaderConfig) {
  const { setConfig } = useHeader();
  const { title, subtitle, actionLabel } = config;

  const actionRef = useRef(config.onAction);
  actionRef.current = config.onAction;
  // Stable identity: delegates to whatever the latest onAction is.
  const stableAction = useMemo(() => (actionRef.current ? () => actionRef.current?.() : undefined), []);

  useEffect(() => {
    setConfig({ title, subtitle, actionLabel, onAction: stableAction });
  }, [title, subtitle, actionLabel, stableAction, setConfig]);
}


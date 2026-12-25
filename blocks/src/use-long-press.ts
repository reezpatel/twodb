import * as React from "react";

/** For a finger that stays where it is. With a mouse there is the second button instead. */
export function useLongPress(run: (() => void) | undefined, ms = 450) {
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const from = React.useRef({ x: 0, y: 0 });
  const stop = React.useCallback(() => clearTimeout(timer.current), []);
  React.useEffect(() => stop, [stop]);
  if (!run) return {};
  return {
    onPointerDown: (e: React.PointerEvent) => {
      stop();
      if (e.pointerType === "mouse") return;
      from.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        // Lifting the finger is no click any more. Otherwise it would close the menu that has just opened.
        document.addEventListener("touchend", (e) => e.cancelable && e.preventDefault(), { capture: true, once: true, passive: false });
        run();
      }, ms);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 10) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
  };
}

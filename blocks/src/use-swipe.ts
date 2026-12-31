import * as React from "react";

const FAR = 56;
/** For a finger that moves something to the right, such as to answer a message. `moved` is how far it is now. */
export function useSwipe(run: (() => void) | undefined) {
  const from = React.useRef<{ x: number; y: number } | null>(null);
  const [moved, setMoved] = React.useState(0);
  if (!run) return { moved: 0, swipe: {} };
  const end = () => {
    from.current = null;
    setMoved(0);
  };
  return {
    moved,
    swipe: {
      onTouchStart: (e: React.TouchEvent) => {
        const t = e.touches[0]!;
        from.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (!from.current) return;
        const t = e.touches[0]!;
        const x = t.clientX - from.current.x;
        // It is scrolled instead.
        if (Math.abs(t.clientY - from.current.y) > 24 && moved < 12) return end();
        setMoved(x > 12 ? Math.min(x, FAR + 16) : 0);
      },
      onTouchEnd: () => {
        if (moved >= FAR) run();
        end();
      },
      onTouchCancel: end,
    },
  };
}

import * as React from "react";

export interface DeviceFrameProps {
  /** Read by screen readers. */
  title: string;
  /** A page of this website. */
  src: string;
  /** Of the screen in it. If there is less room, it is shown smaller. */
  width: number;
  /** Without one, it takes the height there is. */
  height?: number;
  onLoad?: () => void;
  onScaleChange?: (scale: number) => void;
  ref?: React.Ref<HTMLIFrameElement>;
}

/** Shows a page as on a screen of another size, with the breakpoints, dialogs and menus it has there. It fills its place. */
export function DeviceFrame({ title, src, width, height, onLoad, onScaleChange, ref }: DeviceFrameProps) {
  const place = React.useRef<HTMLDivElement>(null);
  const [room, setRoom] = React.useState<{ width: number; height: number }>();
  React.useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    watch.observe(place.current!);
    return () => watch.disconnect();
  }, []);
  const scale = room?.width ? Math.min(1, room.width / width, height && room.height ? room.height / height : 1) : 1;
  React.useEffect(() => onScaleChange?.(scale), [scale, onScaleChange]);
  const tall = height ?? (room ? room.height / scale : 0);
  return (
    <div data-slot="device-frame" ref={place} className="flex min-h-0 min-w-0 flex-1 items-start justify-center overflow-hidden">
      <div className="shrink-0 overflow-hidden rounded-lg border border-outline-strong bg-paper" style={{ width: width * scale, height: tall * scale }}>
        <iframe ref={ref} title={title} src={src} onLoad={onLoad} className="origin-top-left border-0" style={{ width, height: tall, transform: `scale(${scale})` }} />
      </div>
    </div>
  );
}

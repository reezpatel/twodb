import { ChevronLeft, ChevronRight, ExternalLink, Monitor, Smartphone, Tablet } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, IconButton, Select, Stack, ToggleGroup } from "@twodb/blocks/atoms";
import { DeviceFrame } from "@twodb/blocks/compound";
import type { Particle } from "@twodb/blocks/particles";
import { Text } from "@twodb/blocks/photons";

const sizes = {
 desktop: { label: "Desktop", icon: <Monitor className="size-4" />, width: 1440, height: undefined },
 tablet: { label: "Tablet", icon: <Tablet className="size-4" />, width: 820, height: 1180 },
 phone: { label: "Phone", icon: <Smartphone className="size-4" />, width: 390, height: 844 },
};
type Size = keyof typeof sizes;

/** Paths of a particle begin with its id, so the address of the docs is `#` and the path without its first `/`. */
const fromAddress = () => `/${window.location.hash.slice(1)}`;

/** All screens of a particle, one at a time, on screens of different sizes. */
export function ParticleViewer({ particle }: { particle: Particle }) {
 const [path, setPath] = useState(fromAddress);
 const [size, setSize] = useState<Size>("desktop");
 const [scale, setScale] = useState(1);
 const frame = useRef<HTMLIFrameElement>(null);
 const page = `/particle.html?id=${particle.id}`;
 // Later changes go through the frame itself, so that it is not loaded again.
 const [src] = useState(() => `${page}#${fromAddress()}`);
 const at = particle.screens.findIndex((screen) => screen.path === path);

 /** Notes where the frame is, for the address and the list. */
 const note = useCallback((next: string) => {
  setPath(next);
  window.history.replaceState(null, "", `#${next.slice(1)}`);
 }, []);
 const go = useCallback((next: string) => {
  note(next);
  // The whole address, as a lone `#` would belong to this page and not to the one in the frame.
  frame.current?.contentWindow?.location.replace(`${page}#${next}`);
 }, [note, page]);
 useEffect(() => {
  const onHash = () => { if (fromAddress().split(/[/?]/)[1] === particle.id) go(fromAddress()); };
  window.addEventListener("hashchange", onHash);
  return () => window.removeEventListener("hashchange", onHash);
 }, [go, particle.id]);
 const onLoad = () => {
  const inside = frame.current!.contentWindow!;
  // Chosen while it was still loading.
  if (inside.location.hash.slice(1) !== path) inside.location.replace(`${page}#${path}`);
  inside.addEventListener("hashchange", () => note(inside.location.hash.slice(1)));
 };

 const groups = [...new Set(particle.screens.map((screen) => screen.group))].map((label) => ({
  label, options: particle.screens.filter((screen) => screen.group === label).map((screen) => ({ value: screen.path, label: screen.label, text: `${label} ${screen.label}` })),
 }));
 const { width, height } = sizes[size];
 return (
  <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4">
   <Stack direction="row" align="center" gap="sm" wrap>
    <IconButton label="Previous screen" disabled={at <= 0} onClick={() => go(particle.screens[at - 1]!.path)}><ChevronLeft /></IconButton>
    <div className="w-64 max-w-full"><Select aria-label="Screen" options={groups} value={at < 0 ? "" : path} onValueChange={go} placeholder="Another screen" searchable /></div>
    <IconButton label="Next screen" disabled={at === particle.screens.length - 1} onClick={() => go(particle.screens[at + 1]!.path)}><ChevronRight /></IconButton>
    <Text variant="caption">{at < 0 ? "–" : at + 1} of {particle.screens.length}</Text>
    <Stack grow />
    <Text variant="caption">{width}{height ? ` × ${height}` : ""} · {Math.round(scale * 100)}%</Text>
    <ToggleGroup label="Size of the screen" value={[size]} onValueChange={([next]) => next && setSize(next as Size)} options={Object.entries(sizes).map(([value, { label, icon }]) => ({ value, label: <span role="img" aria-label={label} title={label}>{icon}</span> }))} />
    <Button asChild variant="outline" size="sm"><a href={`${page}#${path}`} target="_blank" rel="noreferrer"><ExternalLink /> Open alone</a></Button>
   </Stack>
   <DeviceFrame ref={frame} title={`${particle.name} screen`} src={src} width={width} height={height} onLoad={onLoad} onScaleChange={setScale} />
  </div>
 );
}

import { useEffect, useState } from "react";
import { particles } from "@twodb/blocks/particles";
import { Text } from "@twodb/blocks/photons";

/** The screen in the hash of the page. */
export function ParticleScreen({ id }: { id: string | null }) {
 const particle = particles.find((p) => p.id === id);
 const [path, setPath] = useState(() => window.location.hash.slice(1));
 useEffect(() => {
  const onHash = () => setPath(window.location.hash.slice(1));
  window.addEventListener("hashchange", onHash);
  return () => window.removeEventListener("hashchange", onHash);
 }, []);
 if (!particle) return <Text>There is no such particle.</Text>;
 return <particle.View path={path || particle.screens[0]!.path} />;
}

import type { ComponentType } from "react";

export interface ParticleScreen {
  /** Opens it, after the `#` of the frame. */
  path: string;
  label: string;
  group: string;
}

/** The screens of one plugin with made-up data, to work on how they look. */
export interface Particle {
  id: string;
  name: string;
  /** The first one opens first. */
  screens: ParticleScreen[];
  /** Fills its page, and follows links by the hash of the page. */
  View: ComponentType<{ path: string }>;
}

/** Goes to another screen of the particle, as its links do. */
export const open = (path: string) => void (window.location.hash = path);

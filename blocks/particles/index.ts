/**
 * Whole screens of the plugins with made-up data, one particle for each plugin. They are for
 * designing: they know no server, and the plugins do not use them. Not in the root entrypoint.
 */
import type { Particle } from "./particle";
import { decode } from "./decode";
import { twoRouter } from "./tworouter";
import { publish } from "./publish";
import { keeper } from "./keeper";

export type { Particle, ParticleScreen } from "./particle";
export const particles: Particle[] = [twoRouter, decode, publish, keeper];

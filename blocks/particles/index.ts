/**
 * Whole screens of the plugins with made-up data, one particle for each plugin. They are for
 * designing: they know no server, and the plugins do not use them. Not in the root entrypoint.
 */
import type { Particle } from "./particle";
import { decode } from "./decode";
import { twoRouter } from "./tworouter";
import { publish } from "./publish";
import { keeper } from "./keeper";
import { unpack } from "./unpack";
import { fincal } from "./fincal";
import { layers } from "./layers";
import { tacktick } from "./tacktick";
import { hub } from "./hub";
import { engage } from "./engage";
import { folio } from "./folio";
import { kinetic } from "./kinetic";
import { twoDrive } from "./twodrive";
import { cord } from "./cord";
import { membrain } from "./membrain";

export type { Particle, ParticleScreen } from "./particle";
export const particles: Particle[] = [twoRouter, decode, publish, keeper, unpack, fincal, layers, tacktick, hub, folio, engage, kinetic, twoDrive, cord, membrain];

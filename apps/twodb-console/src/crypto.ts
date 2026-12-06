import { createHash, randomBytes } from "node:crypto";

/** Fast hashes are intentional: inputs are 192+ bit random credentials, not user passwords. */
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const randomToken = () => `twdbp_${randomBytes(32).toString("base64url")}`;
export const randomId = () => randomBytes(16).toString("hex");

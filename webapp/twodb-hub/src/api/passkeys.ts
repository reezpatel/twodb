import { ApiError, auth } from "./client.ts";

/** What went wrong in the browser's own window. */
function explain(e: unknown): never {
  if (e instanceof DOMException) {
    if (e.name === "NotAllowedError") throw new ApiError("passkey.cancelled", "No passkey was used.");
    if (e.name === "InvalidStateError") throw new ApiError("passkey.there", "This device has a passkey for you already.");
    throw new ApiError("passkey.failed", "Passkeys do not work here: " + e.message);
  }
  throw e;
}
function need() {
  if (!window.PublicKeyCredential) throw new ApiError("passkey.failed", "This browser has no passkeys.");
}

export async function usePasskey(): Promise<void> {
  need();
  const { publicKey } = await auth("passkey/ask", {});
  const options = PublicKeyCredential.parseRequestOptionsFromJSON(publicKey);
  const got = (await navigator.credentials.get({ publicKey: options }).catch(explain)) as PublicKeyCredential;
  await auth("passkey/check", got.toJSON());
}

/** `name` is for a new account; somebody who is signed in has one. */
export async function createPasskey(name = ""): Promise<void> {
  need();
  const { publicKey } = await auth("passkey/create", { name });
  const options = PublicKeyCredential.parseCreationOptionsFromJSON(publicKey);
  const got = (await navigator.credentials.create({ publicKey: options }).catch(explain)) as PublicKeyCredential;
  await auth("passkey/created", got.toJSON());
}

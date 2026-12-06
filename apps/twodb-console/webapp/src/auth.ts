import { createAuthClient } from "better-auth/react";
import { passkeyClient } from "@better-auth/passkey/client";

export const authClient = createAuthClient({
  baseURL: window.location.origin,
  plugins: [passkeyClient()],
});

export async function signInWithPasskey() {
  const result = await authClient.signIn.passkey();
  if (result.error) throw new Error(result.error.message || "Passkey sign-in was not completed");
}

export async function registerFirstPasskey(email: string) {
  const result = await authClient.passkey.addPasskey({
    name: "Console passkey",
    context: email,
    createSession: true,
  });
  if (result.error) throw new Error(result.error.message || "Passkey registration was not completed");
}

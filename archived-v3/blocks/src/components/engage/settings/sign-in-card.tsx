import { Mail } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Text } from "../../ui/text/text";

export interface SignInCardProps {
  state?: "idle" | "redirecting" | "error";
  error?: string;
  /** Workbench the user is about to enter (after hub sign-in). */
  workbench?: string;
  onSignIn?: () => void;
}

/** Entry screen: sign in with TwoDB Hub. */
export function SignInCard({ state = "idle", error, workbench, onSignIn }: SignInCardProps) {
  return (
    <div data-slot="sign-in-card" className="mx-auto flex h-full w-full max-w-sm flex-col justify-center gap-6 p-6 text-center">
      <span className="mx-auto flex size-16 items-center justify-center rounded-[16px] border border-outline bg-ion"><Mail className="size-8" strokeWidth={1.5} /></span>
      <div><Text as="h1" variant="title" align="center" className="text-2xl">Engage</Text><Text variant="muted" align="center">Mail, calendar, contacts and messages in one place.</Text></div>
      {state === "error" ? <Alert tone="danger" icon>{error ?? "Sign-in failed. Try again."}</Alert> : null}
      <Button size="lg" width="full" loading={state === "redirecting"} onClick={onSignIn}>Sign in with TwoDB Hub</Button>
      {workbench ? <Text variant="hint" align="center">Workbench: {workbench}</Text> : <Text variant="hint" align="center">You will choose a workbench after signing in.</Text>}
    </div>
  );
}

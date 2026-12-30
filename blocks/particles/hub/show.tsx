import { Bookmark, Bot, Boxes, Globe2, Mail, MessagesSquare, PiggyBank, Plug, Route, Server, Sparkles, SquareKanban, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { Button, EmptyState } from "../../src";

/** The icon of every app, as the ribbon and the cards on Home show it. */
export const appIcons: Record<string, ReactNode> = {
  decode: <Bot />,
  tworouter: <Route />,
  cord: <MessagesSquare />,
  keeper: <Bookmark />,
  tacktick: <SquareKanban />,
  layers: <Workflow />,
  publish: <Globe2 />,
  fincal: <PiggyBank />,
  unpack: <Boxes />,
  membrain: <Sparkles />,
  engage: <Mail />,
  dispatch: <Server />,
};

/** A page that is not there: it may be gone, or the user has no access to it. */
export function NotFound({ what, back, label }: { what: string; back: string; label: string }) {
  return (
    <EmptyState
      icon={<Plug />}
      title={`This ${what} does not exist`}
      description="It may have been deleted, or you have no access to it."
      action={
        <Button asChild variant="secondary">
          <a href={`#${back}`}>{label}</a>
        </Button>
      }
    />
  );
}


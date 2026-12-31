import { useContext, useEffect } from "react";
import { HomePage, NoWorkspace } from "../pages/HomePage.tsx";
import { AccountContext, useAccount, useRead } from "./data.ts";
import { Loaded } from "./Loaded.tsx";
import { dialogOf, labelOf, useDialog } from "./settings.tsx";

/**
 * The hub is one page: the cards of the apps in the open workspace, beside the ribbon. It has no menu of
 * its own; everything else is in the menu of the user icon, which opens the Workspace dialog or Settings over whatever is open.
 */
export function Frame() {
  const account = useAccount();
  const here = useContext(AccountContext)?.here;
  const me = useRead("kernel.me", {}, here, !!here);
  // The Home names the dialog's page while it is open; an app under it keeps its own title.
  const { tab } = useDialog();
  const title = [tab ? `${dialogOf(tab)} · ${labelOf(tab)}` : "Home", "TwoDB"].join(" · ");
  useEffect(() => void (document.title = title), [title]);
  return (
    <AccountContext.Provider value={{ account, here, me: me.data }}>
        {here && !me.data ? <Loaded of={me}>{() => null}</Loaded> : null}
        {!here ? <NoWorkspace /> : null}
        {me.data ? <HomePage /> : null}
    </AccountContext.Provider>
  );
}

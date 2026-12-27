import { hasDraft } from "@twodb/agent-chat/lib";

const open = new Set<object>();

/** Whether something was written that the server does not have yet. */
export const hasUnsaved = () => open.size > 0 || hasDraft();
export const setUnsaved = (who: object, unsaved: boolean) => void (unsaved ? open.add(who) : open.delete(who));

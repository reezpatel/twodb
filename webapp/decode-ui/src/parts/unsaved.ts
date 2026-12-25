import { hasDraft } from "@twodb/agent-chat";

const open = new Set<string>();
export const setUnsaved = (key: string, on: boolean) => void (on ? open.add(key) : open.delete(key));
/** Whether something was written that is only on this page. */
export const hasUnsaved = () => open.size > 0 || hasDraft();

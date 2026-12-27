const open = new Set<object>();

/** Whether something was changed that the server does not have yet. */
export const hasUnsaved = () => open.size > 0;
export const setUnsaved = (who: object, unsaved: boolean) => void (unsaved ? open.add(who) : open.delete(who));

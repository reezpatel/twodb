let unsaved = false;
export const setUnsavedPublishConfig = (value: boolean) => { unsaved = value; };
export const hasUnsavedPublishConfig = () => unsaved;

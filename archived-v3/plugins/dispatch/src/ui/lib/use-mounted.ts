import { useEffect, useRef } from "react";

/** Guards async continuations when the host unloads the plugin or changes route. */
export function useMountedRef() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

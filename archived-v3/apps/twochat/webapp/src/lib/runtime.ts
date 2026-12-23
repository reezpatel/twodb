import { resolveConfig, type NativeAuthAdapter } from "@twodb/twodb-shared-frontend";
import { installNativeConsole, loginNative, logoutNative, nativeAvailable, restoreNativeSession } from "./native";

export const nativeAuth: NativeAuthAdapter | undefined = nativeAvailable()
  ? { restore: restoreNativeSession, login: loginNative, logout: logoutNative }
  : undefined;
if (nativeAuth) installNativeConsole(resolveConfig().gatewayBase);

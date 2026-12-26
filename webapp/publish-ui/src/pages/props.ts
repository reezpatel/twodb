export interface SiteScreenProps {
  siteQuery: import("@tanstack/react-query").UseQueryResult<import("../types.ts").SiteDetails, Error>;
  ref: import("../types.ts").SiteRef;
  sitePath: (path?: string) => string;
}

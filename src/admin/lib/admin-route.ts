export const canonicalAdminPath = "/b2b/documents";
export function legacyAdminLocation(location: { pathname: string; search: string; hash: string }) {
 const suffix = location.pathname.replace(/^\/documents(?=\/|$)/, "");
 return canonicalAdminPath + suffix + location.search + location.hash;
}

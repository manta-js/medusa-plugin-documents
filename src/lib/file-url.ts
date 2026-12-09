/** Validate provider-supplied links without rewriting paths or removing signatures. */
export function nativeFileUrl(value: unknown, publicOnly = false): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    if (publicOnly && [...parsed.searchParams.keys()].some((key) => /^(?:x-amz-|x-goog-|signature$|sig$|awsaccesskeyid$|expires$)/i.test(key))) return null;
    return value;
  } catch {
    return null;
  }
}

/** Expiry is advisory metadata from the native signer, never a requested TTL. */
export function nativeFileUrlExpiry(value: string): string | null {
  const query = new URL(value).searchParams;
  const timestamp = query.get("X-Amz-Date");
  const ttl = query.get("X-Amz-Expires");
  if (!timestamp || !/^\d{8}T\d{6}Z$/.test(timestamp) || !ttl || !/^\d+$/.test(ttl)) return null;
  const iso = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(9, 11)}:${timestamp.slice(11, 13)}:${timestamp.slice(13, 15)}.000Z`;
  const start = Date.parse(iso);
  const end = start + Number(ttl) * 1000;
  if (!Number.isFinite(start) || new Date(start).toISOString() !== iso || !Number.isFinite(end) || Math.abs(end) > 8640000000000000) return null;
  return new Date(end).toISOString();
}

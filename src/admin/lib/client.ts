import Medusa from "@medusajs/js-sdk";

// The Admin bundler supplies these same settings to the native dashboard client.
declare const __BACKEND_URL__: string | undefined;
declare const __AUTH_TYPE__: "session" | "jwt" | undefined;
declare const __JWT_TOKEN_STORAGE_KEY__: string | undefined;

export const documentsSdk = new Medusa({
  baseUrl: (typeof __BACKEND_URL__ === "undefined" ? undefined : __BACKEND_URL__) ?? "/",
  auth: {
    type: (typeof __AUTH_TYPE__ === "undefined" ? undefined : __AUTH_TYPE__) ?? "session",
    jwtTokenStorageKey: (typeof __JWT_TOKEN_STORAGE_KEY__ === "undefined" ? undefined : __JWT_TOKEN_STORAGE_KEY__) || undefined,
  },
});

export function documentRequest<T>(path: string, method: "GET" | "POST" = "GET", body?: Record<string, unknown>): Promise<T> {
  return documentsSdk.client.fetch<T>(path, {
    method,
    ...(method === "POST" ? { body: body ?? {} } : {}),
  });
}

/** A raw response preserves file bytes while the SDK supplies native authentication. */
export async function documentDownload(path: string): Promise<Blob> {
  const response = await documentsSdk.client.fetch<Response>(path, {
    headers: { accept: "application/octet-stream" },
  });
  return response.blob();
}

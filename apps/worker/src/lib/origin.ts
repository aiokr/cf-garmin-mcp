import { ServiceError } from "./errors.ts";

// Use the URL supplied by the Worker runtime, never Origin or forwarding headers.
// Cloudflare routes public requests to the domains bound to this Worker.
export function applicationOrigin(requestUrl: string): string {
  const url = new URL(requestUrl);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username ||
    url.password
  )
    throw new ServiceError("ORIGIN_REJECTED", 403);
  return url.origin;
}

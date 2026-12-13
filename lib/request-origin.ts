import type { NextRequest } from "next/server";

export function requestOrigin(request: NextRequest) {
  const host = request.headers.get("host");
  const protocol = request.nextUrl.protocol;
  // Next's local server can normalize request.url to localhost. Use the
  // incoming host to keep OAuth and its cookie on the same browser origin.
  if (host && /^(?:[a-z\d.-]+|\[[a-f\d:]+\])(?::\d+)?$/i.test(host)) {
    const origin = URL.parse(protocol + "//" + host);
    if (origin) return origin.origin;
  }
  return request.nextUrl.origin;
}

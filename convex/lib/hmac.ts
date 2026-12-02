// HMAC-SHA256 signing shared by outbound webhooks and inbound HTTP endpoints.
// Signed string: `${timestamp}.${METHOD}.${path}.${body}` so a signature cannot be
// replayed against another endpoint or after the tolerance window.

const encoder = new TextEncoder();
export const MAX_SKEW_MS = 5 * 60 * 1000;

function secret(): string {
  const s = process.env.N8N_SHARED_SECRET;
  if (!s || s.length < 32) throw new Error("N8N_SHARED_SECRET is missing or too short");
  return s;
}

function toHex(buf: ArrayBuffer) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function canonical(timestamp: string, method: string, path: string, body: string) {
  return `${timestamp}.${method.toUpperCase()}.${path}.${body}`;
}

export async function sign(message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Verifies an inbound request. Returns the raw body when valid, null otherwise. */
export async function verifyRequest(request: Request): Promise<string | null> {
  const timestamp = request.headers.get("x-lendloop-timestamp") ?? "";
  const signature = request.headers.get("x-lendloop-signature") ?? "";
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return null;
  const body = await request.text();
  const path = new URL(request.url).pathname;
  const expected = await sign(canonical(timestamp, request.method, path, body));
  return timingSafeEqual(expected, signature) ? body : null;
}

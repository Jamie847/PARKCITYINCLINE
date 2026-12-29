import { isIP } from "node:net";

/**
 * The visitor's address, or null when it is not known. Render's edge writes
 * CF-Connecting-IP itself. X-Forwarded-For is not used: a visitor can choose
 * its first value, and its last ones are proxies that everyone shares.
 */
export function clientAddress(headers: Headers) {
  const ip = (headers.get("cf-connecting-ip") ?? "")
    .trim()
    .replace(/^::ffff:(?=\d+\.)/i, "");
  const family = isIP(ip);
  if (!family) return null;
  return family === 4 ? ip : ipv6Network(ip);
}

// One home or phone holds a whole /64, so that is what counts as one visitor.
function ipv6Network(ip: string) {
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array(Math.max(0, gap)).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":")}::/64`;
}

/** Reads a JSON body and stops as soon as it is longer than maxBytes. */
export async function readJson(
  request: Request,
  maxBytes: number,
): Promise<{ tooLarge: boolean; data: unknown }> {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return { tooLarge: true, data: null };
  }

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = request.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { tooLarge: true, data: null };
      }
      chunks.push(value);
    }
    return {
      tooLarge: false,
      data: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    };
  } catch {
    return { tooLarge: false, data: null };
  }
}

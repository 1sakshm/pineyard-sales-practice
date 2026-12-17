import { z } from 'zod';

/**
 * Whether a URL a customer typed may be handed to the voice platform to fetch.
 *
 * Two surfaces take one: a function's endpoint (`functions.routes.ts`), which
 * the platform calls during a live call, and a knowledge-base link
 * (`agent-documents.routes.ts`), which it crawls. Either way **the platform
 * does the fetching**, from inside its own network, so an address that is
 * internal to it — the cloud metadata service at 169.254.169.254, a
 * localhost admin port, a private-range database — is an SSRF against the
 * supplier, made with our partner key. One validator, so the two surfaces
 * cannot come to disagree about what is internal.
 *
 * **Literal checks only, deliberately no DNS.** This service is not the one
 * that connects, so a resolution here would answer for a different resolver
 * at a different instant and prove nothing about what the platform reaches;
 * a name that resolves to a private address (or rebinds to one) is the
 * platform's to refuse at connect time. What this stops is every address
 * that is internal on its face, in every spelling the WHATWG parser accepts.
 *
 * Spellings are handled by parsing, never by pattern-matching the raw text:
 * `new URL` normalises `2130706433`, `0x7f.1`, `0177.0.0.1` and `127.1` all
 * to `127.0.0.1`, and IPv6 to its compressed lowercase form, so the checks
 * below see one canonical host whatever the caller typed.
 */

/** IPv4 CIDRs that are never a public endpoint, as [network, prefix]. */
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, the metadata service
  ['172.16.0.0', 12], // private
  ['192.168.0.0', 16], // private
  ['224.0.0.0', 3], // multicast, reserved and broadcast
];

const BLOCKED_NAME_SUFFIXES = ['.localhost', '.local', '.internal'];

const DOTTED_QUAD = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function v4ToInt(address: string): number | null {
  const match = DOTTED_QUAD.exec(address);
  if (!match) return null;

  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet > 255)) return null;

  return ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
}

function isBlockedV4Int(value: number): boolean {
  return BLOCKED_V4.some(([network, prefix]) => {
    const base = v4ToInt(network) as number;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return ((value & mask) >>> 0) === ((base & mask) >>> 0);
  });
}

/** Eight 16-bit groups, or null for something that is not an IPv6 literal. */
function expandV6(address: string): number[] | null {
  let text = address;

  // An embedded dotted IPv4 tail (`::ffff:127.0.0.1`), rewritten as the two
  // hex groups it is. The URL serializer already writes it as hex; accepting
  // both costs nothing.
  const lastColon = text.lastIndexOf(':');
  const maybeV4 = text.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    const v4 = v4ToInt(maybeV4);
    if (v4 === null) return null;
    text = `${text.slice(0, lastColon + 1)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;

  const parse = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };

  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  if (head === null || rest === null) return null;

  const explicit = head.length + rest.length;
  if (halves.length === 1) return explicit === 8 ? head : null;
  if (explicit > 7) return null;

  return [...head, ...new Array<number>(8 - explicit).fill(0), ...rest];
}

function isBlockedV6(groups: number[]): boolean {
  const [first] = groups;
  const leadingZero = (count: number) => groups.slice(0, count).every((g) => g === 0);

  // :: (unspecified) and ::1 (loopback).
  if (leadingZero(7) && (groups[7] === 0 || groups[7] === 1)) return true;
  // fc00::/7, unique local.
  if ((first & 0xfe00) === 0xfc00) return true;
  // fe80::/10, link-local.
  if ((first & 0xffc0) === 0xfe80) return true;

  // An IPv4 address wearing IPv6: mapped (::ffff:a.b.c.d) and the deprecated
  // compatible form (::a.b.c.d). Both reach the IPv4 host, so both answer to
  // the IPv4 list.
  const mapped = leadingZero(5) && groups[5] === 0xffff;
  const compatible = leadingZero(6);
  if (mapped || compatible) {
    return isBlockedV4Int(((groups[6] << 16) | groups[7]) >>> 0);
  }

  return false;
}

/**
 * Why `raw` may not be fetched, as one sentence for the caller — or null when
 * it is a public http(s) URL on its face.
 */
export function publicUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'url must be a valid http:// or https:// address.';
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'url must start with http:// or https://.';
  }

  if (url.username !== '' || url.password !== '') {
    return 'url must not contain a username or password. Send credentials as a header instead.';
  }

  const internal =
    'url must be a public address. Local, private and internal addresses cannot be reached ' +
    'by the voice platform.';

  // Lowercased by the parser. A trailing dot is the same name to a resolver.
  const host = url.hostname.replace(/\.+$/, '');

  if (host === '') return 'url must name a host.';

  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = expandV6(host.slice(1, -1));
    // The parser accepted it, so an expansion failure is a gap here, not a
    // public address: refuse rather than let it through.
    if (groups === null || isBlockedV6(groups)) return internal;
    return null;
  }

  const v4 = v4ToInt(host);
  if (v4 !== null) return isBlockedV4Int(v4) ? internal : null;

  if (host === 'localhost' || BLOCKED_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return internal;
  }

  return null;
}

/** The zod field both routes use: trimmed, bounded, and public. A failure is
 *  the usual 400 `VALIDATION_ERROR` through `parseBody`. */
export function publicHttpUrl(max = 2_000) {
  return z
    .string()
    .trim()
    .max(max)
    .superRefine((value, ctx) => {
      const problem = publicUrlProblem(value);
      if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
    });
}

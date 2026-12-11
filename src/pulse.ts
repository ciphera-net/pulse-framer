// Pure logic for the Pulse Framer plugin: what tag to write, and how to read
// back what is installed. No Framer API here, so all of it is unit-tested.
import type { CustomCode, CustomCodeLocation } from "@framer/plugin"

export const SCRIPT_URL = "https://js.ciphera.net/script.js"
export const DASHBOARD_URL = "https://pulse.ciphera.net/"
/** What Pulse collects and never touches, linked from the install form (Framer asks how users are informed). */
export const PRIVACY_URL = "https://docs.ciphera.net/pulse/privacy"

/** Where the tag goes. Pulse's Framer guide says head; `defer` makes the
 *  exact position irrelevant to correctness, and end-of-head keeps it clear of
 *  anything a user placed at the start. */
export const LOCATION: CustomCodeLocation = "headEnd"

const LOCATIONS: CustomCodeLocation[] = ["headStart", "headEnd", "bodyStart", "bodyEnd"]

/** A registrable hostname: labels of letters, digits and hyphens, at least one
 *  dot, a letter-only TLD. Deliberately strict — the value lands inside an
 *  HTML attribute, and this shape cannot carry a quote, a space or a bracket. */
const DOMAIN_RE = /^(?=.{1,253}$)(?!-)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}$/

/** Lower-case, drop a scheme, path, port and trailing dot. Keeps `www.` —
 *  the Pulse site may be registered either way and the user can edit it. */
export function normalizeDomain(input: string): string {
  let s = input.trim().toLowerCase()
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
  s = s.split("/")[0].split("?")[0].split("#")[0]
  s = s.split(":")[0]
  s = s.replace(/\.$/, "")
  return s
}

export function isValidDomain(domain: string): boolean {
  return DOMAIN_RE.test(domain)
}

/** Lower-case, trim, and drop ONE trailing slash. Nothing else is cut: a path, a query or a fragment stays in the
 *  value so that `isValidServer` refuses it, rather than quietly sending events somewhere the user did not write.
 *  The same grammar as `pulse-astro`'s `normalizeServer`; keep the two in step. */
export function normalizeServer(input: string): string {
  return input.trim().toLowerCase().replace(/\/$/, "")
}

/** An https origin and nothing else: `https://`, a hostname of the same grammar as `isValidDomain`, an optional port
 *  from 1 to 65535. No path, no query, no fragment, no user name, so the value cannot carry a quote, a space or a
 *  bracket into the tag. */
export function isValidServer(server: string): boolean {
  const m = /^https:\/\/([^/?#:@\s]+)(?::([0-9]+))?$/.exec(server)
  if (!m || !isValidDomain(m[1])) return false
  if (m[2] === undefined) return true
  return /^[1-9][0-9]{0,4}$/.test(m[2]) && Number(m[2]) <= 65535
}

/** What the panel shows under the Self-hosted server field when the value cannot be used. */
export const SERVER_ERROR = "Enter your server's https address with no path, such as https://analytics.example.com."

export type ServerCheck = { ok: true; server: string | null } | { ok: false; message: string }

/** The Self-hosted server field: empty means Pulse Cloud (`server: null`), an https origin is used as typed (case,
 *  surrounding spaces and one trailing slash normalised), and anything else is an error to show. Never a silent fall
 *  back to Pulse Cloud, which would send the site's visits to a service its owner chose not to use. */
export function checkServer(input: string): ServerCheck {
  const server = normalizeServer(input)
  if (server === "") return { ok: true, server: null }
  return isValidServer(server) ? { ok: true, server } : { ok: false, message: SERVER_ERROR }
}

/** Exactly the tag Pulse's install panel emits. The core script loads the interactions script by itself when
 *  the site's settings in Pulse switch clicks, copies and form submits on, so there is only ever one tag.
 *  With a self-hosted server, the script loads from `<server>/script.js` and `data-api` names the server; without
 *  one, the tag is byte for byte the one 1.1.0 wrote. */
export function buildCustomCode(domain: string, server: string | null = null): string {
  if (!isValidDomain(domain)) throw new Error(`not a valid domain: ${domain}`)
  if (server === null) return `<script defer data-domain="${domain}" src="${SCRIPT_URL}"></script>`
  if (!isValidServer(server)) throw new Error(`not a valid server: ${server}`)
  return `<script defer data-domain="${domain}" data-api="${server}" src="${server}/script.js"></script>`
}

export interface PulseInstall {
  domain: string
  /** The self-hosted server the tag loads from and sends to, or null for Pulse Cloud. */
  server: string | null
  location: CustomCodeLocation
  /** The user switched the snippet off in Site Settings → Custom Code. A
   *  plugin cannot switch it back on; only the user can. */
  disabled: boolean
}

/** Every external script tag with an empty body. Inline scripts never match, so they are never touched. */
const SCRIPT_TAG_RE = /<script\b[^>]*>\s*<\/script>/gi
const SRC_ATTR_RE = /\bsrc=["']([^"']*)["']/i
const API_ATTR_RE = /\bdata-api=["']([^"']*)["']/i
const DOMAIN_ATTR_RE = /\bdata-domain=["']([^"']*)["']/i
/** The second tag that plugin versions before 1.1.0 wrote. It is never written now, and stripped on every save. */
const COMPANION_SRC = "https://js.ciphera.net/script.interactions.js"

/** Whose tag this is: Pulse Cloud's (`server: null`), a self-hosted Pulse server's, or not Pulse's at all
 *  (undefined). A self-hosted tag is recognised by its shape, `src="<origin>/script.js"` with `data-api="<origin>"`,
 *  so another tool's `/script.js` tag (which carries no matching `data-api`) is never taken for Pulse's. */
function pulseTagServer(tag: string): string | null | undefined {
  const src = tag.match(SRC_ATTR_RE)?.[1]
  if (src === undefined) return undefined
  if (src.toLowerCase() === SCRIPT_URL) return null
  const origin = /^(https:\/\/[^/?#]+)\/script\.js$/i.exec(src)?.[1]
  const api = tag.match(API_ATTR_RE)?.[1]
  if (origin === undefined || api === undefined) return undefined
  const server = normalizeServer(origin)
  return isValidServer(server) && normalizeServer(api) === server ? server : undefined
}

/** Find a Pulse install anywhere in the site's custom code — including one a
 *  user pasted by hand into a different location. */
export function findPulseInstall(code: CustomCode | null | undefined): PulseInstall | null {
  if (!code) return null
  for (const location of LOCATIONS) {
    const entry = code[location]
    if (!entry?.html) continue
    for (const tag of entry.html.match(SCRIPT_TAG_RE) ?? []) {
      const server = pulseTagServer(tag)
      if (server === undefined) continue
      const domain = tag.match(DOMAIN_ATTR_RE)?.[1] ?? ""
      return { domain, server, location, disabled: entry.disabled }
    }
  }
  return null
}

/** Remove every Pulse tag from a custom-code block and leave the rest of the
 *  user's code exactly as it was. Returns null when nothing is left, which is
 *  what `setCustomCode` takes to clear a location. */
export function stripPulse(html: string | null | undefined): string | null {
  if (!html) return null
  const rest = html
    .replace(SCRIPT_TAG_RE, (tag) =>
      pulseTagServer(tag) !== undefined || tag.match(SRC_ATTR_RE)?.[1]?.toLowerCase() === COMPANION_SRC ? "" : tag,
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  return rest.length ? rest : null
}

/** The user's existing code in a location, with Pulse's tags replaced by the
 *  given ones — never wiping code that is not ours. */
export function withPulse(existingHtml: string | null | undefined, pulseTags: string): string {
  const rest = stripPulse(existingHtml)
  return rest ? `${rest}\n${pulseTags}` : pulseTags
}

import { describe, expect, it } from "vitest"
import type { CustomCode } from "@framer/plugin"
import {
  SERVER_ERROR,
  buildCustomCode,
  checkServer,
  findPulseInstall,
  isValidDomain,
  isValidServer,
  normalizeDomain,
  normalizeServer,
  stripPulse,
  withPulse,
} from "./pulse"

const empty = (): CustomCode => ({
  headStart: { html: null, disabled: false },
  headEnd: { html: null, disabled: false },
  bodyStart: { html: null, disabled: false },
  bodyEnd: { html: null, disabled: false },
})

describe("normalizeDomain / isValidDomain", () => {
  it("strips scheme, path, port and case", () => {
    expect(normalizeDomain(" HTTPS://Example.COM:443/path?x#y ")).toBe("example.com")
    expect(normalizeDomain("example.com.")).toBe("example.com")
  })
  it("keeps www — the Pulse site may be registered with it", () => {
    expect(normalizeDomain("www.example.com")).toBe("www.example.com")
  })
  it("accepts real hostnames and rejects attribute-breaking input", () => {
    expect(isValidDomain("example.com")).toBe(true)
    expect(isValidDomain("shop.example.co.uk")).toBe(true)
    expect(isValidDomain("xn--bcher-kva.example")).toBe(true)
    expect(isValidDomain("")).toBe(false)
    expect(isValidDomain("localhost")).toBe(false)
    expect(isValidDomain('a.com" onload="x')).toBe(false)
    expect(isValidDomain("a b.com")).toBe(false)
    expect(isValidDomain("-a.com")).toBe(false)
  })
})

describe("buildCustomCode", () => {
  it("is exactly the Pulse tag", () => {
    expect(buildCustomCode("example.com")).toBe(
      '<script defer data-domain="example.com" src="https://js.ciphera.net/script.js"></script>',
    )
  })
  it("is one tag, with no interactions script and no flag attributes", () => {
    const html = buildCustomCode("example.com")
    expect(html.split("\n")).toHaveLength(1)
    expect(html).not.toContain("script.interactions.js")
    expect(html).not.toMatch(/data-(no-|ignore-)/)
  })
  it("refuses a domain that could break the attribute", () => {
    expect(() => buildCustomCode('x.com"><script>')).toThrow()
  })
})

describe("findPulseInstall", () => {
  it("finds the plugin's own install", () => {
    const code = empty()
    code.headEnd.html = buildCustomCode("example.com")
    expect(findPulseInstall(code)).toEqual({ domain: "example.com", server: null, location: "headEnd", disabled: false })
  })
  it("finds a hand-pasted tag in another location, and reports disabled", () => {
    const code = empty()
    code.bodyEnd = { html: "<script defer data-domain='hand.example' src='https://js.ciphera.net/script.js'></script>", disabled: true }
    expect(findPulseInstall(code)).toEqual({ domain: "hand.example", server: null, location: "bodyEnd", disabled: true })
  })
  it("is null when there is no Pulse tag, even with other custom code present", () => {
    const code = empty()
    code.headEnd.html = "<meta name=\"x\" content=\"y\">"
    expect(findPulseInstall(code)).toBeNull()
    expect(findPulseInstall(null)).toBeNull()
  })
})

describe("stripPulse / withPulse — never touch code that is not ours", () => {
  const theirs = '<link rel="preconnect" href="https://fonts.gstatic.com">'
  it("removes only Pulse's tags", () => {
    const html = `${theirs}\n${buildCustomCode("example.com")}`
    expect(stripPulse(html)).toBe(theirs)
  })
  it("returns null when nothing is left, which clears the location", () => {
    expect(stripPulse(buildCustomCode("example.com"))).toBeNull()
    expect(stripPulse(null)).toBeNull()
    expect(stripPulse("   \n ")).toBeNull()
  })
  it("replaces an old Pulse install and keeps the rest", () => {
    const before = `${theirs}\n${buildCustomCode("old.example")}`
    const after = withPulse(before, buildCustomCode("new.example"))
    expect(after.startsWith(theirs)).toBe(true)
    expect(after).toContain('data-domain="new.example"')
    expect(after).not.toContain("old.example")
    expect(after.match(/script\.js/g)).toHaveLength(1)
  })
  const legacy = (domain: string) =>
    `<script defer data-domain="${domain}" src="https://js.ciphera.net/script.js"></script>\n<script defer src="https://js.ciphera.net/script.interactions.js"></script>`
  it("removes the interactions tag that versions before 1.1.0 wrote", () => {
    expect(stripPulse(`${theirs}\n${legacy("example.com")}`)).toBe(theirs)
    expect(stripPulse(legacy("example.com"))).toBeNull()
  })
  it("saving over an older install leaves exactly one tag and no interactions script", () => {
    const after = withPulse(`${theirs}\n${legacy("example.com")}`, buildCustomCode("example.com"))
    expect(after).not.toContain("script.interactions.js")
    expect(after.match(/<script/g)).toHaveLength(1)
    expect(after.startsWith(theirs)).toBe(true)
  })
  it("installs cleanly into an empty location", () => {
    expect(withPulse(null, "X")).toBe("X")
  })
})

describe("the Self-hosted server field", () => {
  it("normalises case, spaces and one trailing slash, and nothing else", () => {
    expect(normalizeServer("  HTTPS://Analytics.Example.com/  ")).toBe("https://analytics.example.com")
    expect(normalizeServer("https://analytics.example.com//")).toBe("https://analytics.example.com/")
  })
  it("accepts an https origin with an optional port, and refuses everything else", () => {
    for (const ok of ["https://analytics.example.com", "https://pulse.example.co.uk:8443"]) {
      expect(isValidServer(ok), ok).toBe(true)
    }
    for (const bad of [
      "http://analytics.example.com",
      "analytics.example.com",
      "https://analytics.example.com/pulse",
      "https://analytics.example.com?x=1",
      "https://analytics.example.com#x",
      "https://user@analytics.example.com",
      "https://analytics.example.com:0",
      "https://analytics.example.com:65536",
      'https://a.com" onload="x',
    ]) {
      expect(isValidServer(bad), bad).toBe(false)
    }
  })
  it("reads empty as Pulse Cloud, a valid address as the server, and anything else as an error to show", () => {
    expect(checkServer("")).toEqual({ ok: true, server: null })
    expect(checkServer("   ")).toEqual({ ok: true, server: null })
    expect(checkServer("https://analytics.example.com/")).toEqual({ ok: true, server: "https://analytics.example.com" })
    expect(checkServer("https://analytics.example.com/pulse")).toEqual({ ok: false, message: SERVER_ERROR })
    expect(SERVER_ERROR).toBe("Enter your server's https address with no path, such as https://analytics.example.com.")
  })
})

describe("buildCustomCode with and without a self-hosted server", () => {
  it("is byte for byte the 1.1.0 tag when there is no server", () => {
    expect(buildCustomCode("example.com", null)).toBe(
      '<script defer data-domain="example.com" src="https://js.ciphera.net/script.js"></script>',
    )
    expect(buildCustomCode("example.com")).toBe(buildCustomCode("example.com", null))
  })
  it("loads the script from the server and sends events to it", () => {
    expect(buildCustomCode("example.com", "https://analytics.example.com")).toBe(
      '<script defer data-domain="example.com" data-api="https://analytics.example.com" src="https://analytics.example.com/script.js"></script>',
    )
  })
  it("refuses a server that could break the tag", () => {
    expect(() => buildCustomCode("example.com", 'https://a.com"><script>')).toThrow()
  })
})

describe("a self-hosted install in the site's custom code", () => {
  const theirs = '<link rel="preconnect" href="https://fonts.gstatic.com">'
  const selfHosted = buildCustomCode("example.com", "https://analytics.example.com")
  // Other tools' tags that also end in /script.js: none of them carries data-api naming its own origin.
  const umami = '<script defer src="https://umami.example.com/script.js" data-website-id="abc"></script>'
  const plausible = '<script defer data-domain="example.com" src="https://plausible.example.com/js/script.js"></script>'
  const mismatched = '<script defer data-api="https://other.example.com" src="https://analytics.example.com/script.js"></script>'

  it("is found, with its server", () => {
    const code = empty()
    code.headEnd.html = `${theirs}\n${selfHosted}`
    expect(findPulseInstall(code)).toEqual({
      domain: "example.com",
      server: "https://analytics.example.com",
      location: "headEnd",
      disabled: false,
    })
  })
  it("is found when pasted by hand in the order a Community Edition server shows it", () => {
    const code = empty()
    code.bodyEnd.html =
      "<script defer data-domain='hand.example' data-api='https://analytics.example.com' src='https://analytics.example.com/script.js'></script>"
    expect(findPulseInstall(code)?.server).toBe("https://analytics.example.com")
  })
  it("never takes another tool's /script.js tag for Pulse", () => {
    const code = empty()
    code.headEnd.html = `${umami}\n${plausible}\n${mismatched}`
    expect(findPulseInstall(code)).toBeNull()
    expect(stripPulse(code.headEnd.html)).toBe(code.headEnd.html)
  })
  it("is removed by stripPulse, and the rest is kept", () => {
    expect(stripPulse(`${theirs}\n${umami}\n${selfHosted}`)).toBe(`${theirs}\n${umami}`)
  })
  it("moving from Pulse Cloud to a self-hosted server leaves exactly one tag, and moving back does too", () => {
    const cloud = buildCustomCode("example.com")
    const toSelfHosted = withPulse(`${theirs}\n${cloud}`, selfHosted)
    expect(toSelfHosted).toBe(`${theirs}\n${selfHosted}`)
    const backToCloud = withPulse(toSelfHosted, cloud)
    expect(backToCloud).toBe(`${theirs}\n${cloud}`)
  })
})

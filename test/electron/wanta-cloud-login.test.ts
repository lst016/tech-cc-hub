// Assertions copied from Wanta's browser-login.test.ts and connections/domain.test.ts.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  browserLoginUrl,
  extractOomolTokenFromCookies,
  normalizeLoginProfile,
  parseSigninCallback,
} from "../../src/electron/libs/wanta-cloud/browser-login.js"
import {
  createConnectorOAuthReturnUri,
  parseConnectionOAuthCallback,
} from "../../src/electron/libs/wanta-cloud/connection-domain.js"

test("browser login URL carries the OOMOL callback protocol to the launcher", () => {
  assert.equal(
    browserLoginUrl("oomol"),
    "https://console.oomol.com/launcher?protocol=oomol",
  )
})

test("sign-in callback accepts only the matching scheme and signin host", () => {
  assert.equal(parseSigninCallback("oomol://signin?authID=auth-1", "oomol"), "auth-1")
  assert.equal(parseSigninCallback("oomol://signin/?authID=auth-1", "oomol"), "auth-1")
  assert.equal(parseSigninCallback("oomol://other?authID=a", "oomol"), undefined)
  assert.equal(parseSigninCallback("oomol://signin/extra?authID=a", "oomol"), undefined)
  assert.equal(parseSigninCallback("tech-cc-hub://signin?authID=a", "oomol"), undefined)
  assert.equal(parseSigninCallback("oomol://signin", "oomol"), undefined)
  assert.equal(parseSigninCallback("not a url", "oomol"), undefined)
})

test("oomol-token is extracted without exposing unrelated cookies", () => {
  assert.equal(
    extractOomolTokenFromCookies(["foo=bar; Path=/", "oomol-token=session-token; HttpOnly; Secure"]),
    "session-token",
  )
  assert.equal(extractOomolTokenFromCookies(["foo=bar"]), undefined)
})

test("profile normalization keeps the Wanta account fields", () => {
  assert.deepEqual(normalizeLoginProfile({
    uid: "user-1",
    nickname: "Alice",
    email: "alice@example.com",
    avatar_url: "https://example.com/avatar.png",
  }), {
    id: "user-1",
    name: "Alice",
    email: "alice@example.com",
    avatarUrl: "https://example.com/avatar.png",
  })
})

test("connector OAuth return URI and desktop callback match Wanta", () => {
  assert.equal(
    createConnectorOAuthReturnUri("https://console.oomol.com", "oomol"),
    "https://console.oomol.com/app-connections/callback?protocol=oomol",
  )
  assert.deepEqual(
    parseConnectionOAuthCallback(
      "oomol://connections/oauth-callback?service=figma&status=success",
      "oomol",
    ),
    { service: "figma", status: "success" },
  )
  assert.equal(
    parseConnectionOAuthCallback(
      "oomol://connections/oauth-callback?service=figma&status=error",
      "oomol",
    ),
    undefined,
  )
})

test("packaged Windows and Electron builder register the actual oomol callback", () => {
  const builder = JSON.parse(readFileSync("electron-builder.json", "utf8")) as {
    protocols?: Array<{ schemes?: string[] }>
  }
  const installer = readFileSync("build/installer.nsh", "utf8")
  assert.ok(builder.protocols?.some((entry) => entry.schemes?.includes("oomol")))
  assert.match(installer, /Software\\Classes\\oomol" "URL Protocol" ""/)
  assert.match(installer, /Software\\Classes\\oomol\\shell\\open\\command/)
  assert.match(installer, /DeleteRegKey SHELL_CONTEXT "Software\\Classes\\oomol"/)
})

test("dev protocol registration preserves the active user-data directory", () => {
  const protocol = readFileSync("src/electron/libs/wanta-cloud/protocol.ts", "utf8")
  assert.match(protocol, /`--user-data-dir=\$\{app\.getPath\("userData"\)\}`/)
})

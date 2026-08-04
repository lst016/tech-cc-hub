// Request behavior copied from Wanta's connections-client.test.ts.
import test from "node:test"
import assert from "node:assert/strict"
import {
  connectWantaProvider,
  getWantaConnectionCatalog,
} from "../../src/ui/lib/wanta-cloud-connections.js"

test("the public Wanta provider catalog remains visible when team apps are forbidden", async () => {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; headers: Headers }> = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    requests.push({ url, headers })
    if (url.endsWith("/v1/apps")) {
      return new Response(JSON.stringify({ message: "Forbidden" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      })
    }
    if (url.endsWith("/v1/providers")) {
      return Response.json({
        data: [{ service: "figma", displayName: "Figma", authTypes: ["oauth2"] }],
      })
    }
    return new Response(null, { status: 404 })
  }

  try {
    const catalog = await getWantaConnectionCatalog("acme-corp")
    assert.equal(catalog.appsStatus, "forbidden")
    assert.equal(catalog.providers.length, 1)
    assert.equal(catalog.providers[0]?.service, "figma")
    const appsRequest = requests.find((request) => request.url.endsWith("/v1/apps"))
    const providersRequest = requests.find((request) => request.url.endsWith("/v1/providers"))
    assert.equal(appsRequest?.headers.get("x-oo-organization-name"), "acme-corp")
    assert.equal(providersRequest?.headers.has("x-oo-organization-name"), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("Wanta OAuth connect uses the console callback and the team workspace header", async () => {
  const originalFetch = globalThis.fetch
  let request: { url: string; init?: RequestInit } | undefined
  globalThis.fetch = async (input, init) => {
    request = { url: String(input), init }
    return Response.json({ data: { authorizationUrl: "https://www.figma.com/oauth" } })
  }

  try {
    const result = await connectWantaProvider({
      teamName: "acme-corp",
      service: "figma",
      authType: "oauth2",
    })
    assert.equal(result.authorizationUrl, "https://www.figma.com/oauth")
    assert.equal(request?.url, "https://connector.oomol.com/v1/apps/figma/connect")
    assert.equal(request?.init?.method, "POST")
    assert.equal(new Headers(request?.init?.headers).get("x-oo-organization-name"), "acme-corp")
    const body = JSON.parse(String(request?.init?.body)) as { returnUri?: string }
    assert.equal(body.returnUri, "https://console.oomol.com/app-connections/callback?protocol=oomol")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("Wanta federated connect preserves the official internal OIDC contract", async () => {
  const originalFetch = globalThis.fetch
  let request: { url: string; init?: RequestInit } | undefined
  globalThis.fetch = async (input, init) => {
    request = { url: String(input), init }
    return Response.json({ data: {} })
  }

  try {
    await connectWantaProvider({
      teamName: "acme-corp",
      service: "aws_sts",
      authType: "federated",
      values: { roleArn: "arn:aws:iam::123:role/example" },
    })
    assert.equal(request?.url, "https://connector.oomol.com/v1/apps/aws_sts/connect/federated")
    assert.deepEqual(JSON.parse(String(request?.init?.body)), {
      subjectTokenSource: "internal_oidc",
      target: "aws_oidc",
      config: { roleArn: "arn:aws:iam::123:role/example" },
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

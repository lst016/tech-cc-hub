// Copied from Wanta's electron/net/oomol-cors.ts. This lets the renderer call
// OOMOL services with the HttpOnly session cookie without exposing the token.
import type { Session } from "electron"

import { session as electronSession } from "electron"
import { ooEndpoint } from "./domain.js"

const allowMethods = "GET,POST,PUT,PATCH,DELETE,OPTIONS"
const defaultAllowHeaders =
  "authorization,content-type,accept,if-none-match,if-modified-since,x-oo-organization-name,x-api-request-id"
const maxAgeSeconds = "600"

export interface OomolCorsOverrideInput {
  method: string
  origin: string | undefined
  requestedHeaders: string | undefined
  responseHeaders: Record<string, string[]>
}

export interface OomolCorsOverrideResult {
  responseHeaders: Record<string, string[]>
  statusLine?: string
}

function withoutCorsHeaders(headers: Record<string, string[]>): Record<string, string[]> {
  const next: Record<string, string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (!name.toLowerCase().startsWith("access-control-")) next[name] = value
  }
  return next
}

function mergedVary(headers: Record<string, string[]>): string[] {
  const existing = Object.entries(headers).find(([name]) => name.toLowerCase() === "vary")
  const tokens = new Set(
    (existing?.[1] ?? []).flatMap((value) => value.split(",")).map((token) => token.trim()).filter(Boolean),
  )
  tokens.add("Origin")
  return [[...tokens].join(", ")]
}

function isAllowedRendererOrigin(origin: string): boolean {
  if (origin === "null" || origin === "file://") return true
  try {
    const url = new URL(origin)
    return (url.protocol === "http:" || url.protocol === "https:")
      && (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  } catch {
    return false
  }
}

export function applyOomolCors(input: OomolCorsOverrideInput): OomolCorsOverrideResult {
  const { method, origin, requestedHeaders } = input
  if (!origin || !isAllowedRendererOrigin(origin)) return { responseHeaders: input.responseHeaders }
  const responseHeaders = withoutCorsHeaders(input.responseHeaders)
  responseHeaders["Access-Control-Allow-Origin"] = [origin]
  responseHeaders["Access-Control-Allow-Credentials"] = ["true"]
  responseHeaders.Vary = mergedVary(input.responseHeaders)
  if (method.toUpperCase() === "OPTIONS") {
    responseHeaders["Access-Control-Allow-Methods"] = [allowMethods]
    responseHeaders["Access-Control-Allow-Headers"] = [requestedHeaders || defaultAllowHeaders]
    responseHeaders["Access-Control-Max-Age"] = [maxAgeSeconds]
    return { responseHeaders, statusLine: "HTTP/1.1 200 OK" }
  }
  return { responseHeaders }
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] : value
  }
  return undefined
}

export function installOomolCorsShim(targetSession: Session = electronSession.defaultSession): void {
  const filter = { urls: [`https://*.${ooEndpoint}/*`] }
  const originByRequestId = new Map<number, string>()
  const requestedHeadersByRequestId = new Map<number, string>()
  targetSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    const origin = headerValue(details.requestHeaders, "origin")
    if (origin) originByRequestId.set(details.id, origin)
    const requested = headerValue(details.requestHeaders, "access-control-request-headers")
    if (requested) requestedHeadersByRequestId.set(details.id, requested)
    callback({ requestHeaders: details.requestHeaders })
  })
  targetSession.webRequest.onHeadersReceived(filter, (details, callback) => {
    const origin = originByRequestId.get(details.id)
    originByRequestId.delete(details.id)
    const requestedHeaders = requestedHeadersByRequestId.get(details.id)
    requestedHeadersByRequestId.delete(details.id)
    const result = applyOomolCors({
      method: details.method,
      origin,
      requestedHeaders,
      responseHeaders: details.responseHeaders ?? {},
    })
    callback(result.statusLine
      ? { responseHeaders: result.responseHeaders, statusLine: result.statusLine }
      : { responseHeaders: result.responseHeaders })
  })
  const drop = (details: { id: number }) => {
    originByRequestId.delete(details.id)
    requestedHeadersByRequestId.delete(details.id)
  }
  targetSession.webRequest.onCompleted(filter, drop)
  targetSession.webRequest.onErrorOccurred(filter, drop)
}

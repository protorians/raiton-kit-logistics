import crypto from "node:crypto"
import type {Address} from "../types.ts"

const SECRET_KEY = /(secret|password|token|authorization|signing|credential|api[_-]?key)/i

/** Redact secrets recursively before an event, audit or log is written. */
export function sanitizeSecrets<T>(value: T, depth = 0): T {
  if (depth > 8) return undefined as T
  if (Array.isArray(value)) return value.map(item => sanitizeSecrets(item, depth + 1)) as unknown as T
  if (!value || typeof value !== "object") return value
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) {
      output[key] = "[redacted]"
    } else {
      output[key] = sanitizeSecrets(entry, depth + 1)
    }
  }
  return output as T
}

export function maskSecret(secret: string): string {
  const value = String(secret ?? "")
  if (!value) return ""
  const visible = Math.min(4, Math.floor(value.length / 4))
  const tail = visible > 0 ? value.slice(-visible) : ""
  return `${"*".repeat(Math.max(4, Math.min(8, value.length - visible)))}${tail}`
}

/** Mask an address for events, logs and notifications (PII minimisation). */
export function maskAddress(address: Address | undefined | null): Record<string, unknown> | null {
  if (!address) return null
  const line = String(address.line1 ?? "")
  const city = String(address.city ?? "")
  return {
    line1: line ? `${line.slice(0, 3)}***` : "",
    city: city ? `${city.slice(0, 2)}***` : "",
    postalCode: address.postalCode ? `${String(address.postalCode).slice(0, 2)}***` : "",
    country: address.country,
    contactName: address.contactName ? "***" : undefined,
    phone: address.phone ? "***" : undefined,
    email: address.email ? "***" : undefined,
  }
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex")
}

export function hmacSha256(secret: string, value: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("hex")
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => stableStringify(item)).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`
}

export function canonicalHash(value: unknown): string {
  return sha256(stableStringify(value))
}

/** Deterministic positive integer from a hash, used for test barcodes. */
export function digitsFromHash(hash: string, length = 12): string {
  let output = ""
  let index = 0
  while (output.length < length) {
    const byte = parseInt(hash.slice((index * 2) % (hash.length - 2), ((index * 2) % (hash.length - 2)) + 2), 16)
    output += String((Number.isFinite(byte) ? byte : 0) % 10)
    index += 1
  }
  return output
}

export function normalizeCode(value: unknown, field = "code"): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, "-")
}

export function isIsoDate(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false
  return Number.isFinite(Date.parse(value))
}

export function deepClone<T>(value: T): T {
  return structuredClone(value)
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

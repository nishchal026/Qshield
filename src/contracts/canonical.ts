import type { QuantumPassport } from './domain.js';

/**
 * RFC 8785 (JCS) style canonical JSON: object keys sorted by UTF-16 code units, no whitespace,
 * ECMAScript number serialization. Undefined object members are omitted. Non-finite numbers are rejected.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('non-finite number cannot be canonicalized');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
  }
  throw new TypeError(`unsupported type: ${typeof value}`);
}

/** Bytes a passport signer signs and a verifier checks: everything except signature and mutable revocation status. */
export function passportSigningInput(passport: QuantumPassport): string {
  const { signature: _signature, revocation: _revocation, ...signed } = passport;
  return canonicalize(signed);
}

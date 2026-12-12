import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AllSchemas, AssessmentRequestSchema, AssessmentResponseSchema, DomainSchemas, IntegrationSchemas,
  QuantumPassportSchema, buildJsonSchemas, canonicalize, passportSigningInput,
} from '../src/contracts/index.js';
import { fixture } from './helpers.js';

const fixtures = fixture('v1/contracts.json') as Record<string, unknown>;

describe('contract fixtures', () => {
  it('has a fixture for every published schema except API request/response', () => {
    expect(Object.keys(DomainSchemas)).toHaveLength(15);
    expect(Object.keys(IntegrationSchemas)).toHaveLength(10);
    const expected = Object.keys(AllSchemas).filter((n) => !(n in { AssessmentRequest: 1, AssessmentResponse: 1 })).sort();
    expect(Object.keys(fixtures).sort()).toEqual(expected);
  });

  it.each(Object.entries(fixtures))('%s fixture validates', (name, value) => {
    const result = AllSchemas[name]!.safeParse(value);
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it('legacy v0.2 fixtures still validate', () => {
    expect(AssessmentRequestSchema.safeParse(fixture('approved-request.json')).success).toBe(true);
    expect(AssessmentRequestSchema.safeParse(fixture('legacy-request.json')).success).toBe(true);
    expect(AssessmentResponseSchema.safeParse(fixture('expected-placeholder-response.json')).success).toBe(true);
    expect(AssessmentResponseSchema.safeParse(fixture('expected-assessment-response.json')).success).toBe(true);
  });

  it('published JSON Schema artifacts are up to date (run npm run contracts:generate)', () => {
    for (const [name, schema] of Object.entries(buildJsonSchemas())) {
      const file = readFileSync(join(import.meta.dirname, '..', 'contracts', 'v1', `${name}.schema.json`), 'utf8');
      expect(JSON.parse(file), name).toEqual(JSON.parse(JSON.stringify(schema)));
    }
  });
});

describe('passport canonical serialization', () => {
  const passport = QuantumPassportSchema.parse(fixtures.QuantumPassport);

  it('is key-order independent and excludes signature and revocation', () => {
    const reordered = Object.fromEntries(Object.entries(passport).reverse()) as typeof passport;
    expect(passportSigningInput(reordered)).toBe(passportSigningInput(passport));
    const revoked = { ...passport, revocation: { status: 'revoked' as const } };
    expect(passportSigningInput(revoked)).toBe(passportSigningInput(passport));
    expect(passportSigningInput(passport)).not.toContain('revocation');
  });

  it('matches JCS for a simple object', () => {
    expect(canonicalize({ b: 2, a: [true, null, 'x'], c: { z: 1, y: undefined } })).toBe('{"a":[true,null,"x"],"b":2,"c":{"z":1}}');
    expect(() => canonicalize({ n: Number.NaN })).toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import {
  AssessmentResultSchema, type AssessmentRecord, type EvidenceAssurance,
} from '../src/contracts/index.js';
import { MAX_TEXT, assessRecord, fitSentences, toAssessmentResult } from '../src/rules/assessRecord.js';
import { STANDARDS_STATUS_AS_OF, identifyAlgorithm, normalizeToken } from '../src/rules/crypto/catalog.js';
import { ASSESSMENT_RULESET, assessCryptography, type CryptoAssessment } from '../src/rules/crypto/engine.js';

const rec = (over: Partial<AssessmentRecord> & Pick<AssessmentRecord, 'algorithm'>): AssessmentRecord =>
  ({ record_id: 'r1', component_id: 'c1', ...over });
const assess = (over: Partial<AssessmentRecord> & Pick<AssessmentRecord, 'algorithm'>): CryptoAssessment =>
  assessCryptography(rec(over));
const cls = (over: Partial<AssessmentRecord> & Pick<AssessmentRecord, 'algorithm'>) => assess(over).classification;

describe('quantum-vulnerable public-key cryptography', () => {
  it.each([1024, 2048, 3072, 4096, 15360])('RSA-%i is vulnerable at every key size', (size) => {
    const a = assess({ algorithm: 'RSA', key_size_bits: size, purpose: 'key_exchange', evidence_assurance: 'used' });
    expect(a.status).toBe('assessed');
    expect(a.classification).toBe('vulnerable');
    expect(a.parameters.key_size_bits).toBe(size);
    expect(a.explanation.classification).toMatch(/integer factorisation/);
  });

  it('RSA below 2048 bits is classically weak and high priority even for signatures', () => {
    const a = assess({ algorithm: 'RSA', key_size_bits: 1024, purpose: 'digital_signature', evidence_assurance: 'used' });
    expect(a.priority).toBe('high');
    expect(a.recommended_action).toMatch(/below the 2048-bit classical minimum/);
  });

  it('RSA-2048 signature (non long-lived) is medium; code signing is high', () => {
    expect(assess({ algorithm: 'RSA', key_size_bits: 2048, purpose: 'digital_signature', evidence_assurance: 'used' }).priority).toBe('medium');
    expect(assess({ algorithm: 'RSA', key_size_bits: 2048, purpose: 'code_signing', evidence_assurance: 'used' }).priority).toBe('high');
  });

  it('RSA key establishment is high priority (harvest now, decrypt later)', () => {
    const a = assess({ algorithm: 'RSA-OAEP', key_size_bits: 3072, evidence_assurance: 'observed' });
    expect(a.priority).toBe('high');
    expect(a.recommended_action).toMatch(/ML-KEM \(FIPS 203\)/);
  });

  it('reads the key size from the identifier', () => {
    expect(assess({ algorithm: 'RSA-4096' }).parameters.key_size_bits).toBe(4096);
    expect(assess({ algorithm: 'rsa_2048' }).parameters.key_size_bits).toBe(2048);
  });

  it.each(['RSA-PSS', 'RSASSA-PSS', 'sha256WithRSAEncryption', 'SHA256withRSA', 'RS256', 'PS384', 'RSA-OAEP-256', 'RSA-KEM'])(
    'recognises RSA variant %s as vulnerable', (algorithm) => {
      expect(assess({ algorithm }).algorithm.family).toBe('RSA');
      expect(cls({ algorithm })).toBe('vulnerable');
    });

  it.each(['DH', 'DHE', 'FFDHE2048', 'ffdhe3072', 'DiffieHellman', 'MODP2048'])('Diffie-Hellman %s is vulnerable', (algorithm) => {
    const a = assess({ algorithm });
    expect(a.algorithm.family).toBe('DH');
    expect(a.classification).toBe('vulnerable');
    expect(a.explanation.classification).toMatch(/discrete logarithms/);
  });

  it('DH named group in the curve field supplies the modulus size', () => {
    const a = assess({ algorithm: 'DH', curve: 'ffdhe4096' });
    expect(a.parameters.key_size_bits).toBe(4096);
    expect(a.conflicts).toEqual([]);
  });

  it.each(['DSA', 'SHA256withDSA', 'ElGamal'])('%s is vulnerable', (algorithm) => {
    expect(cls({ algorithm })).toBe('vulnerable');
  });

  it.each([
    ['ECDSA', 'P-256'], ['ECDSA', 'secp384r1'], ['ECDSA', 'prime256v1'], ['ECDSA', 'P-521'], ['ECDSA', 'secp256k1'],
    ['ECDSA', 'brainpoolP256r1'], ['ECDH', 'X25519'], ['ECDH', 'P-384'], ['EdDSA', 'Ed25519'], ['EdDSA', 'Ed448'],
  ])('%s on recognised curve %s is vulnerable with the curve recorded', (algorithm, curve) => {
    const a = assess({ algorithm, curve });
    expect(a.classification).toBe('vulnerable');
    expect(a.parameters.curve_or_parameter_set).not.toBeNull();
    expect(a.conflicts).toEqual([]);
    expect(a.explanation.parameters.join(' ')).toMatch(/no elliptic curve resists Shor/);
  });

  it.each(['Ed25519', 'Ed448', 'X25519', 'X448', 'ES256', 'ES256K', 'ECDSA-P384', 'ecdsa-with-SHA256', 'SHA384withECDSA',
    'ECDHE', 'ECIES', 'EC', 'secp256r1'])('identifier %s is elliptic-curve and vulnerable', (algorithm) => {
    expect(cls({ algorithm })).toBe('vulnerable');
  });

  it('ECDSA without a curve is still vulnerable, with the curve reported missing', () => {
    const a = assess({ algorithm: 'ECDSA', evidence_assurance: 'used' });
    expect(a.classification).toBe('vulnerable');
    expect(a.missing).toContain('curve');
    expect(a.identification_confidence).toBe('medium');
    expect(a.priority).toBe('medium'); // signature-only algorithm: signature priority
    expect(a.missing).not.toContain('purpose');
  });

  it('a curve below 224 bits is classically weak', () => {
    expect(assess({ algorithm: 'ECDSA', curve: 'P-192', evidence_assurance: 'used' }).priority).toBe('high');
  });

  it('an unrecognised curve keeps the vulnerable classification and is reported', () => {
    const a = assess({ algorithm: 'ECDSA', curve: 'curve-unknown-1' });
    expect(a.classification).toBe('vulnerable');
    expect(a.missing).toContain('recognised curve');
  });
});

describe('symmetric cryptography', () => {
  it('AES-128 is transitional; AES-256 is post_quantum only as an API category, never described as PQC', () => {
    const a128 = assess({ algorithm: 'AES-128-GCM', evidence_assurance: 'observed' });
    const a256 = assess({ algorithm: 'AES-256-GCM', evidence_assurance: 'observed' });
    expect(a128.classification).toBe('transitional');
    expect(a128.priority).toBe('low');
    expect(a128.security_basis).toBe('classical_symmetric');
    expect(a256.classification).toBe('post_quantum');
    expect(a256.security_basis).toBe('classical_symmetric');
    expect(a256.explanation.classification).toMatch(/classical symmetric algorithm with sufficient quantum security strength, not a post-quantum \(PQC\) algorithm/);
    expect(a256.explanation.classification).not.toMatch(/standardised post-quantum/);
  });

  it('AES-192 is transitional', () => {
    expect(cls({ algorithm: 'AES', key_size_bits: 192 })).toBe('transitional');
  });

  it.each(['AES256', 'aes_256_cbc', 'TLS_AES_256_GCM_SHA384', 'ChaCha20-Poly1305', 'Camellia-256'])(
    '%s is post_quantum (256-bit symmetric)', (algorithm) => {
      expect(cls({ algorithm })).toBe('post_quantum');
    });

  it('AES without a key size is insufficient data, never post-quantum', () => {
    const a = assess({ algorithm: 'AES', evidence_assurance: 'observed' });
    expect(a.status).toBe('insufficient_data');
    expect(a.classification).toBeNull();
    expect(a.priority).toBeNull();
    expect(a.missing).toContain('key size');
  });

  it('AES with an invalid key size is not classified', () => {
    const a = assess({ algorithm: 'AES', key_size_bits: 512 });
    expect(a.classification).toBeNull();
    expect(a.conflicts[0]).toMatch(/not a valid AES key size/);
  });

  it('AES-XTS combined key length is halved', () => {
    expect(assess({ algorithm: 'AES-XTS', key_size_bits: 512 }).parameters.key_size_bits).toBe(256);
  });

  it('ECB mode raises priority and the action', () => {
    const a = assess({ algorithm: 'AES-256-ECB', evidence_assurance: 'used' });
    expect(a.classification).toBe('post_quantum');
    expect(a.priority).toBe('medium');
    expect(a.recommended_action).toMatch(/Replace ECB/);
  });

  it.each(['DES', '3DES', 'DESede', 'TripleDES', 'RC4'])('classically broken %s is vulnerable and high priority', (algorithm) => {
    const a = assess({ algorithm, evidence_assurance: 'capability' });
    expect(a.classification).toBe('vulnerable');
    expect(a.priority).toBe('high'); // capability does not lower: support alone enables downgrade
  });
});

describe('hashes and MACs', () => {
  it.each([['SHA-224', 'transitional'], ['SHA-256', 'transitional'], ['SHA-384', 'post_quantum'], ['SHA-512', 'post_quantum'],
    ['SHA-512-256', 'transitional'], ['SHA512_256', 'transitional']] as const)('SHA-2 %s -> %s', (algorithm, expected) => {
    const a = assess({ algorithm });
    expect(a.algorithm.family).toBe('SHA-2');
    expect(a.classification).toBe(expected);
  });

  it.each([['SHA3-256', 'transitional'], ['SHA3-384', 'post_quantum'], ['SHA3-512', 'post_quantum'],
    ['SHAKE128', 'transitional'], ['SHAKE256', 'post_quantum']] as const)('SHA-3 family %s -> %s', (algorithm, expected) => {
    expect(cls({ algorithm })).toBe(expected);
  });

  it('hashes are never classified vulnerable merely for being classical', () => {
    for (const algorithm of ['SHA-256', 'SHA-384', 'SHA3-256', 'SHAKE256']) {
      const a = assess({ algorithm });
      expect(a.classification).not.toBe('vulnerable');
      expect(a.explanation.classification).toMatch(/Shor's algorithm does not apply to hash functions/);
      expect(a.security_basis).toBe('classical_hash');
    }
  });

  it.each(['MD5', 'SHA-1', 'SHA1'])('classically broken hash %s is vulnerable', (algorithm) => {
    expect(cls({ algorithm })).toBe('vulnerable');
  });

  it('bare SHA-2 / SHA-3 need a digest length; key_size_bits is accepted as one', () => {
    expect(assess({ algorithm: 'SHA-2' }).status).toBe('insufficient_data');
    expect(assess({ algorithm: 'SHA3' }).missing).toContain('digest length');
    const a = assess({ algorithm: 'SHA3', key_size_bits: 512 });
    expect(a.classification).toBe('post_quantum');
    expect(a.algorithm.canonical).toBe('SHA3-512');
  });

  it('bare "SHA" is ambiguous and not classified', () => {
    const a = assess({ algorithm: 'SHA' });
    expect(a.classification).toBeNull();
    expect(a.status).toBe('insufficient_data');
  });

  it.each([['HMAC-SHA256', 'transitional'], ['HmacSHA384', 'post_quantum'], ['HS512', 'post_quantum'],
    ['HMAC-SHA1', 'transitional']] as const)('%s -> %s', (algorithm, expected) => {
    expect(cls({ algorithm })).toBe(expected);
  });

  it('HMAC with a short key is capped at transitional', () => {
    expect(cls({ algorithm: 'HMAC-SHA512', key_size_bits: 128 })).toBe('transitional');
  });

  it('hash-in-signature purpose is not a conflict', () => {
    expect(assess({ algorithm: 'SHA-384', purpose: 'digital_signature' }).conflicts).toEqual([]);
  });
});

describe('standardised post-quantum algorithms', () => {
  it.each(['ML-KEM-512', 'ML-KEM-768', 'ML-KEM-1024', 'MLKEM768', 'ml_kem_1024'])('%s is post_quantum (FIPS 203)', (algorithm) => {
    const a = assess({ algorithm, purpose: 'key_encapsulation', evidence_assurance: 'used' });
    expect(a.classification).toBe('post_quantum');
    expect(a.algorithm.standard).toBe('NIST FIPS 203');
    expect(a.algorithm.original).toBe(algorithm); // original identifier preserved
    expect(a.identification_confidence).toBe('high');
  });

  it.each(['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'])('%s is post_quantum (FIPS 204)', (algorithm) => {
    const a = assess({ algorithm, purpose: 'digital_signature' });
    expect(a.classification).toBe('post_quantum');
    expect(a.algorithm.standard).toBe('NIST FIPS 204');
  });

  it.each(['SLH-DSA-SHA2-128s', 'SLH-DSA-SHAKE-256f', 'slh_dsa_sha2_192f'])('%s is post_quantum (FIPS 205)', (algorithm) => {
    const a = assess({ algorithm });
    expect(a.classification).toBe('post_quantum');
    expect(a.algorithm.standard).toBe('NIST FIPS 205');
  });

  it('parameter set can be supplied in the curve field', () => {
    expect(assess({ algorithm: 'ML-KEM', curve: 'ML-KEM-1024' }).algorithm.canonical).toBe('ML-KEM-1024');
    expect(assess({ algorithm: 'SLH-DSA', curve: 'SHAKE-256f' }).algorithm.canonical).toBe('SLH-DSA-SHAKE-256f');
  });

  it('a missing parameter set stays visible and lowers identification confidence', () => {
    const a = assess({ algorithm: 'ML-KEM', evidence_assurance: 'used' });
    expect(a.classification).toBe('post_quantum');
    expect(a.missing).toContain('parameter set');
    expect(a.identification_confidence).toBe('medium');
    expect(a.recommended_action).toMatch(/Record the parameter set/);
  });

  it('a partial SLH-DSA parameter set is reported missing', () => {
    expect(assess({ algorithm: 'SLH-DSA-SHA2' }).missing).toContain('complete parameter set');
  });

  it('ML-KEM-512 notes the CNSA 2.0 requirement', () => {
    expect(assess({ algorithm: 'ML-KEM-512' }).explanation.parameters.join(' ')).toMatch(/ML-KEM-1024/);
  });

  it.each(['LMS', 'HSS', 'XMSS', 'XMSSMT'])('stateful hash-based signature %s is post_quantum with a state warning', (algorithm) => {
    const a = assess({ algorithm });
    expect(a.classification).toBe('post_quantum');
    expect(a.recommended_action).toMatch(/one-time key state/);
  });
});

describe('negative cases: never incorrectly post-quantum', () => {
  it.each(['ML-KEM-769', 'ML-KEM-2048', 'ML-DSA-50', 'SLH-DSA-SHA2-100s'])('invalid parameter set %s is not classified', (algorithm) => {
    const a = assess({ algorithm });
    expect(a.classification).toBeNull();
    expect(a.status).toBe('insufficient_data');
    expect(a.priority).toBeNull();
  });

  it.each(['MLKEMish', 'ML-KEM-768x', 'MLDSA-new', 'quantum-safe-crypto', 'PQC', 'Kyberish', 'SLHDSA_custom'])(
    'look-alike or invented identifier %s is not post-quantum', (algorithm) => {
      const a = assess({ algorithm, evidence_assurance: 'observed' });
      expect(a.classification).toBeNull();
      expect(['not_assessed', 'insufficient_data']).toContain(a.status);
      expect(a.recommended_action).toMatch(/not quantum-safe/);
    });

  // Blowfish was the original example here; it is catalogued since ruleset 2.2.0 (see 'Blowfish' tests below), so a
  // fictitious name keeps this unknown-algorithm coverage.
  it.each(['Zetacipher-128', 'FooCipher', 'X', 'IDEA', 'BF'])('unknown algorithm %s is not_assessed and not assumed safe', (algorithm) => {
    const a = assess({ algorithm, key_size_bits: 256, evidence_assurance: 'used' });
    expect(a.status).toBe('not_assessed');
    expect(a.classification).toBeNull();
    expect(a.explanation.classification).toMatch(/not assumed to be quantum-safe/);
    expect(a.missing).toContain('recognised algorithm identifier');
  });

  it('a recognisable but malformed identifier names the suspected family without classifying', () => {
    const a = assess({ algorithm: 'RSA-FOO' });
    expect(a.status).toBe('insufficient_data');
    expect(a.explanation.identification).toMatch(/resembles RSA/);
  });

  it('a PQC algorithm with a contradictory purpose is not classified', () => {
    const a = assess({ algorithm: 'ML-KEM-768', purpose: 'digital_signature' });
    expect(a.classification).toBeNull();
    expect(a.conflicts[0]).toMatch(/not a use of ML-KEM-768/);
  });

  it('non-final PQC is transitional, never post_quantum', () => {
    for (const algorithm of ['Kyber768', 'CRYSTALS-Kyber', 'Dilithium3', 'SPHINCS+', 'Falcon-512', 'FN-DSA-512', 'HQC-128']) {
      const a = assess({ algorithm });
      expect(a.classification).toBe('transitional');
      expect(a.security_basis).toBe('non_final_pqc');
      expect(a.algorithm.standard_status).not.toBe('final');
      expect(a.priority).toBe('medium');
      expect(a.recommended_action).toMatch(/do not treat this algorithm as a published standard/);
    }
  });
});

describe('conflicting information', () => {
  it('conflicting key sizes block a non-vulnerable classification', () => {
    const a = assess({ algorithm: 'AES-128', key_size_bits: 256 });
    expect(a.classification).toBeNull();
    expect(a.identification_confidence).toBe('unknown');
    expect(a.conflicts).toEqual(['key size is stated inconsistently (128 in the identifier, 256 in key_size_bits)']);
    expect(a.explanation.classification).toMatch(/contradictory information/);
  });

  it('conflicts on a vulnerable algorithm keep it vulnerable but stay visible with low confidence', () => {
    const a = assess({ algorithm: 'RSA-2048', key_size_bits: 4096, curve: 'P-256' });
    expect(a.classification).toBe('vulnerable');
    expect(a.identification_confidence).toBe('low');
    expect(a.conflicts).toHaveLength(2);
    expect(toAssessmentResult(a).reason).toMatch(/Conflicting information/);
  });

  it('curve/algorithm mismatch is a conflict', () => {
    expect(assess({ algorithm: 'EdDSA', curve: 'P-256' }).conflicts[0]).toMatch(/weierstrass curve, which EdDSA does not use/);
    expect(assess({ algorithm: 'ECDSA-P256', curve: 'P-384' }).conflicts[0]).toMatch(/stated inconsistently/);
    expect(assess({ algorithm: 'ECDSA', curve: 'P-256', key_size_bits: 384 }).conflicts[0]).toMatch(/does not match curve/);
  });

  it('identifier and purpose disagreeing is a conflict', () => {
    expect(assess({ algorithm: 'RSA-OAEP', purpose: 'digital_signature' }).conflicts).toHaveLength(1);
    expect(assess({ algorithm: 'RSA-OAEP', purpose: 'key_transport' }).conflicts).toEqual([]);
  });

  it('PQC parameter set disagreeing between identifier and curve is a conflict', () => {
    const a = assess({ algorithm: 'ML-KEM-768', curve: 'ML-KEM-1024' });
    expect(a.classification).toBeNull();
    expect(a.conflicts[0]).toMatch(/stated inconsistently/);
  });

  it('a curve supplied for a symmetric or hash algorithm is a conflict', () => {
    expect(assess({ algorithm: 'AES-256', curve: 'P-256' }).classification).toBeNull();
    expect(assess({ algorithm: 'SHA-384', curve: 'P-256' }).classification).toBeNull();
  });
});

describe('hybrid and combined configurations', () => {
  it.each(['X25519MLKEM768', 'SecP256r1MLKEM768', 'SecP384r1MLKEM1024', 'X25519+ML-KEM-768'])(
    '%s is transitional (hybrid), not post_quantum', (algorithm) => {
      const a = assess({ algorithm, evidence_assurance: 'observed' });
      expect(a.classification).toBe('transitional');
      expect(a.algorithm.category).toBe('composite');
      expect(a.algorithm.components.map((c) => c.classification).sort()).toEqual(['post_quantum', 'vulnerable']);
      expect(a.explanation.classification).toMatch(/not inferred from the presence of a PQC component/);
      expect(a.recommended_action).toMatch(/fall back to classical-only/);
      expect(a.priority).toBe('low');
    });

  it('hybrid with a pre-standard draft component is transitional and medium priority', () => {
    const a = assess({ algorithm: 'X25519Kyber768Draft00', evidence_assurance: 'observed' });
    expect(a.classification).toBe('transitional');
    expect(a.priority).toBe('medium');
  });

  it('a PQC component that does not protect the vulnerable function leaves the configuration vulnerable', () => {
    const a = assess({ algorithm: 'ECDHE+ML-DSA-65' });
    expect(a.classification).toBe('vulnerable');
    expect(a.explanation.classification).toMatch(/no post-quantum component protects the function of ECDH/);
  });

  it('all-classical combination is vulnerable', () => {
    expect(cls({ algorithm: 'ECDHE+RSA' })).toBe('vulnerable');
  });

  it('an unknown component with a PQC component is not classified', () => {
    const a = assess({ algorithm: 'Foo+ML-KEM-768' });
    expect(a.classification).toBeNull();
    expect(a.missing).toContain('recognised identifier for component "Foo"');
  });

  it('combination of quantum-resistant components is never classified above transitional', () => {
    expect(cls({ algorithm: 'ML-KEM-1024+AES-256-GCM' })).toBe('transitional');
  });

  it('empty components are not ignored', () => {
    expect(cls({ algorithm: 'ML-KEM-768+' })).toBeNull();
  });

  it('record-level key size/curve are not attributed to a component', () => {
    const a = assess({ algorithm: 'X25519MLKEM768', key_size_bits: 256 });
    expect(a.explanation.parameters[0]).toMatch(/cannot be attributed/);
  });
});

describe('evidence assurance', () => {
  const levels: EvidenceAssurance[] = ['capability', 'declared', 'used', 'observed'];

  it.each(levels)('%s never changes the classification and is explained without claiming safety', (assurance) => {
    for (const algorithm of ['RSA-2048', 'AES-128', 'ML-KEM-768', 'Blowfish']) {
      const withA = assess({ algorithm, evidence_assurance: assurance });
      const without = assess({ algorithm });
      expect(withA.classification).toBe(without.classification);
      expect(withA.evidence.assurance).toBe(assurance);
      expect(withA.evidence.statement).toMatch(/does not prove cryptographic safety, production deployment or a verified implementation/);
      expect(withA.evidence.establishes.verified_implementation).toBe('not_established');
      expect(withA.missing).not.toContain('evidence assurance');
    }
  });

  it('absent assurance is unknown, not capability, and is reported missing', () => {
    const a = assess({ algorithm: 'RSA-2048', purpose: 'key_exchange' });
    expect(a.evidence.assurance).toBeNull();
    expect(a.evidence.statement).toMatch(/not provided: treated as unknown, not as capability/);
    expect(a.missing).toContain('evidence assurance');
    expect(a.priority).toBe('high'); // not lowered as if capability
    expect(a.recommended_action).toMatch(/evidence assurance/);
  });

  it.each(['RSA-2048', 'ECDSA-P256', 'AES-128', 'Kyber768', 'ML-KEM-768', 'X25519MLKEM768', 'DES'])(
    'no assurance level, including capability, changes the priority of %s', (algorithm) => {
      const expected = assess({ algorithm }).priority;
      for (const evidence_assurance of levels) {
        expect(assess({ algorithm, evidence_assurance }).priority, evidence_assurance).toBe(expected);
      }
    });

  it('capability of a vulnerable algorithm keeps full exposure and asks whether it can be negotiated', () => {
    const a = assess({ algorithm: 'RSA-2048', purpose: 'key_exchange', evidence_assurance: 'capability' });
    expect(a.priority).toBe('high');
    expect(a.recommended_action).toMatch(/supported-only is not evidence that it is unused/);
  });

  it('separates capability, deployment, observed use and verified implementation', () => {
    const e = (evidence_assurance?: EvidenceAssurance) =>
      assess(evidence_assurance ? { algorithm: 'RSA', evidence_assurance } : { algorithm: 'RSA' }).evidence.establishes;
    expect(e()).toEqual({ capability: 'unknown', deployment: 'not_established', observed_use: 'not_established', verified_implementation: 'not_established' });
    expect(e('capability')).toEqual({ capability: 'reported', deployment: 'not_established', observed_use: 'not_established', verified_implementation: 'not_established' });
    expect(e('declared')).toEqual({ capability: 'reported', deployment: 'claimed', observed_use: 'not_established', verified_implementation: 'not_established' });
    expect(e('used')).toEqual({ capability: 'reported', deployment: 'reported', observed_use: 'not_established', verified_implementation: 'not_established' });
    expect(e('observed')).toEqual({ capability: 'reported', deployment: 'reported', observed_use: 'reported', verified_implementation: 'not_established' });
  });

  it('a non-vulnerable result never implies the component stopped using vulnerable algorithms', () => {
    for (const evidence_assurance of [undefined, ...levels]) {
      const a = assess(evidence_assurance ? { algorithm: 'ML-KEM-768', evidence_assurance } : { algorithm: 'ML-KEM-768' });
      expect(a.explanation.caveat).toMatch(/does not show that quantum-vulnerable algorithms are no longer used/);
      const used = evidence_assurance === 'used' || evidence_assurance === 'observed';
      expect(a.explanation.caveat?.startsWith('Use is not established')).toBe(!used);
    }
    expect(assess({ algorithm: 'RSA-2048', evidence_assurance: 'capability' }).explanation.caveat).toBeNull();
  });

  it('capability of a PQC algorithm asks to confirm it is actually used', () => {
    expect(assess({ algorithm: 'ML-KEM-768', evidence_assurance: 'capability' }).recommended_action)
      .toMatch(/does not show it is used/);
  });

  it('declared asks for corroborating evidence', () => {
    expect(assess({ algorithm: 'ML-DSA-65', evidence_assurance: 'declared' }).recommended_action).toMatch(/confirm the declaration/);
  });

  it('observed is never phrased as verified production use', () => {
    const r = assessRecord(rec({ algorithm: 'RSA-2048', evidence_assurance: 'observed' })) as { reason: string };
    expect(r.reason).toMatch(/not proof of safety, deployment or a verified implementation/);
    expect(r.reason).not.toMatch(/in production/);
  });
});

describe('review: classification semantics', () => {
  it.each([
    ['ML-KEM-768', 'standardised_pqc'], ['SLH-DSA-SHA2-128s', 'standardised_pqc'], ['LMS', 'standardised_pqc'],
    ['AES-256', 'classical_symmetric'], ['ChaCha20', 'classical_symmetric'], ['HMAC-SHA512', 'classical_symmetric'],
    ['SHA-384', 'classical_hash'], ['SHA3-512', 'classical_hash'],
    ['RSA-3072', 'quantum_vulnerable_public_key'], ['Ed25519', 'quantum_vulnerable_public_key'],
    ['DES', 'classically_weak'], ['MD5', 'classically_weak'],
    ['FN-DSA', 'non_final_pqc'], ['X25519MLKEM768', 'composite'], ['Zetacipher-128', 'unknown'],
    ['Blowfish', 'classically_weak'], ['BF-CBC', 'classically_weak'],
  ] as const)('%s has security basis %s', (algorithm, basis) => {
    expect(assess({ algorithm }).security_basis).toBe(basis);
  });

  it('only standardised PQC is described as a standardised post-quantum algorithm in the API reason', () => {
    for (const algorithm of ['AES-256-GCM', 'SHA-384', 'SHAKE256', 'HMAC-SHA384', 'ChaCha20-Poly1305']) {
      const { reason } = assessRecord(rec({ algorithm, evidence_assurance: 'used' })) as { reason: string };
      expect(reason, algorithm).toMatch(/\(API category\): a classical (symmetric|hash) algorithm with sufficient quantum security strength/);
      expect(reason, algorithm).not.toMatch(/standardised post-quantum/);
    }
    const { reason } = assessRecord(rec({ algorithm: 'ML-KEM-768', evidence_assurance: 'used' })) as { reason: string };
    expect(reason).toMatch(/Classified post_quantum: a standardised post-quantum algorithm/);
  });

  it('classical weakness is reported separately from quantum vulnerability', () => {
    const rsa1024 = assess({ algorithm: 'RSA-1024' });
    expect(rsa1024.security_basis).toBe('quantum_vulnerable_public_key');
    expect(rsa1024.classical_weakness).toMatch(/below the 2048-bit classical minimum/);
    expect(rsa1024.explanation.classification).toMatch(/also weak against classical attack/);
    expect(assess({ algorithm: 'RSA-3072' }).classical_weakness).toBeNull();
    expect(assess({ algorithm: '3DES' }).explanation.classification).toMatch(/already weak against conventional/);
  });

  it('SHA-1 or MD5 as a MAC is deprecated (transitional), not a vulnerability; elsewhere it stays vulnerable', () => {
    const mac = assess({ algorithm: 'SHA-1', purpose: 'mac' });
    expect(mac.classification).toBe('transitional');
    expect(mac.classical_weakness).toBeNull();
    expect(assess({ algorithm: 'MD5', purpose: 'hmac' }).classification).toBe('transitional');
    expect(assess({ algorithm: 'SHA-1', purpose: 'digital_signature' }).classification).toBe('vulnerable');
  });
});

describe('review: contradictory and incomplete data', () => {
  it('conflicting key sizes do not produce a classical-weakness finding or a key size', () => {
    const a = assess({ algorithm: 'RSA-4096', key_size_bits: 1024, purpose: 'digital_signature', evidence_assurance: 'used' });
    expect(a.classification).toBe('vulnerable'); // every reading is RSA: Shor applies regardless
    expect(a.classical_weakness).toBeNull();
    expect(a.parameters.key_size_bits).toBeNull();
    expect(a.priority).toBe('medium'); // not escalated by an unestablished weakness
    expect(a.explanation.parameters.join(' ')).toMatch(/Classical strength is not established/);
  });

  it('a weak curve with a conflicting key size or curve is not reported as classically weak', () => {
    const bySize = assess({ algorithm: 'ECDSA', curve: 'P-192', key_size_bits: 256, evidence_assurance: 'used' });
    expect(bySize.classical_weakness).toBeNull();
    expect(bySize.parameters.curve_or_parameter_set).toBeNull();
    expect(bySize.priority).toBe('medium');
    const byCurve = assess({ algorithm: 'ECDSA-P256', curve: 'P-192', evidence_assurance: 'used' });
    expect(byCurve.classical_weakness).toBeNull();
    expect(byCurve.parameters.curve_or_parameter_set).toBeNull();
  });

  it('an incompatible curve form drops parameter-derived findings', () => {
    const a = assess({ algorithm: 'EdDSA', curve: 'P-192' });
    expect(a.classification).toBe('vulnerable');
    expect(a.classical_weakness).toBeNull();
  });

  it('an incompatible purpose does not drive priority', () => {
    // ECDSA cannot do key exchange: priority follows its only use (signature), not the contradictory purpose.
    const ecdsa = assess({ algorithm: 'ECDSA-P256', purpose: 'key_exchange', evidence_assurance: 'used' });
    expect(ecdsa.conflicts).toHaveLength(1);
    expect(ecdsa.priority).toBe('medium');
    // A contradictory long-lived signing purpose does not escalate encryption-only RSA-OAEP via the long-lived rule.
    const oaep = assess({ algorithm: 'RSA-OAEP', key_size_bits: 3072, purpose: 'code_signing', evidence_assurance: 'used' });
    expect(oaep.conflicts).toHaveLength(1);
    expect(oaep.priority).toBe('high'); // from its implied encryption use
  });

  it('an unrecognised component prevents a vulnerable verdict for the whole configuration but stays visible', () => {
    const a = assess({ algorithm: 'X25519+FooKEM' });
    expect(a.classification).toBeNull();
    expect(a.status).toBe('insufficient_data');
    expect(a.explanation.classification).toMatch(/On its own, ECDH X25519 is quantum-vulnerable/);
    expect(a.algorithm.components.find((c) => c.original === 'X25519')?.classification).toBe('vulnerable');
  });

  it('missing parameters on a vulnerable algorithm do not add findings beyond the algorithm identity', () => {
    const a = assess({ algorithm: 'RSA', evidence_assurance: 'used' });
    expect(a.classification).toBe('vulnerable');
    expect(a.classical_weakness).toBeNull();
    expect(a.missing).toEqual(['key size', 'purpose']);
  });
});

describe('review: standards lifecycle', () => {
  it('records when the lifecycle data was checked', () => {
    expect(STANDARDS_STATUS_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it.each([['ML-KEM-768', 'NIST FIPS 203'], ['ML-DSA-65', 'NIST FIPS 204'], ['SLH-DSA-SHAKE-128f', 'NIST FIPS 205']])(
    '%s is a final standard (%s)', (algorithm, standard) => {
      const a = assess({ algorithm });
      expect(a.algorithm.standard_status).toBe('final');
      expect(a.algorithm.standard).toBe(standard);
      expect(a.explanation.classification).toMatch(/final standard/);
    });

  it('LMS/XMSS (SP 800-208) are final standards', () => {
    expect(assess({ algorithm: 'XMSS' }).algorithm.standard_status).toBe('final');
  });

  it('FN-DSA is selected with FIPS 206 in development, never a published standard', () => {
    const a = assess({ algorithm: 'FN-DSA-512', purpose: 'digital_signature' });
    expect(a.algorithm.standard_status).toBe('selected');
    expect(a.algorithm.standard).toBe('NIST FIPS 206, in development, not final');
    expect(a.classification).toBe('transitional');
    expect(a.explanation.classification).toMatch(/not a final published standard/);
    expect(a.explanation.rationale).toMatch(/selected by NIST, but its standard is not yet final/);
    expect(a.explanation.classification).toContain(STANDARDS_STATUS_AS_OF);
  });

  it('HQC is selected, not final', () => {
    const a = assess({ algorithm: 'HQC-256' });
    expect(a.algorithm.standard_status).toBe('selected');
    expect(a.classification).toBe('transitional');
  });

  it.each(['Falcon', 'Falcon-1024', 'Kyber1024', 'Dilithium5', 'SPHINCS+'])('%s is a historical candidate', (algorithm) => {
    const a = assess({ algorithm });
    expect(a.algorithm.standard_status).toBe('historical_candidate');
    expect(a.explanation.classification).toMatch(/historical candidate/);
  });

  it('Falcon is not conflated with FN-DSA', () => {
    expect(assess({ algorithm: 'Falcon-512' }).algorithm.family).toBe('Falcon');
    expect(assess({ algorithm: 'FN-DSA-512' }).algorithm.family).toBe('FN-DSA');
  });

  it('hybrids with a non-final PQC component are transitional with medium priority', () => {
    for (const algorithm of ['X25519+HQC-128', 'X25519Kyber768Draft00', 'ECDSA-P256+FN-DSA-512']) {
      const a = assess({ algorithm, evidence_assurance: 'observed' });
      expect(a.classification, algorithm).toBe('transitional');
      expect(a.priority, algorithm).toBe('medium');
      expect(a.explanation.classification, algorithm).toMatch(/not a final standard/);
    }
  });

  it('look-alikes of selected algorithms are not recognised', () => {
    expect(assess({ algorithm: 'FN-DSA-768' }).classification).toBeNull();
    expect(assess({ algorithm: 'HQC-999' }).classification).toBeNull();
  });
});

describe('wire contract and determinism', () => {
  const corpus: AssessmentRecord[] = [
    'RSA', 'RSA-1024', 'ECDSA', 'EdDSA', 'X25519', 'DH', 'AES', 'AES-128', 'AES-256-GCM', 'SHA-256', 'SHA3-512', 'MD5',
    'HMAC', 'HMAC-SHA256', 'ML-KEM', 'ML-KEM-768', 'ML-DSA-87', 'SLH-DSA', 'SLH-DSA-SHAKE-256s', 'LMS', 'Kyber768',
    'X25519MLKEM768', 'ECDHE+ML-DSA-65', 'Foo+Bar', 'Blowfish', 'MLKEMish',
    // longest permitted token, to bound text length
    `A${'b'.repeat(63)}`, `RSA${'+X'.repeat(30)}`,
  ].flatMap((algorithm, i) => [
    rec({ algorithm, record_id: `a${i}` }),
    rec({ algorithm, record_id: `b${i}`, key_size_bits: 999_999, curve: `c${'u'.repeat(62)}`, purpose: `p${'q'.repeat(62)}`, evidence_assurance: 'capability' }),
  ]);

  it('every result validates against the v1 AssessmentResult schema with bounded text', () => {
    for (const record of corpus) {
      const result = assessRecord(record);
      const parsed = AssessmentResultSchema.safeParse(result);
      expect(parsed.success, record.algorithm).toBe(true);
      expect(Object.keys(result as object).sort()).toEqual(
        ['component_id', 'priority', 'reason', 'recommended_action', 'record_id', 'status']);
    }
  });

  it('identity is preserved and priority is null exactly when no classification', () => {
    for (const record of corpus) {
      const a = assessCryptography(record);
      expect([a.record_id, a.component_id]).toEqual([record.record_id, record.component_id]);
      expect(a.priority === null).toBe(a.classification === null);
      expect(a.status === 'assessed').toBe(a.classification !== null);
      expect(a.algorithm.original).toBe(record.algorithm);
    }
  });

  it('is deterministic: repeated and reordered runs produce identical output', () => {
    const first = corpus.map((r) => JSON.stringify(assessRecord(r)));
    const again = corpus.map((r) => JSON.stringify(assessRecord(r)));
    const reversed = [...corpus].reverse().map((r) => JSON.stringify(assessRecord(r))).reverse();
    expect(again).toEqual(first);
    expect(reversed).toEqual(first);
  });

  it('does not mutate its input', () => {
    const record = Object.freeze(rec({ algorithm: 'ECDSA', curve: 'P-256', evidence_assurance: 'used' }));
    expect(() => assessCryptography(record)).not.toThrow();
  });

  it('reason always keeps conflicts, missing information and evidence when they exist', () => {
    const records = ['RSA', 'ECDSA', 'AES', 'ML-KEM', 'SLH-DSA-SHA2', 'X25519MLKEM768', 'X25519+FooKEM', 'ML-KEM-768+AES-256',
      'AES-256-ECB', 'FN-DSA', 'RSA-4096', 'SHA3', 'HMAC'].flatMap((algorithm) =>
      [{}, { key_size_bits: 1024 }, { curve: 'P-192' }, { purpose: 'code_signing' }].flatMap((extra) =>
        [undefined, 'capability' as const].map((evidence_assurance) =>
          rec({ algorithm, ...extra, ...(evidence_assurance ? { evidence_assurance } : {}) }))));
    for (const record of records) {
      const a = assessCryptography(record);
      const { reason } = toAssessmentResult(a);
      const label = JSON.stringify(record);
      expect(reason, label).toMatch(/Evidence assurance: /);
      expect(reason.includes(a.explanation.summary), label).toBe(true);
      if (a.explanation.rationale !== '' && a.algorithm.category !== null) {
        expect(reason.includes(a.explanation.rationale), label).toBe(true);
      }
      if (a.conflicts.length > 0) expect(reason, label).toMatch(/Conflicting information: /);
      if (a.missing.length > 0) expect(reason, label).toMatch(/Missing: /);
    }
  });

  it('fitSentences admits by rank but prints in original order', () => {
    expect(fitSentences([{ text: 'a'.repeat(300), rank: 2 }, { text: 'B.', rank: 0 }, { text: 'c'.repeat(300), rank: 1 }]))
      .toBe(`B. ${'c'.repeat(300)}`);
  });

  it('fitSentences keeps whole sentences within the bound', () => {
    expect(fitSentences(['a'.repeat(300), 'b'.repeat(300), 'c.'])).toBe(`${'a'.repeat(300)} c.`);
    expect(fitSentences(['x'.repeat(600)])).toHaveLength(MAX_TEXT);
  });

  it('normalisation is case- and separator-insensitive but anchored', () => {
    expect(normalizeToken('ml_kem.768')).toBe('MLKEM768');
    expect(identifyAlgorithm('ML-KEM-768')?.canonical).toBe(identifyAlgorithm('mlkem768')?.canonical);
    expect(identifyAlgorithm('xML-KEM-768')).toBeUndefined();
  });
});

describe('Blowfish (catalogued in ruleset 2.2.0)', () => {
  it.each(['Blowfish', 'blowfish', 'Blowfish-CBC', 'BLOWFISH128', 'BF-CBC', 'bf-ecb'])('%s is identified as Blowfish and classified as a classically weak legacy cipher', (algorithm) => {
    const a = assess({ algorithm, evidence_assurance: 'declared' });
    expect(a.status).toBe('assessed');
    expect(a.algorithm.family).toBe('Blowfish');
    expect(a.classification).toBe('vulnerable');
    expect(a.classification).not.toBe('post_quantum');
    expect(a.security_basis).toBe('classically_weak');
    expect(a.classical_weakness).toMatch(/64-bit block/);
    expect(a.classical_weakness).toMatch(/CVE-2016-6329/);
    expect(a.explanation.classification).not.toMatch(/quantum-safe|quantum-resistant/i);
  });

  it('is not quantum-resistant at any key length, and lookalike names are not treated as Blowfish', () => {
    for (const key_size_bits of [128, 256, 448]) expect(assess({ algorithm: 'Blowfish', key_size_bits }).classification).toBe('vulnerable');
    for (const algorithm of ['Twofish', 'Threefish', 'BFV', 'BF']) expect(assess({ algorithm }).algorithm.family).not.toBe('Blowfish');
  });

  it('is attributed to the bumped ruleset version', () => {
    expect(ASSESSMENT_RULESET.version).toBe('2.2.0');
  });
});

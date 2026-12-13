/**
 * Cryptographic intelligence engine: deterministic, evidence-aware classification of one sanitized record.
 *
 * Pure function of its input: no clock, randomness, I/O or shared state. The same record always produces the
 * same assessment. See docs/ASSESSMENT_ENGINE.md for the rules and how each input contributes.
 */
import type { AssessmentRecord, AssessmentResult, Confidence, EvidenceAssurance } from '../../contracts/index.js';
import {
  ML_DSA_SETS, ML_KEM_SETS, SLH_DSA_SET, STANDARDS_STATUS_AS_OF,
  classifyPurpose, identifyAlgorithm, lookupCurve, lookupFiniteFieldGroup, normalizeToken, splitComposite,
  suspectAlgorithm,
  type AlgorithmCategory, type AlgorithmFamily, type CurveForm, type IdentifiedAlgorithm, type PurposeRole,
  type StandardStatus,
} from './catalog.js';

/**
 * Three-category classification used by the v1 API representation. It is coarse: `post_quantum` covers both
 * standardised PQC algorithms and classical symmetric/hash algorithms with sufficient quantum security strength.
 * `security_basis` carries the distinction and must be used by any consumer that needs it.
 */
/**
 * Identifies the rule set that produced an assessment. Bump on any change that can alter a classification,
 * priority or explanation, so stored assessments stay attributable to the rules that produced them.
 */
export const ASSESSMENT_RULESET = { id: 'qshield-crypto-rules', version: '2.2.0', standards_status_as_of: STANDARDS_STATUS_AS_OF } as const;

export type Classification = 'vulnerable' | 'transitional' | 'post_quantum';
export type Priority = NonNullable<AssessmentResult['priority']>;
export type AssessmentStatus = AssessmentResult['status'];

/** Why an algorithm has (or lacks) quantum security. Finer than `Classification`. */
export type SecurityBasis =
  /** Final published PQC standard (FIPS 203/204/205, SP 800-208). */
  | 'standardised_pqc'
  /** PQC designed algorithm that is not a final standard (selected, draft, historical candidate). */
  | 'non_final_pqc'
  /** Classical symmetric cipher or MAC; quantum attack (Grover) only reduces the security margin. */
  | 'classical_symmetric'
  /** Classical hash function; quantum attack only reduces generic preimage/collision margins. */
  | 'classical_hash'
  /** Classical public-key algorithm broken by Shor's algorithm. */
  | 'quantum_vulnerable_public_key'
  /** Already weak or deprecated against conventional (classical) attack. */
  | 'classically_weak'
  | 'composite'
  | 'unknown';

export interface ComponentAssessment {
  readonly original: string;
  readonly canonical: string | null;
  readonly classification: Classification | null;
  readonly security_basis: SecurityBasis;
}

/**
 * What the record's evidence assurance does and does not establish. The v1 record has a single assurance
 * value; none of them establishes verified implementation, so that is always `not_established`.
 */
export interface EvidenceEstablishes {
  /** Every assurance value implies the component at least supports the algorithm. */
  readonly capability: 'reported' | 'unknown';
  readonly deployment: 'not_established' | 'claimed' | 'reported';
  readonly observed_use: 'not_established' | 'reported';
  readonly verified_implementation: 'not_established';
}

/** Full engine output. The API exposes it through `toAssessmentResult`; other modules may use it directly. */
export interface CryptoAssessment {
  readonly record_id: string;
  readonly component_id: string;
  readonly status: AssessmentStatus;
  /** null when the record cannot be classified (status `not_assessed` or `insufficient_data`). */
  readonly classification: Classification | null;
  readonly security_basis: SecurityBasis;
  /** Weakness against conventional attack, independent of quantum risk; null if none established. */
  readonly classical_weakness: string | null;
  readonly priority: Priority | null;
  readonly algorithm: {
    /** Exactly as submitted; never rewritten. */
    readonly original: string;
    readonly canonical: string | null;
    readonly family: AlgorithmFamily | 'composite' | null;
    readonly category: AlgorithmCategory | 'composite' | null;
    readonly standard: string | null;
    /** Standards lifecycle (only `final` is a published standard); null for algorithms without one. */
    readonly standard_status: StandardStatus | null;
    readonly components: readonly ComponentAssessment[];
  };
  readonly parameters: {
    /** Effective key size used by the rules; null when absent or contradictory. */
    readonly key_size_bits: number | null;
    /** Curve or parameter set used by the rules; null when absent or contradictory. */
    readonly curve_or_parameter_set: string | null;
  };
  readonly purpose: { readonly original: string | null; readonly role: PurposeRole | 'unrecognised' | null };
  readonly evidence: {
    readonly assurance: EvidenceAssurance | null;
    readonly establishes: EvidenceEstablishes;
    readonly statement: string;
  };
  /**
   * How completely and consistently the record identifies the algorithm and its parameters (existing
   * `Confidence` levels; no numeric score). It says nothing about evidence strength or safety.
   */
  readonly identification_confidence: Confidence['level'];
  readonly missing: readonly string[];
  readonly conflicts: readonly string[];
  readonly explanation: {
    readonly identification: string;
    /** Full classification text: summary, rationale and caveat. */
    readonly classification: string;
    /** One sentence: the classification and its security basis (or why there is none). */
    readonly summary: string;
    /** Why, in one or two sentences; empty when nothing can be said. */
    readonly rationale: string;
    /** Limits of what the result shows about the component's exposure; null if none applies. */
    readonly caveat: string | null;
    readonly parameters: readonly string[];
    readonly evidence: string;
    readonly investigate: readonly string[];
  };
  readonly recommended_action: string;
}

/* ------------------------------------------------------------------ evidence */

const EVIDENCE_STATEMENTS: Readonly<Record<EvidenceAssurance, string>> = {
  capability: 'capability: the component supports this algorithm; deployment and use are not established',
  declared: 'declared: a party states the algorithm is deployed; this is a claim, not independently established',
  used: 'used: the component is reported to use this algorithm; runtime observation is not established',
  observed: 'observed: reported as seen in sanitized scan or discovery data; not verified by Qshield',
};
const EVIDENCE_UNKNOWN = 'not provided: treated as unknown, not as capability';
export const EVIDENCE_DISCLAIMER = 'Evidence assurance records how the finding was established; it does not prove '
  + 'cryptographic safety, production deployment or a verified implementation, and it never lowers priority.';

const ESTABLISHES: Readonly<Record<EvidenceAssurance | 'absent', EvidenceEstablishes>> = {
  absent: { capability: 'unknown', deployment: 'not_established', observed_use: 'not_established', verified_implementation: 'not_established' },
  capability: { capability: 'reported', deployment: 'not_established', observed_use: 'not_established', verified_implementation: 'not_established' },
  declared: { capability: 'reported', deployment: 'claimed', observed_use: 'not_established', verified_implementation: 'not_established' },
  used: { capability: 'reported', deployment: 'reported', observed_use: 'not_established', verified_implementation: 'not_established' },
  observed: { capability: 'reported', deployment: 'reported', observed_use: 'reported', verified_implementation: 'not_established' },
};

/* ------------------------------------------------------------------ single-algorithm analysis */

interface ParamInput { readonly key_size_bits?: number | undefined; readonly curve?: string | undefined }

type Concern = 'none' | 'ecb' | 'deprecated_mac' | 'non_final' | 'stateful';

interface Analysis {
  canonical: string;
  standard: string | null;
  basis: SecurityBasis;
  classification: Classification | null;
  rationale: string;
  keySizeBits: number | null;
  parameter: string | null;
  notes: string[];
  missing: string[];
  conflicts: string[];
  /** Weakness against classical attack, independent of quantum risk. Only set from consistent data. */
  classicalWeakness: string | null;
  /** Drives priority and actions beyond the classification itself. */
  concern: Concern;
}

const BASIS_BY_CATEGORY: Readonly<Record<AlgorithmCategory, SecurityBasis>> = {
  shor_public_key: 'quantum_vulnerable_public_key',
  classically_broken: 'classically_weak',
  symmetric_cipher: 'classical_symmetric',
  hash: 'classical_hash',
  mac: 'classical_symmetric',
  pqc_standard: 'standardised_pqc',
  pqc_stateful_hash: 'standardised_pqc',
  pqc_non_final: 'non_final_pqc',
};

const SHOR_BASIS: Partial<Record<AlgorithmFamily, string>> = {
  RSA: 'integer factorisation', DSA: 'finite-field discrete logarithms', DH: 'finite-field discrete logarithms',
  ElGamal: 'finite-field discrete logarithms', ECDH: 'elliptic-curve discrete logarithms',
  ECDSA: 'elliptic-curve discrete logarithms', EdDSA: 'elliptic-curve discrete logarithms',
  ECC: 'elliptic-curve discrete logarithms',
};

const CLASSICAL_BREAKS: Partial<Record<AlgorithmFamily, string>> = {
  DES: 'DES has a 56-bit key that can be searched exhaustively',
  '3DES': '3DES has a 64-bit block and is disallowed for new encryption (NIST SP 800-131A Rev. 2)',
  RC4: 'RC4 has exploitable keystream biases and is prohibited in TLS (RFC 7465)',
  Blowfish: 'Blowfish is a legacy cipher with a 64-bit block, exposed to birthday-bound attacks on long-lived keys (Sweet32, CVE-2016-6329), and is not a NIST-approved block cipher',
  MD5: 'MD5 has practical collision attacks',
  MD4: 'MD4 has practical collision attacks',
  'SHA-1': 'SHA-1 has practical collision attacks and is being withdrawn by NIST',
};

const LIFECYCLE_TEXT: Readonly<Record<Exclude<StandardStatus, 'final'>, string>> = {
  selected: 'selected by NIST, but its standard is not yet final',
  draft: 'only a draft standard, not final',
  historical_candidate: 'a historical NIST candidate, superseded by a final standard and not interoperable with it',
};

function analyze(id: IdentifiedAlgorithm, input: ParamInput, role: PurposeRole | 'unrecognised' | null): Analysis {
  const a: Analysis = {
    canonical: id.canonical, standard: id.standard ?? null, basis: BASIS_BY_CATEGORY[id.category],
    classification: null, rationale: '', keySizeBits: null, parameter: null, notes: [], missing: [], conflicts: [],
    classicalWeakness: null, concern: 'none',
  };
  switch (id.category) {
    case 'shor_public_key':
      if (id.family === 'ECDH' || id.family === 'ECDSA' || id.family === 'EdDSA' || id.family === 'ECC') {
        analyzeCurve(id, input, a);
      } else {
        analyzeModulus(id, input, a);
      }
      a.classification = 'vulnerable';
      a.rationale = `${id.family} security relies on ${SHOR_BASIS[id.family] ?? 'discrete logarithms'}, which `
        + 'Shor\'s algorithm solves on a cryptographically relevant quantum computer; no key size or curve prevents this.';
      break;
    case 'classically_broken':
      rejectCurve(id, input, a);
      if ((id.family === 'SHA-1' || id.family === 'MD5') && role === 'mac') {
        // As the hash inside HMAC, collision attacks do not apply: deprecated, not broken.
        a.basis = 'classical_hash';
        a.classification = 'transitional';
        a.concern = 'deprecated_mac';
        a.rationale = `${id.family} is used for message authentication, where its collision weakness does not `
          + 'directly apply; it is deprecated, and quantum search does not break HMAC.';
        break;
      }
      a.classification = 'vulnerable';
      a.classicalWeakness = CLASSICAL_BREAKS[id.family] ?? `${id.family} is weak against classical attack`;
      a.rationale = `${a.classicalWeakness}; this is a present-day weakness, independent of quantum risk.`;
      break;
    case 'symmetric_cipher':
      analyzeSymmetric(id, input, a);
      break;
    case 'hash':
      analyzeHash(id, input, a);
      break;
    case 'mac':
      analyzeMac(id, input, a);
      break;
    case 'pqc_standard':
      analyzeStandardPqc(id, input, a);
      break;
    case 'pqc_stateful_hash':
      a.classification = 'post_quantum';
      a.concern = 'stateful';
      a.rationale = `${id.canonical} is a stateful hash-based signature in the final standard ${id.standard ?? 'NIST SP 800-208'}; `
        + 'its security rests on hash functions, not on problems Shor\'s algorithm solves.';
      a.notes.push('Stateful scheme: reusing a one-time key state breaks security; state management must be verified.');
      if (input.curve !== undefined) {
        a.parameter = input.curve;
        a.notes.push(`Parameter set "${input.curve}" is recorded but not validated by this engine.`);
      }
      if (input.key_size_bits !== undefined) a.notes.push('key_size_bits does not identify an LMS/XMSS parameter set.');
      break;
    case 'pqc_non_final': {
      const status = id.standardStatus === undefined || id.standardStatus === 'final' ? 'selected' : id.standardStatus;
      a.classification = 'transitional';
      a.concern = 'non_final';
      a.rationale = `${id.canonical} is ${LIFECYCLE_TEXT[status]} (NIST status as of ${STANDARDS_STATUS_AS_OF}).`;
      if (input.curve !== undefined) a.parameter = input.curve;
      break;
    }
  }
  return a;
}

function distinct(values: readonly (number | undefined)[]): number[] {
  return [...new Set(values.filter((v): v is number => v !== undefined))];
}

function rejectCurve(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  if (input.curve !== undefined) {
    a.conflicts.push(`curve or parameter set "${input.curve}" was supplied, but ${id.canonical} does not use one`);
  }
}

function analyzeModulus(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  let group: number | undefined;
  if (input.curve !== undefined) {
    group = id.family === 'DH' ? lookupFiniteFieldGroup(input.curve) : undefined;
    if (group === undefined) {
      a.conflicts.push(`curve "${input.curve}" was supplied, but ${id.family} does not use an elliptic curve`);
    } else {
      a.parameter = input.curve;
    }
  }
  const sizes = distinct([id.keySizeBits, input.key_size_bits, group]);
  if (sizes.length > 1) {
    a.conflicts.push(`key size is stated inconsistently (${sizes.join(' vs ')} bits)`);
    a.notes.push('Classical strength is not established because the stated key sizes conflict.');
  } else if (sizes.length === 0) {
    a.missing.push('key size');
    a.notes.push('Key size not provided: it cannot change the quantum classification, but classical strength is unknown.');
  } else {
    const size = sizes[0] ?? 0;
    a.keySizeBits = size;
    if (size < 2048) {
      a.classicalWeakness = `${size}-bit ${id.family} is below the 2048-bit classical minimum (NIST SP 800-131A)`;
      a.notes.push(`${a.classicalWeakness}.`);
    } else {
      a.notes.push(`${size}-bit key: adequate classically, but no ${id.family} key size resists Shor's algorithm.`);
    }
  }
  if (id.family === 'DSA') a.notes.push('DSA is no longer approved for signature generation (FIPS 186-5).');
}

const CURVE_FORMS: Partial<Record<AlgorithmFamily, readonly CurveForm[]>> = {
  ECDSA: ['weierstrass'], EdDSA: ['edwards'], ECDH: ['weierstrass', 'montgomery'],
};

function analyzeCurve(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  const fromId = id.parameter === undefined ? undefined : lookupCurve(id.parameter);
  const fromRecord = input.curve === undefined ? undefined : lookupCurve(input.curve);
  const conflictsBefore = a.conflicts.length;
  if (input.curve !== undefined && fromRecord === undefined) {
    a.missing.push('recognised curve');
    a.notes.push(`Curve "${input.curve}" is not recognised and could not be checked; no elliptic curve resists Shor's algorithm.`);
  }
  if (fromId && fromRecord && fromId.name !== fromRecord.name) {
    a.conflicts.push(`curve is stated inconsistently (${fromId.name} in the identifier, ${fromRecord.name} in curve)`);
  }
  const curve = fromId && fromRecord && fromId.name !== fromRecord.name ? undefined : fromRecord ?? fromId;
  if (curve === undefined) {
    if (input.curve === undefined && fromId === undefined) a.missing.push('curve');
    if (input.key_size_bits !== undefined && fromId === undefined && fromRecord === undefined) {
      a.notes.push(`key_size_bits ${input.key_size_bits} suggests the curve size, but the curve itself is not stated.`);
    }
  } else {
    const forms = CURVE_FORMS[id.family];
    if (forms && !forms.includes(curve.form)) {
      a.conflicts.push(`${curve.name} is a ${curve.form} curve, which ${id.family} does not use`);
    }
    if (input.key_size_bits !== undefined && !curve.keySizes.includes(input.key_size_bits)) {
      a.conflicts.push(`key_size_bits ${input.key_size_bits} does not match curve ${curve.name}`);
    }
    if (a.conflicts.length > conflictsBefore) {
      a.notes.push('Classical strength is not established because the curve parameters conflict.');
    } else {
      a.parameter = curve.name;
      if (curve.bits < 224) {
        a.classicalWeakness = `curve ${curve.name} is below the 224-bit classical minimum`;
        a.notes.push(`Curve ${curve.name} is below the 224-bit classical minimum.`);
      } else {
        a.notes.push(`Curve ${curve.name}: adequate classically, but no elliptic curve resists Shor's algorithm.`);
      }
    }
  }
  a.keySizeBits = a.conflicts.length > conflictsBefore ? null : input.key_size_bits ?? null;
}

function analyzeSymmetric(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  rejectCurve(id, input, a);
  const allowed = id.family === 'ChaCha20' ? [256] : [128, 192, 256];
  let given = input.key_size_bits;
  if (given !== undefined && id.mode === 'XTS' && [256, 384, 512].includes(given)) {
    a.notes.push(`XTS uses two keys: ${given} combined bits is ${given / 2}-bit ${id.family} strength.`);
    given /= 2;
  }
  if (id.keySizeBits !== undefined && given !== undefined && id.keySizeBits !== given) {
    a.conflicts.push(`key size is stated inconsistently (${id.keySizeBits} in the identifier, ${given} in key_size_bits)`);
    a.rationale = 'The stated key sizes conflict, so the record cannot be classified.';
    return;
  }
  const size = given ?? id.keySizeBits;
  if (id.mode === 'ECB') {
    a.concern = 'ecb';
    a.notes.push('ECB mode leaks plaintext patterns: a classical weakness, independent of key size.');
  }
  if (size === undefined) {
    a.missing.push('key size');
    a.rationale = `The ${id.family} key size is needed to classify it: 128/192-bit keys have a reduced quantum `
      + 'security margin, 256-bit keys a sufficient one.';
    return;
  }
  if (!allowed.includes(size)) {
    a.conflicts.push(`${size} bits is not a valid ${id.family} key size`);
    a.rationale = `${size} bits is not a valid ${id.family} key size, so the record cannot be classified.`;
    return;
  }
  a.keySizeBits = size;
  if (id.keySizeBits === undefined) a.canonical = `${id.family}-${size}${id.mode ? `-${id.mode}` : ''}`;
  if (size === 256) {
    a.classification = 'post_quantum';
    a.rationale = `Grover's algorithm at most halves ${a.canonical}'s 256-bit strength to about 128 bits, which `
      + 'remains sufficient.';
  } else {
    a.classification = 'transitional';
    a.rationale = `Grover's algorithm in theory reduces ${size}-bit keys to about ${size / 2}-bit strength. `
      + `${a.canonical} is not broken, but is below the AES-256 level required by CNSA 2.0.`;
  }
}

function analyzeHash(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  rejectCurve(id, input, a);
  let digest = id.digestBits;
  const given = input.key_size_bits;
  if (id.family === 'SHAKE') {
    if (given !== undefined) a.notes.push(`key_size_bits ${given} read as output length; ${id.canonical} security is capped at ${digest ?? 0} bits.`);
  } else if (digest === undefined) {
    if (given === undefined) {
      a.missing.push('digest length');
    } else if ([224, 256, 384, 512].includes(given)) {
      digest = given;
      a.canonical = `${id.family === 'SHA-3' ? 'SHA3' : 'SHA'}-${given}`;
      a.notes.push(`key_size_bits ${given} read as the digest length.`);
    } else {
      a.conflicts.push(`${given} bits is not a valid ${id.family} digest length`);
    }
  } else if (given !== undefined && given !== digest) {
    a.conflicts.push(`digest length is stated inconsistently (${digest} in the identifier, ${given} in key_size_bits)`);
    digest = undefined;
  }
  if (digest === undefined) {
    a.rationale = `The ${id.family} digest length is needed to classify it.`;
    return;
  }
  const strong = id.family === 'SHAKE' ? digest >= 256 : digest >= 384;
  a.classification = strong ? 'post_quantum' : 'transitional';
  a.rationale = 'Shor\'s algorithm does not apply to hash functions; quantum search only reduces generic preimage and '
    + `collision margins. ${a.canonical} ${strong
      ? 'keeps a sufficient margin (CNSA 2.0 level).'
      : 'remains acceptable today but is below the SHA-384/SHA-512 level required by CNSA 2.0.'}`;
}

function analyzeMac(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  rejectCurve(id, input, a);
  if (id.hash === undefined || id.digestBits === undefined) {
    a.missing.push('underlying hash');
    a.rationale = 'The hash used by HMAC is needed to classify it.';
    return;
  }
  if (id.hash === 'SHA-1' || id.hash === 'MD5') {
    a.classification = 'transitional';
    a.concern = 'deprecated_mac';
    a.rationale = `${id.canonical} is not known to be broken as a MAC, but ${id.hash} is deprecated; quantum search does not break HMAC.`;
  } else {
    a.classification = id.digestBits >= 384 ? 'post_quantum' : 'transitional';
    a.rationale = `Shor's algorithm does not apply to HMAC; quantum search halves key-search strength. ${id.canonical} `
      + `${a.classification === 'post_quantum' ? 'keeps a sufficient margin.' : 'is below the SHA-384 level required by CNSA 2.0.'}`;
  }
  const key = input.key_size_bits;
  if (key !== undefined) {
    a.keySizeBits = key;
    if (key < 112) {
      a.classicalWeakness = `an HMAC key of ${key} bits is below the 112-bit classical minimum`;
      a.notes.push(`HMAC key of ${key} bits is below the 112-bit classical minimum.`);
    } else if (key < 256 && a.classification === 'post_quantum') {
      a.classification = 'transitional';
      a.notes.push(`HMAC key of ${key} bits: quantum key search leaves under 128-bit strength.`);
    }
  }
}

function analyzeStandardPqc(id: IdentifiedAlgorithm, input: ParamInput, a: Analysis): void {
  const std = id.standard ?? 'NIST';
  const strip = (raw: string): string => {
    const n = normalizeToken(raw);
    const prefix = normalizeToken(id.family);
    return n.startsWith(prefix) ? n.slice(prefix.length) : n;
  };
  const sets = id.family === 'ML-KEM' ? ML_KEM_SETS : id.family === 'ML-DSA' ? ML_DSA_SETS : undefined;
  const valid = (p: string): boolean => (sets ? Object.hasOwn(sets, p) : SLH_DSA_SET.test(p));
  const fromId = id.parameter;
  const fromRecord = input.curve === undefined ? undefined : strip(input.curve);
  let param: string | undefined;
  a.canonical = id.family;

  if (fromRecord !== undefined && !valid(fromRecord)) {
    a.conflicts.push(`parameter set "${input.curve ?? ''}" is not a ${std} parameter set`);
  }
  const recordOk = fromRecord !== undefined && valid(fromRecord) ? fromRecord : undefined;
  if (fromId !== undefined && !valid(fromId)) {
    const partial = id.family === 'SLH-DSA' ? /^(SHA2|SHAKE)?(\d{3})?([SF])?$/.exec(fromId) : null;
    const levelOk = partial === null || partial[2] === undefined || ['128', '192', '256'].includes(partial[2]);
    if (partial !== null && levelOk) {
      const full = recordOk === undefined ? null : SLH_DSA_SET.exec(recordOk);
      const consistent = full !== null && [1, 2, 3].every((i) => partial[i] === undefined || partial[i] === full[i]);
      if (recordOk !== undefined && !consistent) {
        a.conflicts.push(`parameter set is stated inconsistently ("${fromId}" in the identifier, "${input.curve ?? ''}" in curve)`);
      }
      param = consistent ? recordOk : undefined;
      if (recordOk === undefined) a.missing.push('complete parameter set');
    } else {
      a.conflicts.push(`"${fromId}" is not a ${std} parameter set`);
    }
  } else if (fromId !== undefined) {
    if (recordOk !== undefined && recordOk !== fromId) {
      a.conflicts.push(`parameter set is stated inconsistently (${fromId} in the identifier, ${recordOk} in curve)`);
    } else {
      param = fromId;
    }
  } else {
    param = recordOk;
    if (fromRecord === undefined) a.missing.push('parameter set');
  }

  if (param !== undefined) {
    a.parameter = param;
    if (sets) {
      a.canonical = `${id.family}-${param}`;
      a.notes.push(`Parameter set ${sets[param] ?? param}.`);
      if (param === '512' || param === '44') {
        a.notes.push(`CNSA 2.0 requires ${id.family === 'ML-KEM' ? 'ML-KEM-1024' : 'ML-DSA-87'} for national security systems.`);
      }
    } else {
      const m = SLH_DSA_SET.exec(param);
      if (m) a.canonical = `SLH-DSA-${m[1]}-${m[2]}${(m[3] ?? '').toLowerCase()}`;
      a.notes.push(`Parameter set ${a.canonical}.`);
    }
  }
  if (input.key_size_bits !== undefined) {
    a.notes.push(`key_size_bits ${input.key_size_bits} is not used to identify a ${id.family} parameter set.`);
  }
  a.classification = 'post_quantum';
  a.rationale = `${id.family} is a standardised post-quantum algorithm (final standard ${std}); its security does not `
    + 'rest on factoring or discrete logarithms.';
}

/* ------------------------------------------------------------------ purpose */

/** Returns true when the stated purpose contradicts the algorithm. */
function checkPurpose(id: IdentifiedAlgorithm, role: PurposeRole | 'unrecognised', purpose: string, a: Analysis): boolean {
  if (role === 'unrecognised') {
    a.notes.push(`Purpose "${purpose}" is not recognised; priority assumes the most exposed use.`);
    return false;
  }
  if (role === 'authentication' || role === 'protocol') return false;
  const kinship = (r: PurposeRole): PurposeRole => (r === 'encryption' ? 'key_establishment' : r);
  const roleOk = id.roles.includes(role);
  const impliedOk = id.impliedRole === undefined || kinship(id.impliedRole) === kinship(role)
    || (id.category === 'hash' || id.category === 'mac');
  if (!roleOk || !impliedOk) {
    a.conflicts.push(`purpose "${purpose}" (${role.replace('_', ' ')}) is not a use of ${a.canonical}`);
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ labels, priority and actions */

/** Classification sentence that keeps the coarse API category apart from the security basis. */
export function classificationLabel(classification: Classification, basis: SecurityBasis, classicallyWeak: boolean): string {
  switch (basis) {
    case 'standardised_pqc':
      return 'Classified post_quantum: a standardised post-quantum algorithm.';
    case 'non_final_pqc':
      return 'Classified transitional: a post-quantum design that is not a final published standard.';
    case 'classical_symmetric':
    case 'classical_hash': {
      const kind = basis === 'classical_symmetric' ? 'symmetric' : 'hash';
      return classification === 'post_quantum'
        ? `Classified post_quantum (API category): a classical ${kind} algorithm with sufficient quantum security strength, not a post-quantum (PQC) algorithm like ML-KEM.`
        : `Classified ${classification}: a classical ${kind} algorithm with a reduced quantum security margin, not a post-quantum (PQC) algorithm.`;
    }
    case 'quantum_vulnerable_public_key':
      return `Classified vulnerable: a quantum-vulnerable public-key algorithm${classicallyWeak ? ', also weak against classical attack' : ''}.`;
    case 'classically_weak':
      return 'Classified vulnerable: already weak against conventional (classical) attack.';
    case 'composite':
      return `Classified ${classification}: a combined configuration.`;
    case 'unknown':
      return `Classified ${classification}.`;
  }
}

function priorityFor(
  classification: Classification, a: Pick<Analysis, 'classicalWeakness' | 'concern' | 'basis'>,
  role: PurposeRole | 'unrecognised' | null, longLived: boolean,
): Priority {
  // Evidence assurance never changes priority: a capability record does not show that a vulnerable algorithm
  // is unused, and supported algorithms can still be negotiated or downgraded to.
  const classicallyWeak = a.basis === 'classically_weak' || a.classicalWeakness !== null;
  if (classification === 'vulnerable') {
    if (classicallyWeak) return 'high';
    if (role === 'signature') return longLived ? 'high' : 'medium';
    return 'high';
  }
  if (classification === 'transitional') return a.concern === 'none' && !classicallyWeak ? 'low' : 'medium';
  return a.concern === 'ecb' || classicallyWeak ? 'medium' : 'low';
}

function actionFor(
  classification: Classification | null, category: AlgorithmCategory | 'composite' | null, family: string | null,
  a: Pick<Analysis, 'classicalWeakness' | 'concern' | 'missing' | 'conflicts' | 'basis'>,
  role: PurposeRole | 'unrecognised' | null, replacement: string | null,
): string[] {
  const out: string[] = [];
  if (a.conflicts.length > 0) out.push('Resolve the conflicting values in this record before relying on its classification.');
  if (classification === null) {
    const fields = a.missing.filter((m) => m !== 'evidence assurance' && m !== 'purpose');
    out.push(fields.length > 0
      ? `Provide the ${fields.join(', ')} so the record can be classified; until then treat it as not quantum-safe.`
      : 'Correct the record so it can be classified; until then treat it as not quantum-safe.');
    return out;
  }
  if (a.classicalWeakness !== null && a.basis !== 'classically_weak') {
    out.push(`Replace now: ${a.classicalWeakness}, regardless of quantum risk.`);
  }
  if (classification === 'vulnerable' && a.basis !== 'classically_weak') {
    if (category === 'composite') {
      out.push('Add a standardised PQC component for every quantum-vulnerable function: ML-KEM (FIPS 203) for key establishment, ML-DSA (FIPS 204) or SLH-DSA (FIPS 205) for signatures.');
    } else if (role === 'signature' || family === 'ECDSA' || family === 'EdDSA' || family === 'DSA') {
      out.push('Plan migration to ML-DSA (FIPS 204) or SLH-DSA (FIPS 205); inventory the certificates and trust anchors that depend on this key.');
    } else if (role === 'key_establishment' || role === 'encryption' || family === 'DH' || family === 'ECDH') {
      out.push('Plan migration of key establishment to ML-KEM (FIPS 203), e.g. a hybrid such as X25519MLKEM768 during transition; prioritise data that needs long-term confidentiality.');
    } else {
      out.push('Confirm the purpose, then plan migration to ML-KEM (FIPS 203) for key establishment or ML-DSA/SLH-DSA (FIPS 204/205) for signatures.');
    }
  } else if (classification === 'vulnerable') {
    out.push(family === 'MD5' || family === 'MD4' || family === 'SHA-1'
      ? 'Replace now with SHA-384, SHA-512 or SHA3-384/512; the weakness is classical, independent of quantum risk.'
      : 'Replace now with AES-256 in an authenticated mode such as GCM; the weakness is classical, independent of quantum risk.');
  } else if (classification === 'transitional') {
    if (category === 'composite') {
      out.push('Verify the hybrid combiner and every component\'s parameters, and confirm negotiation cannot fall back to classical-only.');
    } else if (a.concern === 'non_final') {
      out.push(`For production, use ${replacement ?? 'a final published standard'}; do not treat this algorithm as a published standard.`);
    } else if (a.concern === 'deprecated_mac') {
      out.push('Move to HMAC-SHA-384 or HMAC-SHA-512.');
    } else if (category === 'symmetric_cipher') {
      out.push('Where long-term confidentiality or CNSA 2.0 applies, move to AES-256.');
    } else {
      out.push('Acceptable today; where policy requires (e.g. CNSA 2.0), adopt SHA-384/SHA-512 or HMAC-SHA-384.');
    }
  } else {
    out.push(a.basis === 'standardised_pqc'
      ? 'No algorithm change indicated: confirm a validated, standard-conformant implementation and keep the evidence current.'
      : 'No algorithm change indicated for quantum risk; keep the evidence current.');
    if (a.concern === 'stateful') out.push('Verify that one-time key state can never be reused.');
  }
  if (a.concern === 'ecb') out.push('Replace ECB with an authenticated mode such as GCM.');
  const params = a.missing.filter((m) => m !== 'evidence assurance' && m !== 'purpose');
  if (params.length > 0) out.push(`Record the ${params.join(', ')}.`);
  return out;
}

function evidenceInvestigation(assurance: EvidenceAssurance | undefined, classification: Classification | null): string[] {
  const out: string[] = [];
  if (assurance === undefined) out.push('Record how this finding was established (evidence assurance).');
  else if (assurance === 'capability') {
    out.push(classification === 'vulnerable'
      ? 'Confirm whether the algorithm is deployed or can be negotiated; supported-only is not evidence that it is unused.'
      : 'Supporting the algorithm does not show it is used: confirm it is enabled and negotiated.');
  } else if (assurance === 'declared') out.push('Obtain scan or runtime evidence to confirm the declaration.');
  return out;
}

/**
 * A non-vulnerable classification says nothing about other algorithms the component may still use. Unless the
 * algorithm is reported in use, say so explicitly.
 */
function exposureCaveat(assurance: EvidenceAssurance | undefined, classification: Classification | null): string | null {
  if (classification === null || classification === 'vulnerable') return null;
  if (assurance === 'used' || assurance === 'observed') {
    return 'It does not show that quantum-vulnerable algorithms are no longer used.';
  }
  return 'Use is not established, and it does not show that quantum-vulnerable algorithms are no longer used.';
}

function confidenceOf(classification: Classification | null, missing: readonly string[], conflicts: readonly string[]):
  Confidence['level'] {
  if (classification === null) return 'unknown';
  if (conflicts.length > 0) return 'low';
  return missing.some((m) => m !== 'evidence assurance' && m !== 'purpose') ? 'medium' : 'high';
}

/* ------------------------------------------------------------------ main */

const RANK: Readonly<Record<Classification, number>> = { vulnerable: 0, transitional: 1, post_quantum: 2 };
const PQC_CATEGORIES: readonly AlgorithmCategory[] = ['pqc_standard', 'pqc_stateful_hash', 'pqc_non_final'];

/**
 * Contradictory information blocks any classification other than vulnerable. A vulnerable finding survives a
 * conflict only because every reading of the record is quantum-vulnerable (the algorithm identity, not the
 * conflicting parameter, establishes it); parameter-derived findings (classical weakness) are dropped above.
 */
function resolve(a: Analysis): Classification | null {
  return a.conflicts.length > 0 && a.classification !== 'vulnerable' ? null : a.classification;
}

type Base = Pick<CryptoAssessment, 'record_id' | 'component_id' | 'purpose' | 'evidence'>;

export function assessCryptography(record: Readonly<AssessmentRecord>): CryptoAssessment {
  const original = record.algorithm;
  const assurance = record.evidence_assurance;
  const purposeInfo = record.purpose === undefined ? undefined : classifyPurpose(record.purpose);
  const role = purposeInfo?.role ?? null;
  const evidenceStatement = assurance === undefined ? EVIDENCE_UNKNOWN : EVIDENCE_STATEMENTS[assurance];
  const evidenceText = `Evidence assurance ${evidenceStatement}. ${EVIDENCE_DISCLAIMER}`;
  const missingAssurance = assurance === undefined ? ['evidence assurance'] : [];

  const base: Base = {
    record_id: record.record_id,
    component_id: record.component_id,
    purpose: { original: record.purpose ?? null, role },
    evidence: { assurance: assurance ?? null, establishes: ESTABLISHES[assurance ?? 'absent'], statement: evidenceText },
  };

  const parts = splitComposite(original);
  if (parts !== undefined) return assessComposite(record, parts, base, missingAssurance, evidenceText);

  const id = identifyAlgorithm(original);
  if (id === undefined) {
    const suspect = suspectAlgorithm(original);
    const identification = suspect
      ? `"${original}" resembles ${suspect.label} but is not a recognised identifier.`
      : `"${original}" is not a recognised algorithm identifier.`;
    const classificationText = suspect && PQC_CATEGORIES.includes(suspect.category)
      ? 'Not classified: a name resembling a post-quantum algorithm is not evidence of one.'
      : 'Not classified: an unrecognised algorithm is not assumed to be quantum-safe.';
    const action = suspect
      ? `Correct the identifier to a standard name for ${suspect.label}; until then treat it as not quantum-safe.`
      : 'Identify the algorithm by a standard name (e.g. RSA-2048, ECDSA-P256, AES-256-GCM, ML-KEM-768); until then treat it as not quantum-safe.';
    const investigate = [action, ...evidenceInvestigation(assurance, null)];
    return {
      ...base,
      status: suspect ? 'insufficient_data' : 'not_assessed',
      classification: null,
      security_basis: 'unknown',
      classical_weakness: null,
      priority: null,
      algorithm: { original, canonical: null, family: null, category: null, standard: null, standard_status: null, components: [] },
      parameters: { key_size_bits: record.key_size_bits ?? null, curve_or_parameter_set: record.curve ?? null },
      identification_confidence: 'unknown',
      missing: ['recognised algorithm identifier', ...missingAssurance],
      conflicts: [],
      explanation: {
        identification, classification: classificationText, summary: classificationText, rationale: '', caveat: null,
        parameters: [], evidence: evidenceText, investigate,
      },
      recommended_action: investigate.join(' '),
    };
  }

  const a = analyze(id, record, role);
  const purposeConflict = purposeInfo !== undefined && record.purpose !== undefined
    && checkPurpose(id, purposeInfo.role, record.purpose, a);
  // Without a usable stated purpose, use the one the identifier implies or the algorithm's only use. Purpose is
  // reported missing only where it changes priority (public-key algorithms with several possible uses).
  const inferredRole = id.impliedRole ?? (id.roles.length === 1 ? id.roles[0] : undefined);
  const effectiveRole = (purposeConflict ? null : role) ?? inferredRole ?? null;
  if (record.purpose === undefined && inferredRole === undefined && id.category === 'shor_public_key') {
    a.missing.push('purpose');
  }
  a.missing.push(...missingAssurance);
  const classification = resolve(a);

  const priority = classification === null ? null
    : priorityFor(classification, a, effectiveRole, !purposeConflict && (purposeInfo?.longLived ?? false));
  const actions = actionFor(classification, id.category, id.family, a, effectiveRole, id.replacement ?? null);
  const summary = classification !== null
    ? classificationLabel(classification, a.basis, a.classicalWeakness !== null)
    : a.conflicts.length > 0
      ? 'Not classified: the record contains contradictory information, so no classification that could imply quantum safety is given.'
      : 'Not classified.';
  const rationale = classification === null && a.conflicts.length > 0 ? '' : a.rationale;
  const caveat = exposureCaveat(assurance, classification);
  const investigate = [...actions, ...evidenceInvestigation(assurance, classification)];
  const standardText = a.standard ? ` (${a.standard})` : '';

  return {
    ...base,
    status: classification === null ? 'insufficient_data' : 'assessed',
    classification,
    security_basis: a.basis,
    classical_weakness: a.classicalWeakness,
    priority,
    algorithm: {
      original, canonical: a.canonical, family: id.family, category: id.category, standard: a.standard,
      standard_status: id.standardStatus ?? null, components: [],
    },
    parameters: { key_size_bits: a.keySizeBits, curve_or_parameter_set: a.parameter },
    identification_confidence: confidenceOf(classification, a.missing, a.conflicts),
    missing: a.missing,
    conflicts: a.conflicts,
    explanation: {
      identification: original === a.canonical
        ? `Identified as ${a.canonical}${standardText}.`
        : `"${original}" identified as ${a.canonical}${standardText}.`,
      classification: [summary, rationale, caveat ?? ''].filter((t) => t !== '').join(' '),
      summary, rationale, caveat,
      parameters: a.notes,
      evidence: evidenceText,
      investigate,
    },
    recommended_action: investigate.join(' '),
  };
}

function assessComposite(
  record: Readonly<AssessmentRecord>, parts: readonly string[], base: Base, missingAssurance: string[], evidenceText: string,
): CryptoAssessment {
  const comps = parts.map((part) => {
    const id = part === '' ? undefined : identifyAlgorithm(part);
    if (id === undefined) return { part, id, analysis: undefined, classification: null };
    const analysis = analyze(id, {}, null);
    return { part, id, analysis, classification: resolve(analysis) };
  });
  type Comp = (typeof comps)[number];
  const label = (c: Comp): string => c.analysis?.canonical ?? (c.part === '' ? '(empty)' : `"${c.part}"`);
  const names = (cs: readonly Comp[]): string => cs.map(label).join(', ');
  const vulnerable = comps.filter((c) => c.classification === 'vulnerable');
  const pqc = comps.filter((c) => c.id && c.classification !== null && PQC_CATEGORIES.includes(c.id.category));
  const unknown = comps.filter((c) => c.classification === null);
  const uncovered = vulnerable.filter((v) => !pqc.some((p) => p.id?.roles.some((r) => v.id?.roles.includes(r))));
  const nonFinal = pqc.some((p) => p.id?.category === 'pqc_non_final');

  const missing = comps.flatMap((c) => (c.analysis?.missing ?? []).map((m) => `${label(c)} ${m}`));
  const conflicts = comps.flatMap((c) => (c.analysis?.conflicts ?? []).map((m) => `${label(c)}: ${m}`));
  for (const c of unknown) {
    if (c.id === undefined) missing.push(`recognised identifier for component ${label(c)}`);
  }
  const notes: string[] = [];
  if (record.key_size_bits !== undefined || record.curve !== undefined) {
    notes.push('key_size_bits/curve cannot be attributed to one component of a combined configuration and were not used.');
  }

  let classification: Classification | null;
  let rationale: string;
  if (unknown.length > 0) {
    // An unclassifiable component might be the one protecting (or weakening) the configuration, so neither a
    // vulnerable nor a safe verdict for the whole is established. Component findings stay visible.
    classification = null;
    rationale = `Combined configuration: component(s) ${names(unknown)} could not be classified, so the configuration is not classified.`
      + (vulnerable.length > 0 ? ` On its own, ${names(vulnerable)} is quantum-vulnerable.` : '');
  } else if (uncovered.length > 0) {
    classification = 'vulnerable';
    rationale = pqc.length === 0
      ? `Combined configuration with quantum-vulnerable ${names(vulnerable)} and no post-quantum component.`
      : `Combined configuration: no post-quantum component protects the function of ${names(uncovered)}, so it remains quantum-vulnerable despite ${names(pqc)}.`;
  } else if (vulnerable.length > 0) {
    classification = 'transitional';
    rationale = `Hybrid deployment: ${names(pqc)} ${nonFinal ? 'includes a component that is not a final standard' : 'is a final standard'}, `
      + `while ${names(vulnerable)} remains quantum-vulnerable. Protection depends on a correct combiner and no classical-only fallback; it is not inferred from the presence of a PQC component.`;
  } else {
    const weakest = comps.reduce<Classification>((w, c) =>
      (c.classification !== null && RANK[c.classification] < RANK[w] ? c.classification : w), 'post_quantum');
    classification = RANK[weakest] < RANK.transitional ? weakest : 'transitional';
    rationale = `Combined configuration of ${names(comps)}; the composition itself is not assessed, so it is never classified above transitional.`;
  }
  const allMissing = [...missing, ...missingAssurance];
  const concern: Concern = classification === 'transitional' && nonFinal ? 'non_final' : 'none';
  const classicalWeakness = comps.map((c) => c.analysis?.classicalWeakness ?? null).find((w) => w !== null) ?? null;
  const basis: SecurityBasis = 'composite';
  const priority = classification === null ? null
    : priorityFor(classification, { classicalWeakness, concern, basis }, base.purpose.role, false);
  const actions = actionFor(classification, 'composite', null,
    { classicalWeakness, concern, missing: allMissing, conflicts, basis }, base.purpose.role, null);
  const investigate = [...actions, ...evidenceInvestigation(record.evidence_assurance, classification)];
  const canonical = comps.map(label).join(' + ');
  const caveat = exposureCaveat(record.evidence_assurance, classification);
  const summary = classification === null ? 'Not classified.' : classificationLabel(classification, basis, classicalWeakness !== null);

  return {
    ...base,
    status: classification === null ? 'insufficient_data' : 'assessed',
    classification,
    security_basis: basis,
    classical_weakness: classicalWeakness,
    priority,
    algorithm: {
      original: record.algorithm, canonical, family: 'composite', category: 'composite', standard: null,
      standard_status: null,
      components: comps.map((c) => ({
        original: c.part, canonical: c.analysis?.canonical ?? null, classification: c.classification,
        security_basis: c.analysis?.basis ?? 'unknown',
      })),
    },
    parameters: { key_size_bits: null, curve_or_parameter_set: null },
    identification_confidence: confidenceOf(classification, allMissing, conflicts),
    missing: allMissing,
    conflicts,
    explanation: {
      identification: `"${record.algorithm}" identified as a combined configuration: ${canonical}.`,
      classification: [summary, rationale, caveat ?? ''].filter((t) => t !== '').join(' '),
      summary, rationale, caveat,
      parameters: [...notes, ...comps.flatMap((c) => c.analysis?.notes ?? [])],
      evidence: evidenceText,
      investigate,
    },
    recommended_action: investigate.join(' '),
  };
}

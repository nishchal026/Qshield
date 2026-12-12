/**
 * Algorithm catalogue: deterministic recognition of sanitized algorithm identifiers.
 *
 * Recognition is by anchored pattern only. A token that merely resembles a known name (a prefix, an extra
 * suffix, an unknown parameter) is never treated as that algorithm; at most it is reported as "suspected".
 * The original identifier is never rewritten: callers keep it and report the canonical name alongside it.
 */

export type AlgorithmCategory =
  /** Security rests on factoring or discrete logarithms: broken by Shor's algorithm. */
  | 'shor_public_key'
  /** Already weak or deprecated against classical attack. */
  | 'classically_broken'
  | 'symmetric_cipher'
  | 'hash'
  | 'mac'
  /** NIST FIPS 203 / 204 / 205. */
  | 'pqc_standard'
  /** NIST SP 800-208 stateful hash-based signatures (LMS/HSS, XMSS/XMSS^MT). */
  | 'pqc_stateful_hash'
  /** PQC that is not a final published standard: selected, draft, or historical candidate (see StandardStatus). */
  | 'pqc_non_final';

/**
 * Standards lifecycle. Only `final` is a published standard.
 * - final: published final standard (e.g. FIPS 203/204/205, SP 800-208, FIPS 197).
 * - draft: a public draft standard exists but is not final.
 * - selected: selected by NIST for standardisation; standard in development, no final (or confirmed draft) text.
 * - historical_candidate: a competition submission superseded by a standard (Kyber, Dilithium, SPHINCS+, Falcon).
 */
export type StandardStatus = 'final' | 'draft' | 'selected' | 'historical_candidate';

/**
 * Date the PQC lifecycle data below was last checked against NIST (csrc.nist.gov PQC standardization pages,
 * NIST IR 8547, NIST IR 8214C). As of this date: FIPS 203/204/205 final (13 Aug 2024); FN-DSA (FIPS 206) in
 * development, no published final standard; HQC selected 11 Mar 2025, its FIPS in development.
 * Re-check and update when NIST publishes FIPS 206 or the HQC FIPS.
 */
export const STANDARDS_STATUS_AS_OF = '2026-12-12';

export type AlgorithmFamily =
  | 'RSA' | 'DSA' | 'DH' | 'ElGamal' | 'ECDH' | 'ECDSA' | 'EdDSA' | 'ECC'
  | 'AES' | 'Camellia' | 'ChaCha20' | '3DES' | 'DES' | 'RC4' | 'Blowfish'
  | 'MD5' | 'MD4' | 'SHA-1' | 'SHA-2' | 'SHA-3' | 'SHAKE' | 'HMAC'
  | 'ML-KEM' | 'ML-DSA' | 'SLH-DSA' | 'LMS' | 'XMSS'
  | 'Kyber' | 'Dilithium' | 'SPHINCS+' | 'Falcon' | 'FN-DSA' | 'HQC';

/** What a record says the algorithm is used for, normalized from the free `purpose` token. */
export type PurposeRole =
  | 'signature' | 'key_establishment' | 'encryption' | 'hashing' | 'mac'
  /** Compatible with any algorithm: authentication and protocols (TLS, SSH) use several primitives. */
  | 'authentication' | 'protocol';

export interface IdentifiedAlgorithm {
  readonly family: AlgorithmFamily;
  readonly category: AlgorithmCategory;
  /** Canonical name of what the identifier states, e.g. `RSA-PSS`, `AES-256-GCM`, `ML-KEM-768`. */
  readonly canonical: string;
  /** Purposes this algorithm can serve. */
  readonly roles: readonly PurposeRole[];
  /** Purpose implied by the identifier itself (e.g. OAEP = encryption, PSS = signature). */
  readonly impliedRole?: PurposeRole;
  readonly standard?: string;
  readonly standardStatus?: StandardStatus;
  /** Key size stated inside the identifier (e.g. `RSA-4096`, `AES-128`). */
  readonly keySizeBits?: number;
  /** Curve (canonical) or raw parameter-set token stated inside the identifier. */
  readonly parameter?: string;
  /** Digest length (hashes, HMAC) or SHAKE security level. */
  readonly digestBits?: number;
  /** Hash named inside a signature or HMAC identifier. */
  readonly hash?: string;
  readonly mode?: string;
  /** For non-final PQC: what to use instead. */
  readonly replacement?: string;
}

export interface SuspectedAlgorithm {
  /** Family name the token resembles, for explanation only. */
  readonly label: string;
  readonly category: AlgorithmCategory;
}

/** Uppercase and drop `-`, `_` and `.` so `ML-KEM-768`, `ml_kem_768` and `MLKEM768` compare equal. */
export function normalizeToken(token: string): string {
  return token.toUpperCase().replace(/[-_.]/g, '');
}

/* ------------------------------------------------------------------ curves */

export type CurveForm = 'weierstrass' | 'montgomery' | 'edwards';

export interface CurveInfo {
  readonly name: string;
  /** Approximate group size in bits (classical strength is about half). */
  readonly bits: number;
  readonly form: CurveForm;
  /** key_size_bits values consistent with this curve. */
  readonly keySizes: readonly number[];
}

const weierstrass = (name: string, bits: number): CurveInfo => ({ name, bits, form: 'weierstrass', keySizes: [bits] });
const P192 = weierstrass('P-192', 192);
const P224 = weierstrass('P-224', 224);
const P256 = weierstrass('P-256', 256);
const P384 = weierstrass('P-384', 384);
const P521 = weierstrass('P-521', 521);
const K256 = weierstrass('secp256k1', 256);
const BP256 = weierstrass('brainpoolP256r1', 256);
const BP384 = weierstrass('brainpoolP384r1', 384);
const BP512 = weierstrass('brainpoolP512r1', 512);
const C25519: CurveInfo = { name: 'X25519', bits: 255, form: 'montgomery', keySizes: [255, 256] };
const C448: CurveInfo = { name: 'X448', bits: 448, form: 'montgomery', keySizes: [448] };
const E25519: CurveInfo = { name: 'Ed25519', bits: 255, form: 'edwards', keySizes: [255, 256] };
const E448: CurveInfo = { name: 'Ed448', bits: 448, form: 'edwards', keySizes: [448, 456] };

const CURVES = new Map<string, CurveInfo>([
  ['P192', P192], ['SECP192R1', P192], ['PRIME192V1', P192], ['NISTP192', P192],
  ['P224', P224], ['SECP224R1', P224], ['NISTP224', P224],
  ['P256', P256], ['SECP256R1', P256], ['PRIME256V1', P256], ['NISTP256', P256],
  ['P384', P384], ['SECP384R1', P384], ['NISTP384', P384],
  ['P521', P521], ['SECP521R1', P521], ['NISTP521', P521],
  ['SECP256K1', K256],
  ['BRAINPOOLP256R1', BP256], ['BRAINPOOLP384R1', BP384], ['BRAINPOOLP512R1', BP512],
  ['X25519', C25519], ['CURVE25519', C25519],
  ['X448', C448], ['CURVE448', C448],
  ['ED25519', E25519], ['EDWARDS25519', E25519],
  ['ED448', E448], ['EDWARDS448', E448],
]);

export function lookupCurve(token: string): CurveInfo | undefined {
  return CURVES.get(normalizeToken(token));
}

/** Named finite-field groups (RFC 7919 FFDHE, RFC 3526 MODP) -> modulus size. */
export function lookupFiniteFieldGroup(token: string): number | undefined {
  const m = /^(?:FFDHE|MODP)(\d{4})$/.exec(normalizeToken(token));
  const size = m?.[1] === undefined ? undefined : Number(m[1]);
  return size !== undefined && [1536, 2048, 3072, 4096, 6144, 8192].includes(size) ? size : undefined;
}

/* ------------------------------------------------------------------ hashes */

interface HashInfo { readonly name: string; readonly bits: number }

const HASHES = new Map<string, HashInfo>([
  ['SHA1', { name: 'SHA-1', bits: 160 }],
  ['SHA224', { name: 'SHA-224', bits: 224 }],
  ['SHA256', { name: 'SHA-256', bits: 256 }],
  ['SHA384', { name: 'SHA-384', bits: 384 }],
  ['SHA512', { name: 'SHA-512', bits: 512 }],
  ['SHA3224', { name: 'SHA3-224', bits: 224 }],
  ['SHA3256', { name: 'SHA3-256', bits: 256 }],
  ['SHA3384', { name: 'SHA3-384', bits: 384 }],
  ['SHA3512', { name: 'SHA3-512', bits: 512 }],
  ['MD5', { name: 'MD5', bits: 128 }],
]);

const alternation = (keys: Iterable<string>): string =>
  [...keys].sort((a, b) => b.length - a.length || a.localeCompare(b)).join('|');

const HASH = `(${alternation(HASHES.keys())})`;
const CURVE = `(${alternation(CURVES.keys())})`;
const MODE = '(GCMSIV|GCM|CCM8|CCM|CBC|CTR|ECB|CFB8|CFB128|CFB|OFB|XTS|KWP|KW|SIV|OCB|CMAC|GMAC)';

const hashName = (key: string | undefined): string | undefined => (key === undefined ? undefined : HASHES.get(key)?.name);
const int = (s: string | undefined): number | undefined => (s === undefined ? undefined : Number(s));

/* ------------------------------------------------------------------ PQC parameter sets */

export const ML_KEM_SETS: Readonly<Record<string, string>> = {
  '512': 'ML-KEM-512 (NIST security category 1)',
  '768': 'ML-KEM-768 (NIST security category 3)',
  '1024': 'ML-KEM-1024 (NIST security category 5)',
};
export const ML_DSA_SETS: Readonly<Record<string, string>> = {
  '44': 'ML-DSA-44 (NIST security category 2)',
  '65': 'ML-DSA-65 (NIST security category 3)',
  '87': 'ML-DSA-87 (NIST security category 5)',
};
/** SLH-DSA parameter sets as `<SHA2|SHAKE><128|192|256><S|F>` (FIPS 205 defines all twelve). */
export const SLH_DSA_SET = /^(SHA2|SHAKE)(128|192|256)([SF])$/;

/* ------------------------------------------------------------------ roles */

const PUBLIC_KEY_ALL: readonly PurposeRole[] = ['signature', 'key_establishment', 'encryption'];
const SIGNATURE: readonly PurposeRole[] = ['signature'];
const KEY_ESTABLISHMENT: readonly PurposeRole[] = ['key_establishment', 'encryption'];
const SYMMETRIC: readonly PurposeRole[] = ['encryption', 'mac'];
const HASHING: readonly PurposeRole[] = ['hashing', 'signature', 'mac'];
const MACING: readonly PurposeRole[] = ['mac', 'hashing'];

/* ------------------------------------------------------------------ builders */

type Spec = Omit<IdentifiedAlgorithm, 'category' | 'roles'> & Partial<Pick<IdentifiedAlgorithm, 'roles'>>;

const shor = (s: Spec): IdentifiedAlgorithm => ({ category: 'shor_public_key', roles: PUBLIC_KEY_ALL, ...s });
const ec = (family: 'ECDH' | 'ECDSA' | 'EdDSA' | 'ECC', canonical: string, curveKey: string | undefined,
  extra: Partial<Spec> = {}): IdentifiedAlgorithm => {
  const curve = curveKey === undefined ? undefined : CURVES.get(curveKey);
  const roles = family === 'ECDH' ? KEY_ESTABLISHMENT
    : family === 'ECDSA' || family === 'EdDSA' ? SIGNATURE : PUBLIC_KEY_ALL;
  return shor({ family, canonical: curve === undefined ? canonical : `${canonical} ${curve.name}`, roles,
    ...(curve === undefined ? {} : { parameter: curve.name }), ...extra });
};
const broken = (family: AlgorithmFamily, canonical: string, roles: readonly PurposeRole[], extra: Partial<Spec> = {}):
  IdentifiedAlgorithm => ({ family, canonical, category: 'classically_broken', roles, ...extra });
const symmetric = (family: 'AES' | 'Camellia' | 'ChaCha20', size: string | undefined, mode: string | undefined,
  standard?: string): IdentifiedAlgorithm => {
  const keySizeBits = family === 'ChaCha20' ? 256 : int(size);
  const canonical = [family, family === 'ChaCha20' ? undefined : size, mode].filter((p) => p !== undefined).join('-');
  return {
    family, canonical, category: 'symmetric_cipher', roles: SYMMETRIC,
    ...(keySizeBits === undefined ? {} : { keySizeBits }),
    ...(mode === undefined ? {} : { mode }),
    ...(mode === 'CMAC' || mode === 'GMAC' ? { impliedRole: 'mac' as const } : {}),
    ...(standard === undefined ? {} : { standard, standardStatus: 'final' as const }),
  };
};
const hash = (family: 'SHA-2' | 'SHA-3' | 'SHAKE', canonical: string, digestBits: number | undefined,
  standard: string): IdentifiedAlgorithm => ({
  family, canonical, category: 'hash', roles: HASHING, standard, standardStatus: 'final',
  ...(digestBits === undefined ? {} : { digestBits }),
});
const hmac = (hashKey: string | undefined): IdentifiedAlgorithm => {
  const h = hashKey === undefined ? undefined : HASHES.get(hashKey);
  return {
    family: 'HMAC', category: 'mac', roles: MACING, standard: 'NIST FIPS 198-1', standardStatus: 'final',
    canonical: h === undefined ? 'HMAC' : `HMAC-${h.name}`,
    ...(h === undefined ? {} : { hash: h.name, digestBits: h.bits }),
  };
};
const pqc = (family: 'ML-KEM' | 'ML-DSA' | 'SLH-DSA', param: string | undefined): IdentifiedAlgorithm => {
  const standard = family === 'ML-KEM' ? 'NIST FIPS 203' : family === 'ML-DSA' ? 'NIST FIPS 204' : 'NIST FIPS 205';
  return {
    family, category: 'pqc_standard', standard, standardStatus: 'final',
    roles: family === 'ML-KEM' ? KEY_ESTABLISHMENT : SIGNATURE,
    canonical: param === undefined ? family : `${family}-${param}`,
    ...(param === undefined ? {} : { parameter: param }),
  };
};
const nonFinal = (family: 'Kyber' | 'Dilithium' | 'SPHINCS+' | 'Falcon' | 'FN-DSA' | 'HQC', canonical: string,
  standardStatus: Exclude<StandardStatus, 'final'>, replacement: string, standard?: string): IdentifiedAlgorithm => ({
  family, canonical, category: 'pqc_non_final', standardStatus, replacement,
  roles: family === 'Kyber' || family === 'HQC' ? KEY_ESTABLISHMENT : SIGNATURE,
  ...(standard === undefined ? {} : { standard }),
});

type Rule = readonly [RegExp, (m: RegExpExecArray) => IdentifiedAlgorithm];
const re = (source: string): RegExp => new RegExp(`^${source}$`);

const RULES: readonly Rule[] = [
  /* RSA (integer factorisation) */
  [re('RSA(\\d{3,5})?'), (m) => shor({ family: 'RSA', canonical: m[1] ? `RSA-${m[1]}` : 'RSA',
    ...(m[1] ? { keySizeBits: Number(m[1]) } : {}) })],
  [re(`RSA(?:SSA)?PSS${HASH}?`), (m) => shor({ family: 'RSA', canonical: 'RSA-PSS', roles: SIGNATURE,
    impliedRole: 'signature', ...(m[1] ? { hash: hashName(m[1]) } : {}) })],
  [re(`RSA(?:SSA)?PKCS1(?:V15)?${HASH}?`), (m) => shor({ family: 'RSA', canonical: 'RSA-PKCS1-v1_5',
    ...(m[1] ? { hash: hashName(m[1]), impliedRole: 'signature' as const } : {}) })],
  [re(`RSA(?:ES)?OAEP(?:${HASH}|256|384|512)?`), () => shor({ family: 'RSA', canonical: 'RSA-OAEP',
    roles: KEY_ESTABLISHMENT, impliedRole: 'encryption' })],
  [re('RSAKEM'), () => shor({ family: 'RSA', canonical: 'RSA-KEM', roles: KEY_ESTABLISHMENT,
    impliedRole: 'key_establishment' })],
  [re(`${HASH}WITHRSA(?:ENCRYPTION)?`), (m) => shor({ family: 'RSA', canonical: `${hashName(m[1])}-with-RSA`,
    roles: SIGNATURE, impliedRole: 'signature', hash: hashName(m[1]) })],
  [re(`${HASH}WITHRSA(?:ANDMGF1|PSS)`), (m) => shor({ family: 'RSA', canonical: `${hashName(m[1])}-with-RSA-PSS`,
    roles: SIGNATURE, impliedRole: 'signature', hash: hashName(m[1]) })],
  [re('(RS|PS)(256|384|512)'), (m) => shor({ family: 'RSA', canonical: `${m[1]}${m[2]} (JOSE RSA ${m[1] === 'PS'
    ? 'PSS' : 'PKCS1-v1_5'})`, roles: SIGNATURE, impliedRole: 'signature', hash: `SHA-${m[2]}` })],

  /* Finite-field discrete logarithm */
  [re('DSA(\\d{3,5})?'), (m) => shor({ family: 'DSA', canonical: m[1] ? `DSA-${m[1]}` : 'DSA', roles: SIGNATURE,
    ...(m[1] ? { keySizeBits: Number(m[1]) } : {}) })],
  [re(`${HASH}WITHDSA`), (m) => shor({ family: 'DSA', canonical: `${hashName(m[1])}-with-DSA`, roles: SIGNATURE,
    impliedRole: 'signature', hash: hashName(m[1]) })],
  [re('(DH|DHE|FFDH|FFDHE|MODP|DIFFIEHELLMAN)(\\d{4})?'), (m) => shor({ family: 'DH', roles: KEY_ESTABLISHMENT,
    canonical: m[2] ? `${m[1] === 'FFDHE' || m[1] === 'MODP' ? m[1].toLowerCase() : 'DH-'}${m[2]}` : 'Diffie-Hellman',
    impliedRole: 'key_establishment', ...(m[2] ? { keySizeBits: Number(m[2]) } : {}) })],
  [re('ELGAMAL(\\d{4})?'), (m) => shor({ family: 'ElGamal', canonical: 'ElGamal', roles: KEY_ESTABLISHMENT,
    ...(m[1] ? { keySizeBits: Number(m[1]) } : {}) })],

  /* Elliptic-curve discrete logarithm */
  [re('(X25519|CURVE25519|X448|CURVE448)'), (m) => ec('ECDH', 'ECDH', m[1], { impliedRole: 'key_establishment' })],
  [re(`(?:ECDHE?|ECMQV)${CURVE}?`), (m) => ec('ECDH', 'ECDH', m[1], { impliedRole: 'key_establishment' })],
  [re(`ECIES${CURVE}?`), (m) => ec('ECDH', 'ECIES', m[1], { impliedRole: 'encryption' })],
  [re(`ECDSA${CURVE}?(?:WITH)?${HASH}?`), (m) => ec('ECDSA', 'ECDSA', m[1], m[2] ? { hash: hashName(m[2]) } : {})],
  [re(`${HASH}WITHECDSA`), (m) => ec('ECDSA', 'ECDSA', undefined, { hash: hashName(m[1]) })],
  [re('ES(256|384|512)'), (m) => ec('ECDSA', 'ECDSA', ({ '256': 'P256', '384': 'P384', '512': 'P521' } as const)[
    m[1] as '256' | '384' | '512'], { hash: `SHA-${m[1]}` })],
  [re('ES256K'), () => ec('ECDSA', 'ECDSA', 'SECP256K1', { hash: 'SHA-256' })],
  [re('EDDSA(?:ED)?(25519|448)?'), (m) => ec('EdDSA', 'EdDSA', m[1] ? `ED${m[1]}` : undefined)],
  [re('(ED25519|ED448)(?:PH|CTX)?'), (m) => ec('EdDSA', 'EdDSA', m[1])],
  [re(`(?:EC|ECC)${CURVE}?`), (m) => ec('ECC', 'ECC', m[1])],
  [re(CURVE), (m) => ec('ECC', 'ECC', m[1])],

  /* Symmetric ciphers */
  [re(`(?:TLS)?AES(128|192|256)?${MODE}?(?:SHA256|SHA384)?`), (m) => symmetric('AES', m[1], m[2], 'NIST FIPS 197')],
  [re(`CAMELLIA(128|192|256)?${MODE}?`), (m) => symmetric('Camellia', m[1], m[2])],
  [re('(?:X)?CHACHA20(?:POLY1305)?'), () => symmetric('ChaCha20', undefined, undefined, 'RFC 8439')],
  [re(`(?:3DES|TDES|TDEA|DESEDE3?|TRIPLEDES|DES3)(?:EDE)?${MODE}?`), () => broken('3DES', '3DES (TDEA)', SYMMETRIC)],
  [re(`DES${MODE}?`), () => broken('DES', 'DES', SYMMETRIC)],
  [re('(?:RC4|ARCFOUR)(\\d{2,4})?'), () => broken('RC4', 'RC4', SYMMETRIC)],
  // Blowfish (Schneier, 1993): 64-bit block cipher; key length does not change the block-size weakness.
  // The short OpenSSL name is accepted only with a mode (BF-CBC); a bare "BF" is ambiguous and stays unidentified.
  [re(`(?:BLOWFISH(?:\\d{2,3})?${MODE}?|BF${MODE})`), () => broken('Blowfish', 'Blowfish', SYMMETRIC)],

  /* Hashes */
  [re('MD5'), () => broken('MD5', 'MD5', HASHING)],
  [re('MD4'), () => broken('MD4', 'MD4', HASHING)],
  [re('SHA1'), () => broken('SHA-1', 'SHA-1', HASHING)],
  [re('SHA2?(224|256|384|512)'), (m) => hash('SHA-2', `SHA-${m[1]}`, Number(m[1]), 'NIST FIPS 180-4')],
  [re('SHA512(224|256)'), (m) => hash('SHA-2', `SHA-512/${m[1]}`, Number(m[1]), 'NIST FIPS 180-4')],
  [re('SHA2'), () => hash('SHA-2', 'SHA-2', undefined, 'NIST FIPS 180-4')],
  [re('SHA3(224|256|384|512)?'), (m) => hash('SHA-3', m[1] ? `SHA3-${m[1]}` : 'SHA-3', int(m[1]), 'NIST FIPS 202')],
  [re('SHAKE(128|256)'), (m) => hash('SHAKE', `SHAKE${m[1]}`, Number(m[1]), 'NIST FIPS 202')],

  /* MACs */
  [re(`HMAC(?:WITH)?${HASH}?`), (m) => hmac(m[1])],
  [re('HS(256|384|512)'), (m) => hmac(`SHA${m[1]}`)],

  /* Standardised post-quantum (exact family names; parameter validated by the engine) */
  [re('MLKEM(\\d{1,5})?'), (m) => pqc('ML-KEM', m[1])],
  [re('MLDSA(\\d{1,5})?'), (m) => pqc('ML-DSA', m[1])],
  [re('SLHDSA((?:SHA2|SHAKE)?(?:\\d{3})?[SF]?)'), (m) => pqc('SLH-DSA', m[1] === '' ? undefined : m[1])],
  [re('(?:LMS|HSS|HSSLMS)'), () => ({ family: 'LMS', canonical: 'LMS/HSS', category: 'pqc_stateful_hash',
    roles: SIGNATURE, standard: 'NIST SP 800-208 (RFC 8554)', standardStatus: 'final' })],
  [re('XMSS(MT)?'), (m) => ({ family: 'XMSS', canonical: m[1] ? 'XMSS^MT' : 'XMSS', category: 'pqc_stateful_hash',
    roles: SIGNATURE, standard: 'NIST SP 800-208 (RFC 8391)', standardStatus: 'final' })],

  /* PQC that is not a final published standard */
  [re('(?:CRYSTALS)?KYBER(512|768|1024)?(?:DRAFT\\d*)?'), (m) =>
    nonFinal('Kyber', `Kyber${m[1] ?? ''} (historical candidate)`, 'historical_candidate', 'ML-KEM (NIST FIPS 203)')],
  [re('(?:CRYSTALS)?DILITHIUM([235])?'), (m) =>
    nonFinal('Dilithium', `Dilithium${m[1] ?? ''} (historical candidate)`, 'historical_candidate', 'ML-DSA (NIST FIPS 204)')],
  [re('SPHINCS(?:\\+|PLUS)?((?:SHA2|SHAKE|HARAKA|SHA256)\\d{3}[SF](?:SIMPLE|ROBUST)?)?'), () =>
    nonFinal('SPHINCS+', 'SPHINCS+ (historical candidate)', 'historical_candidate', 'SLH-DSA (NIST FIPS 205)')],
  [re('FALCON(512|1024)?'), (m) =>
    nonFinal('Falcon', `Falcon${m[1] ? `-${m[1]}` : ''} (historical candidate)`, 'historical_candidate',
      'ML-DSA (NIST FIPS 204) or SLH-DSA (NIST FIPS 205); FN-DSA only once FIPS 206 is final')],
  [re('FNDSA(512|1024)?'), (m) =>
    nonFinal('FN-DSA', `FN-DSA${m[1] ? `-${m[1]}` : ''}`, 'selected',
      'ML-DSA (NIST FIPS 204) or SLH-DSA (NIST FIPS 205) while FIPS 206 is not final', 'NIST FIPS 206, in development, not final')],
  [re('HQC(128|192|256)?'), (m) =>
    nonFinal('HQC', `HQC${m[1] ? `-${m[1]}` : ''}`, 'selected', 'ML-KEM (NIST FIPS 203)',
      'NIST FIPS for HQC, in development, not final')],
];

/** Exact recognition. Returns undefined for anything not matched in full. */
export function identifyAlgorithm(token: string): IdentifiedAlgorithm | undefined {
  const n = normalizeToken(token);
  for (const [pattern, build] of RULES) {
    const m = pattern.exec(n);
    if (m) return build(m);
  }
  return undefined;
}

const SUSPECT_PREFIXES: readonly (readonly [string, string, AlgorithmCategory])[] = [
  ['MLKEM', 'ML-KEM', 'pqc_standard'], ['MLDSA', 'ML-DSA', 'pqc_standard'], ['SLHDSA', 'SLH-DSA', 'pqc_standard'],
  ['KYBER', 'Kyber', 'pqc_non_final'], ['DILITHIUM', 'Dilithium', 'pqc_non_final'],
  ['SPHINCS', 'SPHINCS+', 'pqc_non_final'], ['FALCON', 'Falcon', 'pqc_non_final'],
  ['FNDSA', 'FN-DSA', 'pqc_non_final'], ['HQC', 'HQC', 'pqc_non_final'],
  ['XMSS', 'XMSS', 'pqc_stateful_hash'],
  ['ECDSA', 'ECDSA', 'shor_public_key'], ['ECDH', 'ECDH', 'shor_public_key'], ['EDDSA', 'EdDSA', 'shor_public_key'],
  ['ED25519', 'EdDSA', 'shor_public_key'], ['ED448', 'EdDSA', 'shor_public_key'],
  ['X25519', 'ECDH', 'shor_public_key'], ['X448', 'ECDH', 'shor_public_key'],
  ['RSA', 'RSA', 'shor_public_key'], ['DSA', 'DSA', 'shor_public_key'],
  ['CAMELLIA', 'Camellia', 'symmetric_cipher'], ['CHACHA', 'ChaCha20', 'symmetric_cipher'],
  ['AES', 'AES', 'symmetric_cipher'], ['HMAC', 'HMAC', 'mac'],
  ['SHAKE', 'SHAKE', 'hash'], ['SHA3', 'SHA-3', 'hash'], ['SHA', 'the SHA family (version unspecified)', 'hash'],
];

/** A token that starts like a known family but did not match exactly. Never used to classify. */
export function suspectAlgorithm(token: string): SuspectedAlgorithm | undefined {
  const n = normalizeToken(token);
  const hit = SUSPECT_PREFIXES.find(([prefix]) => n.startsWith(prefix));
  return hit === undefined ? undefined : { label: hit[1], category: hit[2] };
}

/** Named hybrid key-establishment groups (IANA TLS names and common drafts) -> component identifiers. */
const NAMED_HYBRIDS = new Map<string, readonly string[]>([
  ['X25519MLKEM768', ['X25519', 'ML-KEM-768']],
  ['SECP256R1MLKEM768', ['secp256r1', 'ML-KEM-768']],
  ['SECP384R1MLKEM1024', ['secp384r1', 'ML-KEM-1024']],
  ['X25519KYBER768DRAFT00', ['X25519', 'Kyber768']],
  ['X25519KYBER768', ['X25519', 'Kyber768']],
  ['SECP256R1KYBER768DRAFT00', ['secp256r1', 'Kyber768']],
]);

/**
 * Splits a composite identifier into components: a named hybrid group, or tokens joined with `+`
 * (e.g. `X25519+ML-KEM-768`). Returns undefined for a single-algorithm identifier.
 */
export function splitComposite(token: string): readonly string[] | undefined {
  const named = NAMED_HYBRIDS.get(normalizeToken(token));
  if (named) return named;
  if (!token.includes('+') || identifyAlgorithm(token)) return undefined;
  return token.split('+');
}

/* ------------------------------------------------------------------ purpose */

const PURPOSES = new Map<string, PurposeRole>([
  ...['DIGITALSIGNATURE', 'SIGNATURE', 'SIGNING', 'SIGN', 'CODESIGNING', 'FIRMWARESIGNING', 'CERTIFICATESIGNING',
    'CERTSIGN', 'DOCUMENTSIGNING', 'NONREPUDIATION'].map((k) => [k, 'signature'] as const),
  ...['KEYEXCHANGE', 'KEYAGREEMENT', 'KEYESTABLISHMENT', 'KEYENCAPSULATION', 'KEM', 'KEYTRANSPORT']
    .map((k) => [k, 'key_establishment'] as const),
  ...['ENCRYPTION', 'DATAENCRYPTION', 'ENCRYPT', 'CONFIDENTIALITY', 'KEYWRAP', 'KEYWRAPPING', 'KEYENCIPHERMENT',
    'DATAENCIPHERMENT'].map((k) => [k, 'encryption'] as const),
  ...['HASH', 'HASHING', 'DIGEST', 'MESSAGEDIGEST', 'INTEGRITY', 'CHECKSUM'].map((k) => [k, 'hashing'] as const),
  ...['MAC', 'MESSAGEAUTHENTICATION', 'HMAC'].map((k) => [k, 'mac'] as const),
  ...['AUTHENTICATION', 'AUTH', 'CLIENTAUTH', 'SERVERAUTH'].map((k) => [k, 'authentication'] as const),
  ...['TLS', 'SSH', 'IPSEC', 'VPN', 'PROTOCOL'].map((k) => [k, 'protocol'] as const),
]);

/** Signatures whose validity must outlive the arrival of a quantum adversary. */
const LONG_LIVED = new Set(['CODESIGNING', 'FIRMWARESIGNING', 'CERTIFICATESIGNING', 'CERTSIGN', 'DOCUMENTSIGNING',
  'NONREPUDIATION']);

export function classifyPurpose(purpose: string): { role: PurposeRole | 'unrecognised'; longLived: boolean } {
  const n = normalizeToken(purpose);
  return { role: PURPOSES.get(n) ?? 'unrecognised', longLived: LONG_LIVED.has(n) };
}

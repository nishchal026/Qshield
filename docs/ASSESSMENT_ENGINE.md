# Cryptographic assessment engine (Phase 2.1, revised after the quality review)

`assessRecord` (`src/rules/assessRecord.ts`) runs a deterministic, evidence-aware engine (`src/rules/crypto/`).
The API contract is unchanged.

| File | Role |
|---|---|
| `src/rules/crypto/catalog.ts` | Identifier normalisation, anchored recognition rules, curves, PQC parameter sets, standards lifecycle, purposes, named hybrids |
| `src/rules/crypto/engine.ts` | `assessCryptography(record) → CryptoAssessment`: parameters, conflicts, classification, security basis, evidence, priority, explanations |
| `src/rules/assessRecord.ts` | `RecordAssessor` (signature unchanged); maps `CryptoAssessment` → v1 `AssessmentResult` |

## Contract (unchanged)

**Input:** one `AssessmentRecord` per call: `record_id`, `component_id`, `algorithm` (a token),
optional `key_size_bits`, `curve`, `purpose` and `evidence_assurance` (`capability | declared | used | observed`;
absent means unknown).

**Output:** `AssessmentResult`, exactly `record_id`, `component_id`, `status`
(`assessed | insufficient_data | not_assessed`), `priority` (`low | medium | high | null`),
`reason` (1–500 characters) and `recommended_action` (1–500 characters, or `null`). No fields were added. The
frontend adapter checks these keys exactly.

`assessCryptography` returns the richer `CryptoAssessment`. Later modules should consume this rather than parse
`reason`. The original identifier is always kept in `algorithm.original`.

## Classification and security basis

The API's three categories are coarse, so each assessment also carries a `security_basis` that keeps different
kinds of "safe" apart:

| `security_basis` | Meaning | Possible `classification` |
|---|---|---|
| `standardised_pqc` | Final published PQC standard: FIPS 203/204/205, SP 800-208 | `post_quantum` |
| `non_final_pqc` | PQC design that is not a final standard (selected, draft or historical candidate) | `transitional` |
| `classical_symmetric` | Classical cipher or MAC; quantum search (Grover) only reduces the margin | `post_quantum` (256-bit), `transitional` |
| `classical_hash` | Classical hash function; quantum search only reduces generic margins | `post_quantum` (≥384-bit, SHAKE256), `transitional` |
| `quantum_vulnerable_public_key` | Broken by Shor's algorithm (RSA, DH, DSA, ElGamal, all elliptic-curve algorithms) | `vulnerable` |
| `classically_weak` | Already weak against conventional attack (DES, 3DES, RC4, MD5, MD4, SHA-1) | `vulnerable` |
| `composite` | Hybrid or combined configuration | any; never `post_quantum` |
| `unknown` | Not identified | none |

`classical_weakness` is reported separately. For example, RSA-1024 has basis `quantum_vulnerable_public_key`
and also a classical weakness.

**Limitation of the three-category API.** `post_quantum` covers both ML-KEM and AES-256 or SHA-384, which are
very different claims. The `reason` text keeps them apart:

- Standardised PQC: "Classified post_quantum: a standardised post-quantum algorithm."
- Classical algorithms: "Classified post_quantum (API category): a classical symmetric/hash algorithm with
  sufficient quantum security strength, not a post-quantum (PQC) algorithm like ML-KEM."

Consumers that need the distinction must use `security_basis`. The current wire format has no field for it. A
future additive contract change (a MINOR version bump) could expose it.

### Rules

| Input | Result |
|---|---|
| RSA, DH/FFDHE/MODP, DSA, ElGamal, ECDH/ECDHE/ECIES/X25519/X448, ECDSA, EdDSA, any EC curve | vulnerable at every key size and curve |
| DES, 3DES, RC4, MD5, MD4, SHA-1 | vulnerable (classically weak). Exception: SHA-1/MD5 with purpose `mac`/`hmac` is transitional (deprecated), because collision attacks do not break HMAC |
| AES / Camellia 128 or 192 bits; ChaCha20, AES/Camellia 256 bits | transitional; post_quantum (classical symmetric). A missing or invalid size gives `insufficient_data` |
| SHA-224/256, SHA-512/224, SHA-512/256, SHA3-224/256, SHAKE128; SHA-384/512, SHA3-384/512, SHAKE256 | transitional; post_quantum (classical hash) |
| HMAC-SHA-256, HMAC-SHA-1/MD5; HMAC-SHA-384/512 | transitional; post_quantum. A key under 256 bits caps HMAC at transitional |
| ML-KEM-512/768/1024, ML-DSA-44/65/87, SLH-DSA (12 sets), LMS/HSS, XMSS/XMSS^MT | post_quantum (final standards). An invalid parameter set gives `insufficient_data` |
| FN-DSA, HQC, Kyber, Dilithium, SPHINCS+, Falcon | transitional (non-final, see lifecycle) |
| Anything else | `not_assessed`, never assumed safe |

Recognition is anchored. Identifiers are compared after uppercasing and removing `-`, `_` and `.`, and must match
a rule in full. Look-alike names (`MLKEMish`, `FN-DSA-768`, `HQC-999`) are never classified.

## Standards lifecycle (`algorithm.standard_status`)

| Status | Meaning | Algorithms |
|---|---|---|
| `final` | Published final standard | ML-KEM (FIPS 203), ML-DSA (FIPS 204), SLH-DSA (FIPS 205), all published 13 Aug 2024; LMS/XMSS (SP 800-208); AES, SHA-2, SHA-3, HMAC |
| `draft` | Public draft standard, not final | none at present (supported for when FIPS 206 or the HQC FIPS reaches public draft) |
| `selected` | Selected by NIST; standard in development | FN-DSA (FIPS 206, in development); HQC (selected 11 Mar 2025, FIPS in development) |
| `historical_candidate` | NIST competition submission superseded by a standard | Kyber, Dilithium, SPHINCS+, Falcon (round 3) |

Only `final` counts as a published standard. Falcon and FN-DSA are kept separate: `Falcon` is the historical
candidate, and `FN-DSA` is the algorithm being standardised.

The status was checked against NIST sources on the date in `STANDARDS_STATUS_AS_OF` (`2026-12-12`). Those
sources were the NIST PQC standardization pages, NIST IR 8547 and NIST IR 8214C. As of that date NIST lists FIPS
206 as in development with no final standard, and the HQC FIPS as under development. No public draft of either
could be confirmed. When NIST publishes either one, update its entry in `catalog.ts` (`selected` → `draft` →
`final`) and the date.

## Hybrids and combinations

A hybrid or combined configuration is never `post_quantum`.

- **Unrecognised component:** the whole configuration is `insufficient_data`, because the unknown part might be
  the one that protects it. Any vulnerable component stays named in the explanation and in `components[]`.
- **Unprotected function:** if a quantum-vulnerable component's function (key establishment or signature) is not
  covered by any PQC component, the result is vulnerable. For example, in `ECDHE+ML-DSA-65` the signature scheme
  does not protect key exchange.
- **Covered hybrid:** if every vulnerable component's function is covered, the result is transitional. Priority
  is low when the PQC component is a final standard and medium otherwise.
- **No vulnerable components:** the result is capped at transitional, because the composition itself is not
  assessed.

## Contradictory and incomplete data

- **Conflicts block safety claims.** Conflicts include key sizes or digest lengths stated differently, a curve the
  algorithm doesn't use, an invalid parameter set, or a purpose the algorithm cannot serve. They are always
  listed, and they block every classification except vulnerable.
- **When vulnerable survives a conflict.** It survives only because every reading of the record is
  quantum-vulnerable. The algorithm's identity establishes this, not the disputed parameter.
- **No findings from disputed parameters.** A conflicting key size or curve yields no key size, curve or
  `classical_weakness`. For example, `RSA-4096` with `key_size_bits: 1024` is not reported as a weak 1024-bit key.
- **Contradictory purposes are ignored for priority.** Priority falls back to the purpose the identifier implies,
  or the algorithm's only use. The long-lived-signature escalation is not applied.
- **Missing parameters never add findings.** Missing parameters never add findings beyond what the algorithm's
  identity establishes. They are listed under `missing` and lower `identification_confidence`.

## Evidence assurance

`evidence.establishes` separates four things the evidence might or might not show:

| Assurance | capability | deployment | observed_use | verified_implementation |
|---|---|---|---|---|
| absent | unknown | not_established | not_established | not_established |
| `capability` | reported | not_established | not_established | not_established |
| `declared` | reported | claimed | not_established | not_established |
| `used` | reported | reported | not_established | not_established |
| `observed` | reported | reported | reported (scan/discovery data, not verified by Qshield) | not_established |

`verified_implementation` is always `not_established`, because the v1 record cannot carry verification.

- **Assurance never changes the classification or the priority.** Earlier, `capability` lowered priority. That
  rule was removed, because a supported-only record does not show that a vulnerable algorithm is unused, and
  supported algorithms can be negotiated or downgraded to.
- **Supported-only records get a negotiation check.** For vulnerable algorithms with `capability` assurance, the
  action asks whether the algorithm is deployed or can be negotiated.
- **Non-vulnerable results carry a caveat.** The caveat says the result does not show that quantum-vulnerable
  algorithms are no longer used. Unless assurance is `used` or `observed`, it also says use is not established.
- **Absent assurance is unknown.** It is reported as missing and never treated as `capability`.

## Priority (deterministic)

- **Vulnerable:** high if classically weak (from consistent data only); high for key establishment, encryption or
  an unknown purpose (data can be harvested now and decrypted later); medium for signatures; high for long-lived
  signatures (code, firmware, certificate or document signing).
- **Transitional:** low, or medium for non-final PQC (including hybrids with a non-final component), deprecated
  HMAC, ECB or a classical weakness.
- **Post-quantum:** low, or medium for ECB mode.

## Confidence

`identification_confidence` uses the existing `Confidence` levels with no numeric score. It reflects only how
completely and consistently the record identifies the algorithm:

- `unknown`: not classified.
- `low`: conflicts present.
- `medium`: a classification-relevant parameter is missing.
- `high`: otherwise.

Evidence assurance, purpose and safety do not contribute to it.

## Explainability and the 500-character `reason`

`explanation` provides:

- `identification`
- `summary` (the classification and its basis)
- `rationale`
- `caveat`
- `parameters`
- `evidence`
- `investigate`

`reason` is assembled by priority and printed in natural order:

1. Always kept: the identification, the summary, any conflicts, any missing information, and the evidence sentence.
2. Then the rationale.
3. Then the caveat.
4. Then the parameter notes.

Sentences are never cut. Tests check that conflicts, missing information and evidence are never dropped.

## Frontend demo mode

The frontend's offline/demo adapter (`frontend/src/api/adapters.ts`, `mockAdapter.assessRecords`) does not call
or imitate this engine. It applies the same payload validation as live mode and returns `not_assessed` for every
record. The reason starts "Demo mode (offline simulation): not assessed…", says that no classification is given
and that it is not a verified finding, and the action points to live mode. Results are marked `mode: "mock"`;
only `mode: "real"` results come from this engine.

## Ruleset version

`ASSESSMENT_RULESET` (`src/rules/crypto/engine.ts`) names the rule set (`qshield-crypto-rules`), its version and the
standards-status date. Stored CBOM ingestions record it, so a stored assessment stays attributable to the rules
that produced it. Bump the version on any change that can alter a classification, priority or explanation.

**2.2.0 (Phase 2.4.1):** Blowfish is catalogued (`Blowfish`, `Blowfish-CBC`, `Blowfish128`, OpenSSL `BF-CBC`; a bare
`BF` stays unidentified). It is a legacy cipher with a 64-bit block, exposed to birthday-bound attacks on long-lived
keys (Sweet32, CVE-2016-6329), and not a NIST-approved block cipher: classification `vulnerable`, security basis
`classically_weak`, at any key length. It was previously `not_assessed` (unknown algorithm). Stored assessments are
not rewritten: CBOM ingestions keep the result and ruleset version they were produced with. Nothing yet detects that
the current ruleset would assess a stored entry differently: automatic reassessment (`Reassessor`) is not implemented
and is planned for roadmap phase 07. (Phase 01 only invalidates a stored crypto-asset `quantum_risk`/`confidence` when
its facts are edited through `PATCH /crypto-assets/:id`.)

## Limitations

- The engine assesses one record at a time. Conflicts between records for the same component are not yet detected.
- LMS and XMSS parameter sets are recorded but not validated.
- Lifecycle data is static and dated (`STANDARDS_STATUS_AS_OF`) and must be updated by hand when NIST publishes.
- Some rules are policy choices: AES-128/192 and SHA-256 are marked transitional against the CNSA 2.0 level,
  although NIST still accepts them. Organisations with a different policy may want different thresholds.
- Classification reflects only what the record states. It does not verify implementations, FIPS validation,
  protocol negotiation or deployment.

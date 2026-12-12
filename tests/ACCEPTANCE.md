# Required Express integration tests

1. Two records with same component_id, distinct record_id -> two matching results in input order; `assessRecord` called twice.
2. Missing optional fields, including evidence_assurance -> request accepted and undefined/unknown reaches rule; never default to capability.
3. Separate capability and used records -> each reaches rule with original assurance.
4. Duplicate record IDs -> validation error.
5. key_size_bits 0, negative, fractional, string, boolean -> rejected.
6. Missing/blank required fields -> rejected.
7. Extra field with `/fake/CONFIDENTIAL/finance/private.key` -> rejected; secret absent from HTTP response AND captured application logs.
8. Unknown root-level fields -> rejected.
9. Raw CycloneDX 1.6 JSON request -> rejected.
10. multipart/form-data uploads -> rejected (no upload route added).
11. Swapping a test assessRecord function changes output without endpoint changes.
12. Existing authentication/authorization applies to new endpoint.
13. Empty array, malformed JSON, request size and record-count boundaries -> safe errors.
14. Existing regression test suite remains green.

Record actual results; no tests have been run against the unknown Express app from this starter kit.

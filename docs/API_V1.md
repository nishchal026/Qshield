# API v1

JSON only. All responses carry `X-Request-Id` (a well-formed incoming one is reused). No auth in Phase 1 (bind to localhost).

## GET /health
`200 {"status":"ok","service":"qshield-api","contract_version":"1.0.0"}`

## POST /api/v1/assess  (alias: POST /assess, from contract v0.2)
Request: `{"records":[Record, ...]}` — 1..1000 records, body ≤ `BODY_LIMIT` (default 256kb).

| Field | Req | Rule |
|---|---|---|
| record_id | yes | `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`, unique in request |
| component_id | yes | same pattern; may repeat |
| algorithm | yes | `^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$` |
| key_size_bits | no | positive integer |
| curve, purpose | no | same pattern as algorithm |
| evidence_assurance | no | `capability`\|`declared`\|`used`\|`observed`; absent = unknown (never defaulted) |

Unknown fields at any level are rejected. Patterns exclude `/`, `\`, spaces, quotes and code punctuation, so paths and snippets cannot be smuggled in allowed fields.

Response `200`: `{"results":[{record_id, component_id, status, priority, reason, recommended_action}]}` — one per record, input order. Phase 1: `not_assessed`, `null`, `"Assessment rules are pending."`, `null`.

## Errors
`{"error":{"code","message","request_id","issues?":[{"path","reason"}]}}` — submitted values and unknown key names are never echoed or logged.

| Status | code |
|---|---|
| 400 | `validation_failed`, `invalid_json`, `raw_cbom_not_accepted` |
| 404 | `not_found` |
| 413 | `payload_too_large` |
| 415 | `unsupported_media_type` (multipart, form, text, missing type) |
| 500 | `assessment_failed` (rule threw / invalid rule output), `internal_error` |

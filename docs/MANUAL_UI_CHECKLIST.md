# QShield V2 — Manual UI Checklist

Use this before a demo or after a change. Start a fresh environment first: `npm.cmd run demo:stop`, delete
`data\dev-demo.db*`, then `npm.cmd run demo:start`. Enterprise UI: http://127.0.0.1:5173. Supplier (Helix) UI:
http://127.0.0.1:5174. All data is fictional.

The column "Automated 2026-12-13" records what the headless-Edge script (driven over the Chrome DevTools Protocol, no
added dependency) checked on that date against a fresh seeded database: 26/26 checks passed. **Rows marked "manual"
were not automated. Count them as done only after a person has checked them.** Tick the last column yourself.

## A. Every route (enterprise UI, live mode)

For each route: the page loads without a red error panel, shows a "Live data" or live heading (not the demo dataset),
and the browser console has no errors other than the expected ones listed in section E.

| Route | Must show | Automated 2026-12-13 | ✔ |
|---|---|---|---|
| `/` Executive Overview | "Foray National Bank", budget INR 30 lakh, deadline 2027-03-29 | Name checked | |
| `/onboarding` Organization Setup | Foray profile; saving a change shows success and a new revision | Render only; saving is manual | |
| `/discovery` External Discovery | CycloneDX import "available"; CryptoDrishti and active discovery "Not connected"; Import history | Yes | |
| `/inventory` | Assessed assets with classification and evidence freshness | Render | |
| `/inventory/cbom` | Supplier list; local parse preview; nothing sent before approval | Render; ingestion manual | |
| `/suppliers` | Helix Core Banking with readiness, risk and explanation | Yes | |
| `/digital-twin` | Graph with Helix nodes coloured by propagated risk | Render | |
| `/risk` | "Propagated quantum risk"; blast-radius picker | Yes | |
| `/blockers` | 6 blockers, 2 critical | Render; counts manual | |
| `/simulation` | Baseline week 15 / 2027-04-19 / INR 20 lakh / Deadline exceeded | Yes (backend baseline) | |
| `/command-centre` | Week 15, Plan editor, optimizer recommends "Upgrade: Helix priority PQC upgrade package" | Yes | |
| `/passport` | "Quantum Readiness Passport", "Signing: Ed25519", trust store | Yes | |
| `/trust-network` | Invitations sent, Helix Accepted | Yes | |
| `/evidence` | Requests sent, Evidence shared with you | Yes | |
| `/threat-radar` | "Advisory feed: not connected", Recent reassessment runs | Yes | |
| `/action-centre` | Derived actions with entity, reason, priority and source | Yes | |
| `/reports` | Migration Decision Report, "Week 11 · 2027-03-22", "INR 28 lakh", "Fictional demo data" | Yes | |
| `/privacy` | "Live consent state (backend)" with grants and authorizations | Yes | |

## B. Flagship Impact Simulation (`/simulation`)

| Check | Expected | Automated 2026-12-13 | ✔ |
|---|---|---|---|
| Decision → Delay | Week 15, 2027-04-19, INR 20 lakh, Deadline exceeded | Baseline only; scenario select is manual | |
| Decision → Upgrade | Week 11, 2027-03-22, INR 28 lakh, Feasible | Manual (API smoke checked) | |
| Decision → Replace | Week 10, 2027-03-15, INR 34 lakh, Over budget | Manual (API smoke checked) | |
| Budget 35 (lakh) with Replace | Feasible | Manual (API smoke checked) | |
| Deadline 2027-04-19 with Delay | Feasible | Manual (API smoke checked) | |
| Budget 19 | No alternative feasible | Manual (API smoke checked) | |
| Change several controls quickly | Only the newest result is shown; a loading state appears; no stale result flashes back | Manual | |
| Reload the page after experimenting | Baseline unchanged (simulations never write) | Manual (API smoke checked) | |
| Amounts | INR in lakh, e.g. "INR 28 lakh"; never "$" or raw paise | Manual | |

## C. Phase 03 workflows

| Check | Expected | Automated 2026-12-13 | ✔ |
|---|---|---|---|
| Passport: Sign passport for Helix core ledger | "Passport signed and stored" | Yes | |
| Verify | "Valid", issuer trusted | Yes | |
| Verify a tampered copy | "Invalid signature" | Yes | |
| Export JSON, then "Verify a passport file" with that file | Valid; a hand-edited file → Invalid signature | Manual | |
| Revoke with a reason, then Verify | "Revoked" | Manual (API smoke checked) | |
| Trust Network: Create invitation | One-time `qsi_…` code shown once, with a copy button; not shown again after reload | Manual (API smoke checked) | |
| Supplier UI: respond with the code | Relationship appears on both sides | Manual (seeded relationship checked) | |
| Supplier UI `/evidence`: open request → choose evidence | Only requested kinds offered; internal questionnaire not offered | Yes | |
| Preview exactly what will be shared | Exact JSON payload; Approve disabled until the box is ticked | Yes | |
| Approve and share | Grant appears under "Grants you issued" | Yes | |
| Enterprise UI: open the package | Exactly the 2 approved records | Yes | |
| Supplier UI: Revoke; enterprise opens again | Refused: "The supplier revoked this grant …" | Yes | |
| Decline a request with a reason | Status "declined" on both sides | Manual | |
| Discovery: record authorization (attestation box required) → import the demo CBOM | Payload preview before sending; job "completed"; new assets with declared provenance | Manual (API smoke checked) | |
| Threat Radar: Run reassessment | New run listed with trigger "manual" and its changes | Manual | |
| Reports: Export JSON / Export CSV / Print | Files download; CSV opens in a spreadsheet without formulas executing; print shows only the report | Manual | |
| Action Centre: Export CSV | Same rows as on screen | Manual | |
| Command Centre plan editor: Helix ledger cost 3 → 4 lakh, Save | Total cost INR 20 → 21 lakh; restore 3 → INR 20 lakh | Yes | |
| Plan editor: add a dependency that creates a cycle | Refused with the cycle message; schedule unchanged | Manual | |

## D. Authorization and failure states

| Check | Expected | Automated 2026-12-13 | ✔ |
|---|---|---|---|
| Stop the API, then reload any page | Error message, **no demo data substituted** | Manual | |
| Supplier UI pages needing permissions it lacks | Neutral "Not available for this API key (needs …)", not a red error | Yes (expected 403 probes logged) | |
| Privacy & Settings → switch to demo mode | Pages show the fictional demo dataset clearly labelled; switching back shows live data | Manual | |
| Open 5173 with a different origin header (foreign site) | Dev proxy refuses (403) | API smoke checked | |

## E. Expected console noise (not defects)

- `favicon.ico` 404 on both dev servers (pre-existing; there is no favicon).
- 403 responses on the supplier UI where a page probes an endpoint the Helix key may not use (e.g. discovery). The
  page shows a neutral "not available for this key" note.

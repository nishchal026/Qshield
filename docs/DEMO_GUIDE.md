# QShield V2 — Live Demo Guide (2–3 minutes)

**Everything shown is synthetic.** "Foray National Bank", "Helix Core Banking", "Nimbus HSM Systems", "Cipherline
Networks", "Sentinel Identity" and "Apex Card Processing" are fictional organizations created by `scripts/seed-demo.ts`.
Every cost and duration is a fictional estimate (`estimate_source: fictional_demo`). No real enterprise, supplier,
network or vulnerability is involved, and nothing is scanned. The *calculations* are real: every number below comes
from the backend engines working on that fictional data, not from hard-coded values.

QShield is a hackathon prototype with development-grade authentication. It is not production software.

## 0. Before the demo (about 5 minutes, once)

Requirements: Windows with PowerShell 5.1+, Node.js **>= 22.13** (the validation runs used Node 26.15.0), and the
repository checked out. Nothing is installed globally and the execution policy is not changed.

```powershell
cd D:\path\to\Qshield-Dev
npm.cmd ci
cd frontend; npm.cmd ci; cd ..
npm.cmd run demo:start
```

`demo:start` (`scripts/start-demo.ps1`):

1. checks Node and `node_modules` (add `-Install` to run `npm.cmd ci` for you), and refuses to start if port 3000,
   5173 or 5174 is already in use (it never kills anything);
2. creates two local-dev API keys and a passport signing key under `.qshield\demo\` (git-ignored, 0600, never
   printed; the existing ones are reused on later runs);
3. seeds `data\dev-demo.db` **only if that file does not exist**: fictional Foray (enterprise, `t-foray/org-foray`)
   plus the fictional Helix supplier workspace (`t-helix/org-helix`) with an accepted invitation and one open evidence
   request. An existing database is used unchanged, and data is never reset automatically;
4. starts the API on `http://127.0.0.1:3000`, the **enterprise UI** on `http://127.0.0.1:5173` and the **supplier UI**
   (Helix) on `http://127.0.0.1:5174`, each Vite server with its own dev auth proxy (the key stays server-side, never in
   the browser), then opens the enterprise UI.

Check: `http://127.0.0.1:3000/health` returns `{"status":"ok","service":"qshield-api","contract_version":"1.5.0"}`.

For a clean rehearsal: `npm.cmd run demo:stop`, then delete `data\dev-demo.db*` yourself, then `npm.cmd run demo:start`.
Options: `-Database <path>`, `-ApiPort`, `-WebPort`, `-SupplierWebPort`, `-NoSupplierWorkspace`, `-NoBrowser`.

Open both UIs in two browser windows side by side: enterprise (5173) on the left, supplier (5174) on the right.

## 1. Walkthrough (enterprise UI, http://127.0.0.1:5173)

| # | Navigate to (left sidebar) | Show / do | Expected result |
|---|---|---|---|
| 1 | **Executive Overview** | The organization header | "Foray National Bank" (fictional), live data badge, not demo |
| 2 | Overview → constraints, or **Organization Setup** | Budget and deadline | Budget **INR 30 lakh**, deadline **2027-03-29**: 12 weeks from the planning start 2027-01-04 |
| 3 | **Cryptographic Inventory** | Asset table | 7 recorded assets, each classified by the assessment engine (4 quantum-vulnerable), with evidence freshness and provenance |
| 4 | **Supplier Intelligence**, then **Digital Twin** | Readiness table, dependency graph | 5 suppliers: Helix and Cipherline `not_ready` with critical risk; Apex `insufficiently_assessed` (unknown is uncertainty, not safety). The graph shows recorded edges coloured by propagated risk |
| 5 | **Migration Blockers** | Top critical blocker | "Retail payments (critical impact) depends on quantum-vulnerable cryptography … Helix core ledger 2026.4 → Helix Core Banking (fictional)", plus the high blocker "Helix … commits (claimed) to pqc ready by 2027-04-19, after the migration deadline 2027-03-29" |
| 6 | **Impact Simulation** | Baseline card "Baseline (stored plan)" | The stored plan assumes Helix's announced 4-week slip: **week 15, 2027-04-19, INR 20 lakh, Deadline exceeded** |
| 7 | Same page, decision "Helix core ledger: response to the announced 4-week slip" → **Delay** | Scenario card | Same as baseline: week 15, 2027-04-19, INR 20 lakh, **Deadline exceeded** |
| 8 | Same select → **Upgrade: Helix priority PQC upgrade package** | Scenario card recalculates (backend, newest response wins) | **Week 11, 2027-03-22, INR 28 lakh, Feasible** |
| 9 | Same select → **Replace: migrate the ledger to an alternative vendor** | Scenario card | **Week 10, 2027-03-15, INR 34 lakh, Over budget** |
| 10 | **Command Centre** | "Lowest-cost feasible combination of alternatives" | Optimizer recommends **Upgrade** (the only feasible option within INR 30 lakh and 2027-03-29), with the search boundary disclosed |
| 11 | **Quantum Passport** (if time) | Choose Helix core ledger → **Sign passport** → **Verify** → **Verify a tampered copy** | "Passport signed and stored"; verification **Valid** (Ed25519, issuer trusted); tampered copy **Invalid signature**. Say: a valid signature proves who signed it and that it was not altered. It does **not** prove the claims are true or that Helix is quantum-safe, and Ed25519 itself is not post-quantum |
| 12 | **Evidence Requests** on both UIs | See below | Privacy-preserving evidence collection |

Optional what-ifs on Impact Simulation (all computed by the backend, never stored): set **Budget (lakh INR)** to `35`
→ Replace becomes feasible; set **Deadline** to `2027-04-19` → Delay becomes feasible (and the optimizer recommends it);
set budget `19` → no feasible alternative. Reload the page: the stored plan is unchanged.

### Step 12: privacy-preserving evidence collection (about 40 seconds)

1. **Supplier UI (5174) → Evidence Requests → Incoming requests.** Foray's request asks for a supplier attestation and
   a document. Choose the two offered records. The internal questionnaire is **not offered**, because Foray did not ask
   for that kind. Click **Preview exactly what will be shared**: this is the exact JSON that will leave Helix's trust
   boundary (no source code, raw CBOM, paths or keys).
2. **Approve and share** stays disabled until you tick "I approve sharing exactly this package …". Tick it and approve:
   this creates a consent record and a grant that expires automatically.
3. **Enterprise UI (5173) → Evidence Requests → Evidence shared with you.** Open the package: exactly the 2 previewed
   records.
4. **Supplier UI → Grants you issued → Revoke.** Back on the enterprise UI, opening the package is now refused
   ("The supplier revoked this grant. The evidence is no longer available."). Revocation takes effect for every later read.

Key message: raw CBOMs are parsed in the browser and only sanitized inventories are sent. Suppliers share named
evidence through explicit, scoped, expiring and revocable grants. Missing or stale evidence is reported as uncertainty.

## 2. Recovery from common failures

| Symptom | Cause | Recovery |
|---|---|---|
| `demo:start` says a port is in use | An earlier demo or another app is running | `npm.cmd run demo:stop`; if still busy, close that app yourself (the script never kills unknown processes) or pass `-ApiPort/-WebPort/-SupplierWebPort` |
| `npm.ps1 cannot be loaded` | Execution policy | Use `npm.cmd` (as above); do not change the policy |
| UI shows "The live analysis could not be loaded" (or a 401 message) | API not running, or a token over 30 days old | Check `/health`; restart with `demo:start` (it warns when a token is over 28 days old). Expired keys: stop, delete only `.qshield\demo\enterprise.token` and `supplier.token`, start again (new keys are created; the passport signing key and trust store are kept) |
| "Sign passport" disabled / 503 `passport_signing_unavailable` | Signing key missing | Restart via `demo:start` (it provisions the key), or run `npm.cmd run passport:create-key` and set `QSHIELD_PASSPORT_SIGNING_KEY_FILE` |
| Supplier inbox empty / request already fulfilled | The database was used for an earlier rehearsal | Stop, delete `data\dev-demo.db*`, start (reseeds); or show the existing grant and its history |
| Scenario numbers differ from the table | The plan was edited in the plan editor | Restore the task cost/duration, or reseed as above. The numbers are computed, so edits change them by design |
| Blank page on 5174 | The supplier workspace was skipped | Start without `-NoSupplierWorkspace` on a fresh database |

## 3. Backup procedure (only if the live run fails; it does not replace the live demo)

1. **API-only fallback** (same engines, no UI): with the API running,
   ```powershell
   $h = @{ Authorization = "Bearer $((Get-Content .qshield\demo\enterprise.token -Raw).Trim())" }
   $p = 'http://127.0.0.1:3000/api/v1/migration/plans/plan-foray-pqc'
   (Invoke-RestMethod "$p/schedule" -Headers $h).data.evaluation | Select-Object completion_week, completion_date, total_cost_minor, feasibility
   (Invoke-RestMethod "$p/optimize" -Method Post -Headers $h -ContentType 'application/json' -Body '{}').data.recommended.labels
   ```
   (`total_cost_minor` is paise: 200000000 = INR 20 lakh.) Do not paste the token anywhere; it never needs to be shown.
2. **Recorded evidence**: run `npm.cmd test` (687 tests, about 15 s). `tests/migrationApi.test.ts`,
   `tests/phase03Operations.test.ts` and `tests/livePhase03.test.ts` assert the flagship numbers on the seeded data.
3. **Screenshots** taken during your own rehearsal can illustrate the flow. Label them as rehearsal captures, not as
   the live demonstration.

## 4. After the demo

`npm.cmd run demo:stop` stops only the processes `demo:start` recorded (process id plus start time). The database and
keys stay on disk. Delete `data\dev-demo.db*` and `.qshield\demo\` yourself if you want them gone. Never commit either.

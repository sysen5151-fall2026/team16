# R4 verification | Team 16

The product change is commit 4011256, tree b70ebc8, based on 5af412a. The source tree ID in the Innoslate results identifies the exact classroom build tested locally before publication. [VVT.0](https://cloud.innoslate.com/cornell/p/687/test-center/322133) contains 99 cases. All-99.csv records 14 original passes, 79 additional passes, 3 partial evaluations, 1 blocked evaluation and 2 unrun operational studies. Allocation.csv lists the function and interface dependencies. These are scoped evaluations. A clean regression run alone does not decide an operational case.

## Reproduce from the repository root

Use Node 22 or newer and Python 3. Tests use the Node standard library and temporary files. No live orders, passwords, real restaurant data or AI model are required.

~~~text
node classroom-demo/build.mjs
node --test tests/*.test.js
node --test classroom-demo/tests/*.test.cjs
node verification/r4/probes.mjs
node verification/r4/extended.mjs
node verification/r4/queue.mjs
python verification/r4/pilot.py --test
~~~

The first two replay tools write local JSON in the ignored evidence directory. The last numeric field on their summary lines counts mismatches and must be zero. The recorded run produced 274 checks over 343 calls and 596 checks over 856 calls including setup. Launch the application with node classroom-demo/serve.mjs and open http://127.0.0.1:5173. Set PANTRI_MODEL_ENABLED to 0 for offline operation. The classroom launcher enables strict controls. Legacy tests use the factory compatibility mode. Use strict mode for the case replays. The local role picker cannot establish real identities.

## Scope and evidence

- P-AVT.05 and .07, P-VT.03 and P-PCR.IO.03 require stock and history limitations, full calculation precision and explicit ingredient units. Inventory uncertainty cannot stand in for a confirmed zero.
- P-AVT.12 uses a single-use release issued by support for a specific collection. See [UC.11](../../classroom-demo/docs/use-cases/uc-11-recovery-partner-processes-waste-collection-request.md). The browser trial created REC-1000 in a disposable store.
- P-VT.08, .23, .26 and .29 distinguish the scope of a request from its effect. Each site has a dedicated data file and an independent server-side session context. The allow and deny sets are in oracle.json. The extended runner adds policy changes, cross-site sessions and separate supplier visibility. A foreign supplier with list permission can receive an empty list.
- P-AVT.19 and P-PCR.IO.14 require observation of both reads and writes. The local journal reloads the 100 most recent entries. Operational monitoring requires separate checks.
- P-VT.17, P-AVT.21, P-VT.30 and P-PCR.SW.03 require exact comparison and explicit recovery boundaries. There are 55 inventory entries and 6 purchase entries per site in the reference subset. The initial restricted export included unrelated drafts. The final check limits it to the source draft, one order, two replies, the receipt and six decisions. Staff identity and time in SR.09 are controlled server fixtures. Explicit revision floors and unresolved dispatch lists require authoritative input from the custodian.
- The queue experiment uses a synchronized file write, rename and local worker thread. It compares retained approval to dispatch only, with four warm-ups followed by 30 alternating pairs. Replaying an entry after dispatch must keep a single send. This experiment does not implement a production queue. It leaves both 100-iteration Innoslate runs and the held-out traces unchanged.
- The inclusive November 1–2 dates used in the probe remain provisional. P-AVT.06 stays blocked pending agreement. P-VT.09, P-V.DFR.02 and P-VT.01 remain in progress. No team member, customer or independent reader has been signed off by this automation.

## Operating-time intake

P-VT.28 and P-V.PCR.SW.01 require 28 consecutive monitored days per site. The self-test of pilot.py uses fictitious rows only. Copy the two CSV headers in this folder to an independent location. Use UTC days and split at each outage, observation, role or workflow change. Use nonoverlapping half-open minute intervals covering 0 through 1440. Include CLOSED intervals and list required workflows separated by a vertical bar. Preserve a calendar approval reference. Provide one observation per open interval and workflow with state up or down, purchase attribution 0 or 1 and two distinct references. Treat all unresolved periods as unknown. Agree on sampling, outage attribution, clock conversion, operator identity and exclusions before using the calculator. A custodian must check that every pilot site appears and verify the references against source logs.

Run python verification/r4/pilot.py calendar.csv observations.csv. The script counts each unavailable minute once per site. It compares system downtime against 1% and purchase-attributable downtime against 0.15%. A gap withholds both conclusions. A calculated result never records acceptance automatically.

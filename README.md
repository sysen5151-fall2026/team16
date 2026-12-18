# PANTRI restaurant workspace

Team 16's integrated classroom product lives in [classroom-demo](classroom-demo/README.md). It serves the glass workspace and REST API from Node, shares one seeded JSON file across demo roles, and can use a local Ollama model for grounded explanations. It needs Node.js 22 or later and no npm packages.

Windows (PowerShell):

~~~powershell
npm.cmd run seed --prefix classroom-demo
npm.cmd start --prefix classroom-demo
npm.cmd test --prefix classroom-demo
~~~

macOS or Linux (Terminal):

~~~bash
npm run seed --prefix classroom-demo
npm start --prefix classroom-demo
npm test --prefix classroom-demo
~~~

Open [PANTRI](http://127.0.0.1:5173) after starting the service. See the [setup and demonstration scripts](classroom-demo/README.md), the [three-minute classroom route](docs/DEMO_SCRIPT.md), the [model baseline](classroom-demo/docs/model-baseline.md) and the [integration verification](docs/integration-verification.md).

---

## R4 verification

Run [the R4 replay](verification/r4/README.md) for the strict server checks and evidence boundaries. For recovery requests, first issue a matching one-use code in the PANTRI Support role. See [the recovery walkthrough](classroom-demo/docs/use-cases/uc-11-recovery-partner-processes-waste-collection-request.md).

## Repository-level tests

The repository root also holds the tests of the earlier increments listed below. Continuous integration runs them on every push (Ubuntu, Node 22, Python 3.12), together with the classroom tests.

~~~bash
npm test
python3 -m pip install PyYAML==6.0.3
python3 -m unittest discover -s tests -p 'test*.py' -v
~~~

On Windows, use `npm.cmd test` and `python` in place of `python3`.

## Earlier increments (history, not the final product)

The files below record how the product reached its final form. They are kept for traceability to the course milestones and are not part of the final classroom product. Their own scope statements, such as "only the normal UC.1 path", describe those milestones, not the release in [classroom-demo](classroom-demo/README.md).

| Increment | Files | Notes |
| --- | --- | --- |
| Milestone 1 walking skeleton (UC.1 normal path, offline) | `PANTRI_Milestone1.html`, `SPEC.md`, `src/core.js`, `src/app.js`, `src/template.html`, `model/`, `samples/`, `tools/build.py` | Open the HTML in a browser. Rebuild with `python3 tools/build.py`. [Traceability](docs/traceability.md), [test report](docs/TEST_REPORT.md), [AI provenance](docs/AI_PROVENANCE.md) |
| Function architecture increment (October 23, 2026) | `src/architecture`, `contracts/api-v1.json`, `contracts/generated` | Run `npm run demo:architecture`. [Route table](docs/route-table.md), [traceability](docs/FUNCTION_ARCHITECTURE_TRACEABILITY.md), [test report](docs/FUNCTION_ARCHITECTURE_TEST_REPORT.md) |
| PMC2 purchase product | `PANTRI_PMC2.html`, `tools/build_pmc2.py` | In-memory prototype with simulated supplier input. Rebuild with `python3 tools/build_pmc2.py`. [Readiness notes (Chinese)](docs/PMC2_READINESS_ZH.md) |
| Original classroom Drive app used for the PMC2 video | `PANTRI_App.html` | UI and logic unchanged; four function and ICOM comments added. [Audit (Chinese)](docs/ORIGINAL_APP_AUDIT_ZH.md) |

# PANTRI restaurant workspace

PANTRI helps a restaurant team track ingredients, approve purchases, record waste and coordinate recovery from a shared local workspace. Managers and restaurant staff can also ask for information about current records through Ask PANTRI.

## Run on Windows

Use PowerShell on Windows 11 with Node.js 22 or later, Git, and Edge or Chrome. The product runs with Node's standard library and its bundled synthetic dataset. There are no npm packages to install.

~~~powershell
git clone https://github.com/sysen5151-fall2026/team16.git
cd team16
npm.cmd run seed --prefix classroom-demo
npm.cmd start --prefix classroom-demo
~~~

The verified direct launch runs node classroom-demo/build.mjs followed by node classroom-demo/serve.mjs from the repository root.

## Run on macOS or Linux

Use Terminal with Node.js 22 or later, Git, and a current browser. The commands are the same, with `npm` in place of `npm.cmd`.

~~~bash
git clone https://github.com/sysen5151-fall2026/team16.git
cd team16
npm run seed --prefix classroom-demo
npm start --prefix classroom-demo
~~~

Open [PANTRI](http://127.0.0.1:5173) and choose **Restaurant Manager**. The sample dataset describes one restaurant on October 21, 2026. It begins with 132 tracked ingredients, 3 drafts, 7 ingredients with a primary Low stock status, and 8 kg of Sliced beef on hand. On first start, PANTRI seeds the data file automatically if it is missing.

The seven accounts across five roles share the data in `classroom-demo/data/pantri-state.json`. At sign-in or under **Switch role**, choose the supplier account for **Prime Foods**, **Fresh Fields Produce**, or **Pantry Supply Co.** Each supplier sees orders sent to its own organization. **Community Food Recovery** is the registered recovery partner available in the manager's request form. **Data tools → Reset data** resets the shared data for another run. Run the seed command with the app stopped when recreating data from PowerShell or Terminal.

## Start the local model

Install [Ollama](https://ollama.com/download) for Windows, macOS or Linux and start Ollama. Run these commands in PowerShell or Terminal before starting PANTRI.

~~~powershell
ollama pull qwen2.5:3b
ollama show qwen2.5:3b
~~~

The default [qwen2.5:3b tag](https://ollama.com/library/qwen2.5:3b) is Q4_K_M, 1.9 GB, model ID 357c53fb659c. PANTRI allows 60 seconds for background warmup and gives normal explanations 8 seconds by default. Each request keeps the model loaded for 10 minutes. The adapter calls only Ollama's loopback chat endpoint. Check the model and storage status at [PANTRI health](http://127.0.0.1:5173/api/health) or sign in as **PANTRI Staff**.

PANTRI can run with Node alone. If Ollama or the model is unavailable, the purchase draft and report panels show PANTRI's calculated explanations, and Ask PANTRI matches supported questions by keywords. To exercise that mode deliberately, stop PANTRI and start it with the following override.

~~~powershell
$env:PANTRI_MODEL_ENABLED = '0'
npm.cmd start --prefix classroom-demo
~~~

On macOS or Linux:

~~~bash
PANTRI_MODEL_ENABLED=0 npm start --prefix classroom-demo
~~~

Set PANTRI_MODEL_ENABLED to 1 for the local model. Other optional settings are PANTRI_DEMO_PORT (default 5173), PANTRI_DATA_FILE (path to the server's JSON), PANTRI_OLLAMA_URL (default http://127.0.0.1:11434), PANTRI_OLLAMA_MODEL (default qwen2.5:3b), and PANTRI_MODEL_TIMEOUT_MS (per chat call). The Ollama URL must be HTTP loopback.

## Demo scripts

| Segment | Actions |
| --- | --- |
| First minute | Manager verifies the overview and opens the Sliced beef draft, reviews the calculation, changes 4 kg to 5 kg and approves. |
| Second minute | Supplier confirms in the supplier workspace. Staff opens the pending receipt and records 5 kg. Inventory moves from 8 kg to 13 kg when the receipt is recorded. |
| Third minute | Staff records 1 kg waste, support issues a one-use code, the manager requests recovery, and partner accepts and records collection. Manager opens Today in Reports, then asks about Sliced beef and compares the 11 kg answer to Inventory. |

Use the detailed scripts for set-up, controls, expected values and modeled boundaries.

- [UC.1 Restaurant Manager Places Ingredient Order](docs/use-cases/uc-1-restaurant-manager-places-ingredient-order.md)
- [UC.2 Restaurant Manager Reviews Inventory Status](docs/use-cases/uc-2-restaurant-manager-reviews-inventory-status.md)
- [UC.11 Recovery Partner Processes Waste Collection Request](docs/use-cases/uc-11-recovery-partner-processes-waste-collection-request.md)

[Three-minute classroom route](../docs/DEMO_SCRIPT.md)

## Ask PANTRI

Sign in as **Restaurant Manager** or **Restaurant Staff**, close any open drawer or dialog, and select **Ask PANTRI** in the lower-right corner. Pick an example or enter a question in English, up to 300 characters.

| Role | Questions it can answer |
| --- | --- |
| Restaurant Manager | Stock on hand, usable and reserved quantities, low stock, expiration, purchase draft amounts and costs, sent order and receiving status, waste and recovery requests. |
| Restaurant Staff | Stock on hand, usable and reserved quantities, low stock, expiration and orders awaiting receiving. |

Try **How much sliced beef do we have?** PANTRI reports **8 kg** on hand after a fresh reset and **11 kg** after the full classroom route. It validates the local model's interpretation against the role, question and ingredient catalog and calculates the answer from the same records as the workspace. The label beneath the answer shows how PANTRI understood the question. If the model is unavailable or its interpretation fails validation, PANTRI uses keywords and catalog names. If it cannot match the question, it offers example questions or asks you to clarify the ingredient. Questions only read records. [Assistant design](../docs/adr/0009-ask-pantri-assistant.md)

## How the workspace works

~~~mermaid
flowchart LR
  UI["Restaurant workspace<br/>five roles"] <-->|"JSON and bearer session"| HTTP["Node REST API"]
  UI --- Panel["Ask PANTRI panel<br/>manager and restaurant staff"]
  Panel <-->|"question and sourced answer"| HTTP
  HTTP --> Access["Service continuity<br/>role authorization"]
  Access --> Work["Operational records, ingredient planning,<br/>purchase and recovery coordination,<br/>decision presentation"]
  Access --> Assistant["Read-only question route<br/>validation and keyword fallback"]
  Work -->|"validate and atomically replace"| Store["JSON current state and prior checkpoint"]
  Store -->|"role-scoped snapshot"| Assistant
  Assistant -->|"use domain and planning queries"| Work
  Assistant -->|"question, allowed intents, catalog names"| Ollama
  Ollama -->|"structured interpretation"| Assistant
  Work -->|"qualitative facts, no numbers"| Ollama["Local Ollama"]
  Ollama -->|"advice checked before display"| Work
~~~

The browser and server use the same domain and planning source. Manager approval persists the approved version before the dispatch request. Staff records physical receiving independently of supplier confirmation. A recovery reservation deducts available stock and a recorded pickup deducts on-hand stock.

PANTRI writes the calculated summary with every number. The local model adds one or two sentences of advice from qualitative facts only. The server rejects advice that contains a number, names another ingredient, instructs an order action or is too long, and then shows PANTRI's calculated guidance instead. Purchase quantities, approvals and inventory updates use deterministic domain functions. [HTTP contract](contracts/pantri-api.yaml) · [Model baseline](docs/model-baseline.md) · [Verification record](../docs/integration-verification.md)

## Verify

~~~powershell
npm.cmd test --prefix classroom-demo
npm.cmd test
~~~

On macOS or Linux:

~~~bash
npm test --prefix classroom-demo
npm test
~~~

The classroom tests rebuild the release bundle and exercise the workflows, API roles and continuity, guarded explanations, and assistant interpretation and fallback with local test stubs. For a local model timing run, stop PANTRI and run the following command. It unloads only qwen2.5:3b to measure cold requests.

~~~powershell
node classroom-demo/study/model-timing.mjs
~~~

With Ollama running, evaluate Ask PANTRI on the prepared questions from the repository root.

~~~powershell
node classroom-demo/study/assistant-eval.mjs
~~~

## Known limits and handover

**Sign in by role. Passwords are not used in this release.** Use the loopback service with the synthetic data. One restaurant and one PANTRI process own the file. Partner workspaces represent human actions in the classroom and do not send messages to real suppliers or recovery organizations. The support console shows service and model health, checkpoint metadata, and the recent operation/error log. The last 100 entries are read from the local .observations.jsonl journal after a restart. Store and retire that file alongside the state file. Resetting demo business data does not clear the journal.

### R4 collection walkthrough

Switch to **PANTRI Support**. Under **Authorize a collection** use a new code such as rec-001, batch-001, 1 kg, Community Food Recovery and the exact window **Today, 14:00–16:00**. Choose **Authorize**. Switch to Restaurant Manager, start a new recovery request, enter the same terms and the support code. The ticket can be consumed once. A different window, quantity or partner requires a new ticket. The process uses local demo roles, not identity verification. [Replay and control specifications](../verification/r4/README.md).

**Sessions and assistant history.** Sessions live in the service process. After a restart, the browser returns to sign-in when it detects the expired session. Select an account again to access the saved records. The assistant covers the English question types listed above and can ask you to rephrase ambiguous questions. Its conversation history clears on page reload or account change.

If the saved approval and order conflict, the service quarantines transaction writes. The manager can export the saved UTF-8 record and prior verified checkpoint for reconciliation, then use **Reload saved data** to revalidate a repaired file. The project team owns any manual reconciliation and storage recovery. Keep a secure copy of the data file if retaining the records and stop the service before moving or retiring its file. The application keeps no explanation cache on disk.

### Platform scope

Recorded verification runs were executed on Windows 11 (Node.js 22+/24.x, Edge, optional Ollama `qwen2.5:3b`). The Node.js standard-library service and browser UI use cross-platform APIs. Continuous integration runs both test suites on Ubuntu with Node 22. On December 18, 2026 the macOS commands above were run on a fresh checkout (Node 24.14.1): seed, start, the health check and both test suites passed. The recorded evidence in this repository remains the Windows runs.

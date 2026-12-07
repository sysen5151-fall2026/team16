# Chapter 13 release verification

The product under test is [0b834bcaa3b33abe3683aa95f0c5d3f045b762f6](https://github.com/sysen5151-fall2026/team16/tree/0b834bcaa3b33abe3683aa95f0c5d3f045b762f6). This evidence folder adds the replay verifier and captured observations on `main`; all runtime product source files remain byte-identical to that commit.

## Start from a fresh Windows directory

Requirements for the product are Git, Node.js and a browser. December 6 used Node 24.22.3 and Edge 158.0.4370.61. For the two optional replay commands install Python (verified with 3.14.6) and the pinned verifier dependencies. For live inference install and start [Ollama v0.40.16](https://github.com/ollama/ollama/releases/tag/v0.40.16) locally. Fetch qwen2.5:3b and confirm the displayed ID starts with 357c53fb659c. If the Ollama service uses a different loopback port, set PANTRI_OLLAMA_URL accordingly.

~~~powershell
git clone https://github.com/sysen5151-fall2026/team16.git team16-ch13
cd team16-ch13
git diff --exit-code 0b834bcaa3b33abe3683aa95f0c5d3f045b762f6 HEAD -- classroom-demo/src classroom-demo/server classroom-demo/build.mjs classroom-demo/serve.mjs classroom-demo/PANTRI_Final.html
node classroom-demo/server/seed.mjs
node classroom-demo/build.mjs
ollama pull qwen2.5:3b
ollama list
python -m pip install -r evidence/chapter13/requirements.txt
python evidence/chapter13/replay.py --repo . --output replay-local-off.json
python evidence/chapter13/replay.py --repo . --live --output replay-local-live.json
node classroom-demo/serve.mjs
~~~

The replay starts its own server with a new temporary data file and an ephemeral port. Use new output filenames on subsequent runs. The final command serves the interactive demo at http://127.0.0.1:5173. Check /api/health and confirm model status ready. Sign in as Restaurant Manager, reset the prepared data and follow the [actor script](../../docs/DEMO_SCRIPT.md). Stock stays at 8 kg after confirmation, increases to 13 at receiving, and falls to 12 at waste and 11 at pickup. Ask “How much sliced beef do we have?” and check the role, quantity and source label.

## Captured results

| Run | Contract evidence | Workflow result |
|---|---|---|
| [December 2, model disabled](dec02-model-off.json) | 29 operations, six cycles, 269 response samples | Reference for the interface table in the report |
| [December 6, model disabled](dec06-model-off.json) | 29 operations, six cycles, 269 response samples | Keyword interpretation and recorded inventory |
| [December 6, live Qwen](dec06-live.json) | 29 operations, one cycle, 69 response samples | Ready. Draft and assistant both reported model as the source. Final on-hand amount was 11 kg. |
| [December 6, Edge screen](dec06-browser.png) | New browser session after a separate live HTTP replay | Manager question displayed 11 kg on hand, 11 kg usable and 0 kg reserved, with the local-model source label. |
| [December 7, second-machine model disabled](dec07-second-machine-off.json) | 29 operations, six cycles, 269 response samples (Chen Ding, Windows 11, Node v24.14.1, Python 3.13.12) | Clean checkout; `calculated` / `keywords` sources; on-hand sequence 8 → 13 → 12 → 11 kg. |
| [December 7, second-machine live Qwen](dec07-second-machine-live.json) | 29 operations, one cycle, 69 response samples (Chen Ding, Windows 11, Ollama 0.40.21, Qwen `357c53fb659c`) | Ready. Draft (`318.7 ms`) and assistant (`303.8 ms`) both reported `model` as source; on-hand 8 → 13 → 12 → 11 kg. |

Each array in the operations object consists of HTTP status, elapsed milliseconds from request send through response-body read, and JSON response length in bytes. Each mode includes one negative access or origin check per operation. Figures refer to a single loopback host and synthetic records. Timings vary by runtime, machine and model warmup. The browser screenshot covers the final manager question. The complete December 6 transaction used the HTTP interface. The [November browser record](../../docs/integration-verification.md) covers the interactive workflow and the fixed set of 60 questions.

December 6 regression totals on this checkout were 81/81 classroom tests, 54/54 repository JavaScript tests and 25/25 Python tests. The portable Windows Ollama archive matched the vendor checksum 50fcf5ad54277f2fa5d173ebfc93bcb017adbc0c9ef2314daabc96ca9e6aa64e. The replay uses synthetic role accounts and publishes response measurements and selected business facts.

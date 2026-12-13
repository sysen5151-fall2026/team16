import { readFileSync, appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { controlRoutes, currentPolicy, requirePolicy } from './continuity/controls.mjs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { RESET_OPERATION_PREFIX } from '../src/domain.js';
import { assistantRoutes } from './assistant/routes.mjs';
import { createSessions, scopedState } from './continuity/access.mjs';
import { continuityRoutes } from './continuity/routes.mjs';
import { openState, resolveDataFile, storageStatus } from './continuity/storage.mjs';
import { createModelAdapter } from './model-adapter/index.mjs';
import { presentationRoutes } from './presentation/routes.mjs';
import { purchaseRoutes } from './purchasing/routes.mjs';
import { recordRoutes } from './records/routes.mjs';
import { recoveryRoutes } from './recovery/routes.mjs';
import { commandResult, forbidden, HttpError, identifier, readJson } from './validation.mjs';

const htmlFile = new URL('../PANTRI_Final.html', import.meta.url);
const allRoutes = [...continuityRoutes, ...recordRoutes, ...purchaseRoutes, ...recoveryRoutes, ...presentationRoutes, ...assistantRoutes];
const auditLimit = 100;

function createAudit(logger, journal, site, serviceRevision=0) {
  const entries = [];
  let gap=false;
  if (journal) {
    try {
      const saved=readFileSync(journal,'utf8').trim().split('\n').slice(-auditLimit).map(s=>JSON.parse(s));
      entries.push(...saved.filter(x=>x.restaurantId===site));
    } catch(error){ if(error.code!=='ENOENT'||serviceRevision>0)gap=true; }
  }
  return {
    record(event) {
      const key=event.event?.split(' ')[1]?.split('/')[2] || 'service';
      const source=({inventory:'P-F.0.1',observations:'P-F.0.1',reports:'P-F.0.2',drafts:'P-F.0.3',orders:'P-F.0.3',recoveries:'P-F.0.4',information:'P-F.0.5',snapshot:'P-F.0.5'})[key] || 'P-F.0.6';
      const entry={at:new Date().toISOString(),...event,...(journal?{source,restaurantId:site,taskId:randomUUID()}:{})};
      if(journal)try{appendFileSync(journal,JSON.stringify(entry)+'\n',{mode:0o600});}catch{gap=true;}
      if (entries.length >= auditLimit) entries.shift();
      entries.push(entry);
      logger(JSON.stringify(entry));
    },
    gap:()=>gap, recent: () => [...entries].reverse(),
  };
}

function json(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(payload));
}

function requestId(account, route, id, key) {
  const basis = JSON.stringify([account.id, route.method, route.path, id, key]);
  const prefix = route.path === '/api/demo/reset' ? RESET_OPERATION_PREFIX : 'api-';
  return prefix + createHash('sha256').update(basis).digest('hex');
}

function validateOrigin(request) {
  const origin = request.headers.origin;
  if (origin && origin !== 'http://' + request.headers.host) forbidden();
}

async function servePage(request, response, pathname) {
  if (request.method !== 'GET') return false;
  if (pathname === '/favicon.ico') {
    response.writeHead(204).end();
    return true;
  }
  if (pathname !== '/' && pathname !== '/PANTRI_Final.html') return false;

  try {
    const html = await readFile(htmlFile, 'utf8');
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    response.end(html);
  } catch {
    response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('PANTRI HTML is unavailable. Run npm start from classroom-demo.');
  }
  return true;
}

export function createPantriServer({
  dataFile, strict = false, restaurantId = 'restaurant-demo-1', minimumRevision=0, countContext, uncertainOrders=[],
  modelEnabled = process.env.PANTRI_MODEL_ENABLED !== '0',
  modelBaseUrl = process.env.PANTRI_OLLAMA_URL,
  modelName = process.env.PANTRI_OLLAMA_MODEL,
  modelTimeoutMs = Number(process.env.PANTRI_MODEL_TIMEOUT_MS ?? 8000),
  logger = console.log,
} = {}) {
  const file = resolveDataFile(dataFile);
  identifier(restaurantId,'Restaurant');
  const service = openState(file, restaurantId);
  const routes=strict ? [...allRoutes,...controlRoutes] : allRoutes;
  const sessions = createSessions();
  const audit = createAudit(logger,strict ? file+'.observations.jsonl' : null,restaurantId,service.getSnapshot().revision);
  const timeoutMs = Number.isInteger(modelTimeoutMs) && modelTimeoutMs >= 1 && modelTimeoutMs <= 60000
    ? modelTimeoutMs : 8000;
  const explain = createModelAdapter({
    enabled: modelEnabled, baseUrl: modelBaseUrl, model: modelName, timeoutMs,
    log: entry => audit.record({ ...entry, outcome: entry.fallback ? 'fallback' : 'ok' }),
  });

  const server = createServer({ requestTimeout: 15000 }, async (request, response) => {
    const started = performance.now();
    let chosen;
    let account;
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (await servePage(request, response, url.pathname)) return;
      validateOrigin(request);
      chosen = routes.find(item => item.method === request.method && item.matcher.test(url.pathname));
      if (!chosen) throw new HttpError(404, 'NOT_FOUND', 'That PANTRI route was not found.');

      if (chosen.roles) {
        account = sessions.getAccount(request.headers.authorization);
        if (!chosen.roles.includes(account.role)) forbidden();
      }
      if(strict && account){
        const selectors=url.searchParams.getAll('restaurantId');
        if(selectors.length>1 || (selectors.length===1 && selectors[0]!==restaurantId))forbidden();
        const policy=currentPolicy(service.getSnapshot());
        const requested=request.headers['x-pantri-policy'];
        if(requested!==undefined && requested!==String(policy.version)) forbidden();
        if(service.getSnapshot().revision<minimumRevision)throw new HttpError(503,'STALE_SNAPSHOT','Reconcile the latest confirmed revision.');
        if(chosen.path==='/api/storage/raw' || chosen.path==='/api/checkpoints/previous') requirePolicy(service.getSnapshot(),'export',policy.version);
      }
      if(strict && account && service.getProblem() &&
         !['/api/storage/raw','/api/demo/reset','/api/support','/api/snapshot'].includes(chosen.path))
        throw new HttpError(503,'QUARANTINE','Reconcile the saved data first.');
      const resource = chosen.matcher.exec(url.pathname)[1];
      const id = resource === undefined ? undefined : identifier(resource, 'Record');
      if(strict && chosen.path==='/api/orders/:id/dispatch' && uncertainOrders.includes(id))
        throw new HttpError(409,'RECONCILE','Confirm the external outcome before retrying.');
      const hasBody = chosen.method === 'POST' || chosen.method === 'PATCH';
      const write = hasBody && !chosen.readOnly;
      const body = hasBody ? await readJson(request) : undefined;
      if (write) identifier(body.operationId, 'Operation ID');

      if (write && account && chosen.path !== '/api/demo/reset' && service.getProblem()) {
        throw new HttpError(503, 'STORAGE_UNAVAILABLE', 'Saved data needs reconciliation before recording transactions.');
      }

      const state = service.getSnapshot();
      const payload = await chosen.handle({
        strict, countContext, account, body, id, state, service, sessions, audit, explain, query: url.searchParams,
        op: write && account ? requestId(account, chosen, id, body.operationId) : undefined,
        present(next, recordId) {
          return { account, state: scopedState(next, account), storage: storageStatus(service), recordId };
        },
        ...(write && { commit: work => commandResult(service.commit(current=>{
          const res=work(current);
          if(strict && res.ok && res.value!==current && ['orders','drafts'].includes(chosen.path.split('/')[2])){
            const s=res.value;
            const order=s.orders.find(o=>o.id===id || o.sourceDraftId===id);
            const draft=s.drafts.find(d=>d.id===(order?.sourceDraftId||id));
            const ledger=(s.purchaseLedger??=[]);
            const eventId=requestId(account,chosen,id,body.operationId);
            const previous=ledger.find(e=>e.orderId===order?.id && e.eventType.endsWith('/approval'));
            const approvalRef=chosen.path.endsWith('/approval') ? eventId : previous?.eventId??null;
            if(!ledger.some(e=>e.eventId===eventId)) ledger.push({eventId,restaurantId,actor:account.id,
              eventType:chosen.method+' '+chosen.path,at:new Date().toISOString(),
              draftId:draft.id,orderId:order?.id??null,version:order?.approvedVersion??draft.version,approvalRef,
              lines:structuredClone(order?.approvedLines??draft.lines),state:order?.supplierStatus??draft.status});
          }
          return res;
        })) }),
      });
      if (write || (strict && account)) audit.record({ type: 'operation', event: chosen.method + ' ' + chosen.path,
        ...(strict && account ? {recordRef:payload.recordId || id,revision:service.getSnapshot().revision}:{}),
        role: account?.role ?? payload.account?.role, outcome: 'ok', elapsedMs: Math.round(performance.now() - started) });
      json(response, chosen.path === '/api/sessions' ? 201 : 200, payload);
    } catch (error) {
      const own = error instanceof HttpError;
      const status = own ? error.status : 500;
      const code = own ? error.code : 'INTERNAL';
      const message = own ? error.message : 'PANTRI could not complete the request.';
      audit.record({
        type: 'operation', event: chosen ? chosen.method + ' ' + chosen.path : 'Unknown route',
        role: account?.role, outcome: 'rejected', code, elapsedMs: Math.round(performance.now() - started),
      });
      if (!request.complete) request.resume();
      if (!response.headersSent) json(response, status, { code, message });
      else response.end();
    }
  });
  if (modelEnabled) server.once('listening', () => {
    void explain.warmup();
  });
  return server;
}

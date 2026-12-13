import { validDate, recommendPurchase, getIngredientSummary, calculateReport, addDays } from '../../src/domain.js';
import { check, fields, findRecord, identifier, oneOf, text, version, route, forbidden } from '../validation.mjs';

export function currentPolicy(state) {
  return state.taskPolicy || { version: 1, restaurantId: state.restaurantId, tasks: ['collection', 'export', 'disposition'], start: state.demoDate, end: state.demoDate };
}
export function requirePolicy(state, task, revision) {
  const p = currentPolicy(state);
  if (p.restaurantId !== state.restaurantId || !p.tasks.includes(task) || p.version !== revision ||
      state.demoDate < p.start || state.demoDate > p.end) forbidden();
}
function scoped(body, state) {
  if (body.restaurantId !== state.restaurantId) forbidden();
}
function period(a,b) {
  check(validDate(a) && validDate(b) && a <= b && b <= addDays(a,365), 'Choose a valid period of up to 366 days.');
}
function change({commit, op}, apply) {
  return commit(s => {
    if (s.operations.includes(op)) return {ok:true, value:s};
    const next=structuredClone(s);
    apply(next);
    next.operations.push(op);
    return {ok:true, value:next};
  });
}
function setPolicy(ctx) {
  const {state,body,account}=ctx;
  fields(body,['operationId','version','restaurantId','start','end','tasks']);
  scoped(body,state);
  period(body.start,body.end);
  check(version(body.version) === currentPolicy(state).version+1 &&
    body.start<=state.demoDate && state.demoDate<=body.end,'The policy must be current and advance one version.');
  check(Array.isArray(body.tasks) && body.tasks.length && new Set(body.tasks).size === body.tasks.length,'Provide distinct task names.');
  body.tasks.forEach(t=>oneOf(t,['collection','export','disposition'],'Task'));
  const updated=change(ctx,s=>{s.taskPolicy={...body,actor:account.id};});
  return {policy:currentPolicy(updated)};
}
function command(ctx) {
  const {body:b,state,account,op}=ctx;
  fields(b,['operationId','restaurantId','commandId','task','policyVersion','batchId','partnerId','quantity','requestedWindow','reference']);
  scoped(b,state);
  const task=oneOf(b.task,['collection','export'],'Command');
  requirePolicy(state,task,version(b.policyVersion));
  const id=identifier(b.commandId,'Command');
  const prior=state.supportCommands?.find(x=>x.commandId===id);
  check(!prior || prior.operation===op,'Use a fresh command identifier.');
  if(task==='collection') {
    const batch=findRecord(state.batches,identifier(b.batchId,'Batch'),'Batch');
    check(Number.isFinite(b.quantity) && b.quantity>0 && b.quantity<=batch.quantity,'Invalid request quantity.');
    check(ctx.sessions.accounts.some(a=>a.role==='recovery' && a.name===b.partnerId),'Unknown partner.');
    text(b.requestedWindow,'Window',120);
  } else {
    check(['operational-records','purchase-history'].includes(b.reference),'Declare the export scope.');
  }
  const next=change(ctx,s=>{(s.supportCommands??=[]).push({...b,actor:account.id,operation:op});});
  return {recordId:id,command:next.supportCommands.find(c=>c.commandId===id)};
}
export function permission(state, id, task) {
  const cmd=state.supportCommands?.find(c=>c.commandId===id && c.task===task && c.restaurantId===state.restaurantId && c.actor==='support');
  if (!cmd) forbidden();
  requirePolicy(state,task,cmd.policyVersion);
  return cmd;
}
function disposition(ctx) {
  const {body:b,state,id,account}=ctx;
  fields(b,['restaurantId','commandId','operationId','reason','policyVersion','action']);
  scoped(b,state);
  requirePolicy(state,'disposition',version(b.policyVersion));
  const order=findRecord(state.orders,id,'Order');
  check(order.supplierStatus==='exception','Only an open exception can receive a disposition.');
  identifier(b.commandId,'Command');text(b.reason,'Reason',400);
  oneOf(b.action,['investigate','contact-supplier'],'Action');
  check(!state.orders.some(o=>o.dispositions?.some(d=>d.commandId===b.commandId)),'Command already recorded.');
  const next=change(ctx,s=>{
    const item=s.orders.find(o=>o.id===id);
    (item.dispositions??=[]).push({...b,actor:account.id,orderId:id,previous:item.followUp,at:new Date().toISOString()});
    item.followUp=b.action+' — '+b.reason;
  });
  return {decision:next.orders.find(o=>o.id===id).dispositions.at(-1)};
}
function observation(ctx) {
  const {state,body:b,op,account}=ctx;
  fields(b,['operationId','restaurantId','date','covers','opportunities','unavailable']);
  scoped(b,state);
  check(validDate(b.date) && b.date<=state.demoDate && [b.covers,b.opportunities,b.unavailable].every(n=>Number.isSafeInteger(n)&&n>=0) &&
    b.unavailable<=b.opportunities,'Provide the date, covers and both opportunity counts.');
  const next=change(ctx,s=>{
    const i=s.observations.findIndex(x=>x.date===b.date);
    if (i>=0) (s.observationHistory??=[]).push(s.observations.splice(i,1)[0]);
    s.observations.push({...b,recordId:op,actor:account.id,observationComplete:true,at:new Date().toISOString()});
  });
  return {recordId:op,observation:next.observations.find(x=>x.recordId===op)};
}
function inquiry({state,body:b}) {
  fields(b,['restaurantId','ingredientIds','task','start','end','dailyDemand']);
  scoped(b,state);period(b.start,b.end);
  oneOf(b.task,['stock','advice','metrics'],'Task');
  check(Array.isArray(b.ingredientIds) && b.ingredientIds.length && new Set(b.ingredientIds).size===b.ingredientIds.length,'Select distinct ingredients.');
  const horizonDays=(Date.parse(b.end)-Date.parse(b.start))/86400000+1;
  if(b.task==='advice') check(b.start===state.demoDate && horizonDays<=30 && Number.isFinite(b.dailyDemand) && b.dailyDemand>=0,'Declare a rate and a current planning window.');
  if(b.task==='stock') check(b.end===state.demoDate,'Only the current balance is available.');
  const answers=b.ingredientIds.map(id=>{
    findRecord(state.ingredients,identifier(id,'Ingredient'),'Ingredient');
    const ingredient=state.ingredients.find(x=>x.id===id);
    const batches=state.batches.filter(x=>x.ingredientId===id);
    check(batches.length && batches.every(x=>Number.isFinite(x.quantity)),'Quantity unavailable.');
    return {id, unit:ingredient.unit, stock:getIngredientSummary(state,id), dates:batches.map(x=>({
      id:x.id,quantity:x.quantity,date:x.expiresOn,classification:!x.expiresOn?'unknown':x.expiresOn<b.start?'expired':x.expiresOn<=b.end?'in window':'later',
      freshness:!x.updatedAt?'unknown':x.updatedAt.slice(0,10)<b.start?'stale':'current'})),
      ...(b.task==='advice'?{advice:recommendPurchase(state,{ingredientId:id,dailyDemand:b.dailyDemand,horizonDays})}:{})};
  });
  const result={scope:b,revision:state.revision,answers};
  if(b.task==='metrics'){
    check(b.ingredientIds.length===state.ingredients.length,'Daily opportunity totals are site-wide. Select all ingredients for this report.');
    result.report=calculateReport(state,{start:b.start,end:b.end});
  }
  return result;
}
export const controlRoutes=[
  route('POST','/api/policies',['support'],setPolicy),
  route('POST','/api/commands',['support'],command),
  route('POST','/api/orders/:id/disposition',['support'],disposition),
  route('POST','/api/observations',['staff','manager'],observation),
  route('POST','/api/information',['manager'],inquiry,{readOnly:true}),
  route('GET','/api/handover',['manager'],({state,query})=>{
    const command=permission(state,query.get('commandId'),'export');
    const common={restaurantId:state.restaurantId,revision:state.revision,commandId:command.commandId,
      purchaseLedger:state.purchaseLedger||[],reference:command.reference};
    if(command.reference==='purchase-history') return {...common,orders:state.orders,drafts:state.drafts.filter(d=>state.orders.some(o=>o.sourceDraftId===d.id)),
      inventoryEvents:state.inventoryEvents.filter(e=>e.relatedOrderId),partnerEvents:state.partnerEvents.filter(e=>state.orders.some(o=>o.id===e.transactionId))};
    return {...common,
      orders:state.orders,inventoryEvents:state.inventoryEvents,recoveries:state.recoveries,
      ingredients:state.ingredients,drafts:state.drafts,batches:state.batches,partnerEvents:state.partnerEvents,observations:state.observations};
  }),
];

import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const root=resolve(process.argv[2]||'release'), out=resolve(process.argv[3]||'.');
const scratch=await mkdtemp(join(tmpdir(),'pantri-vvt-'));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function start(file){
 const p=spawn(process.execPath,['serve.mjs'],{cwd:join(root,'classroom-demo'),env:{...process.env,PANTRI_DATA_FILE:file,PANTRI_DEMO_PORT:'0',PANTRI_MODEL_ENABLED:'0'},windowsHide:true});
 const [msg]=await once(p.stdout,'data');const url=String(msg).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
 async function request(route,token,body,method=body?'POST':'GET'){
  const res=await fetch(url+'/api/'+route,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify({operationId:randomUUID(),...body}):undefined});
  return [res.status,await res.json()];
 }
 async function ok(...args){let [s,b]=await request(...args);assert.ok(s>=200&&s<300,JSON.stringify([args[0],s,b.code,b.message]));return b}
 const login=async id=>(await ok('sessions',null,{accountId:id})).token;
 const stop=async()=>{const done=once(p,'exit');p.kill('SIGKILL');await done};
 return {ok,request,login,stop};
}
const users=['manager','staff','supplier','supplier-fresh-fields','supplier-pantry-supply','recovery','support'];
async function policy(){
 const a=await start(join(scratch,'policy.json')),rows=[];
 try{
 const tok=Object.fromEntries(await Promise.all(users.map(async u=>[u,await a.login(u)])));
 const state=async()=>(await a.ok('snapshot',tok.manager)).state;
 for(const [u,route,body,expected] of [...users.map(u=>[u,'snapshot',null,200]),['manager','inventory',null,200],['staff','inventory',null,200],['support','support',null,200],['manager','drafts/draft-001/approval',{version:1},200],['staff','drafts/draft-002/approval',{version:1},403],['supplier','inventory',null,403],['recovery','inventory',null,403],['manager','support',null,403]]){
 const before=hash(await state());const [status,data]=await a.request(route,tok[u],body); const after=hash(await state());
 rows.push({account:u,route,expected,status,keys:Object.keys(data),unchanged:before===after,pass:status===expected&&(expected!==403||(before===after&&Object.keys(data).every(k=>['error','code','message'].includes(k))))});
 }
 }finally{await a.stop()}
 return rows;
}
async function trial(i){
 const stage=Math.floor(i/10), quantity=5+i%10,file=join(scratch,'trial-'+i+'.json');
 let a=await start(file);
 try{
 const manager=await a.login('manager');const staff=await a.login('staff');
 for(const [kind,value] of [['usage',0.5],['waste',0.5],['count',7.5],['count',7.25]]){
 await a.ok('inventory/records',staff,{kind,ingredientId:'ing-001',batchId:'batch-001',unit:'kg',reason:'Chapter 14 reference '+i,...(kind==='count'?{countedQuantity:value}:{quantity:value})})}
 const refreshed=(await a.ok('drafts/draft-001/refresh',manager,{version:1})).state.drafts.find(d=>d.id==='draft-001');
 const edited=(await a.ok('drafts/draft-001',manager,{version:refreshed.version,edits:[{ingredientId:'ing-001',managerQty:quantity}]},'PATCH')).state.drafts.find(d=>d.id==='draft-001');
 let order;const op='vvt-dispatch-'+i;
 if(stage>=1) order=(await a.ok('drafts/draft-001/approval',manager,{version:edited.version})).recordId;
 if(stage>=2) await a.ok('orders/'+order+'/dispatch',manager,{operationId:op});
 if(stage===3) await a.ok('orders/'+order+'/supplier-events',await a.login('supplier'),{kind:'exception',note:'Prepared late delivery'});
 const ref=(await a.ok('snapshot',manager)).state;
 const rec=Object.fromEntries(Object.entries(ref).filter(([k,v])=>Array.isArray(v)).map(([k,v])=>[k,v.length]));
 const fields=[];function scan(o){if(!o||typeof o!=='object')return;for(const [k,v] of Object.entries(o)){if((k.endsWith('Id')||k.endsWith('Key'))&&v!==null)fields.push([k,v]);scan(v)}}scan(ref);
 const t=performance.now();await a.stop();a=null;a=await start(file);const m2=await a.login('manager');const restored=(await a.ok('snapshot',m2)).state;const ms=performance.now()-t;
 let replay=null;if(stage>=2){const retried=(await a.ok('orders/'+order+'/dispatch',m2,{operationId:op})).state;replay=hash(retried)===hash(restored)}
 return {i,stage,quantity,records:rec,linkFields:fields.length,reference:hash(ref),restored:hash(restored),equal:hash(ref)===hash(restored),replay,ms};
 }finally{if(a)await a.stop()}
}
await writeFile(join(out,'policy.json'),JSON.stringify(await policy(),null,2));
let rows=[];for(let i=0;i<40;i++){rows.push(await trial(i));await writeFile(join(out,'restarts.json'),JSON.stringify(rows,null,2))}


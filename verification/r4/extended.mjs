import * as d from '../../classroom-demo/src/domain.js'
import {createPantriServer} from '../../classroom-demo/server/http.mjs'
import {openState} from '../../classroom-demo/server/continuity/storage.mjs'
import {mkdtempSync,writeFileSync,readFileSync,unlinkSync} from 'node:fs'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as eq} from 'node:util'
const sha=v=>createHash('sha256').update(v).digest('hex')
const home=p=>new URL(p,import.meta.url),ref=JSON.parse(readFileSync(home('oracle.json')))
const write=(p,x)=>writeFileSync(home('evidence/'+p+'.json'),JSON.stringify(x,null,2))
const siteList=[1,2,3].map(i=>'restaurant-demo-'+i),mgr='manager',st='staff',su='support',sp='supplier',i1='ing-001',b1='batch-001',dr='draft-001',po='PO-1001',day='2026-10-21'
const actions=[
 [mgr,'drafts/'+dr,{version:1,edits:[{ingredientId:i1,unit:'kg',managerQty:5}]},'PATCH'],
 [mgr,'drafts/'+dr+'/approval',{version:2}],
 [mgr,'orders/'+po+'/dispatch',{}],
 [sp,'orders/'+po+'/supplier-events',{kind:'exception',note:'Short shipment',occurredAt:day+'T12:01:00'}],
 [sp,'orders/'+po+'/supplier-events',{kind:'confirmed',note:'Corrected',occurredAt:day+'T12:02:00'}]]
const inv=(kind,q,extra={})=>[st,'inventory/records',{kind,ingredientId:i1,unit:'kg',reason:kind,...kind==='count'?{countedQuantity:q}:{quantity:q},...kind==='receipt'?{}:{batchId:b1},...extra}]
const moves=[inv('receipt',5,{expiresOn:'2026-11-02',orderId:po,unitCostCents:1450}),inv('usage',1),inv('waste',1),...Array.from({length:52},(_,i)=>inv('count',i%2?6:5,{reason:'audit-'+i}))]
const journalManifest=Array.from({length:55},(_,i)=>['ev-'+(1007+i*2),i===0?'batch-1006':b1,i===0?'receipt':i===1?'usage':i===2?'waste':'count',i===0?0:i===1?8:i===2?7:i%2?6:5,i===0?5:i===1?7:i===2?6:i%2?5:6,i<4?null:'ev-'+(1005+i*2),i===0?po:null,'kg',i1])
const decision={task:'collection',commandId:'collect-001',batchId:b1,partnerId:ref.partner,quantity:1,requestedWindow:'2026-10-21 14:00'}
const expected={sites:siteList,policyAllow:ref.allow,policyDeny:ref.deny,orders:actions,moves,journalManifest,decision,minimumAllowed:0.95,minimumDenied:1,minimumLinkMatch:1}
write('predeclared',expected)
const work=mkdtempSync(join(tmpdir(),'pantri-resume-')),audit={utc:new Date().toISOString(),node:process.version,spec:sha(JSON.stringify(expected)),checks:[],traffic:[],sites:[]}
let svc,url,token={},site,file,seq=0,phase
const snap=()=>JSON.parse(readFileSync(file)).current,hash=()=>sha(readFileSync(file))
const verify=(name,actual,expected=true)=>{const ok=eq(actual,expected);audit.checks.push({site,phase,name,ok,actual,expected});if(!ok)console.log('X',site,name,JSON.stringify(actual)?.slice(0,145),JSON.stringify(expected)?.slice(0,125))}
async function stop(){if(svc){const end=once(svc,'close');svc.close();await end;svc=null}}
async function req(who,path,b,method=b?'POST':'GET',extra={}){
 const op=b?.operationId??'probe-'+(++seq),before=hash()
 const res=await fetch(url+path,{method,headers:{...who?{authorization:'Bearer '+token[who]}:{},...b?{'content-type':'application/json'}:{},...extra},body:b?JSON.stringify(path.split('?')[0]==='information'?b:{operationId:op,...b}):undefined})
 const out=await res.json(),stable=before===hash(),safe=stable&&res.status>=400&&Object.keys(out).every(k=>['message','code'].includes(k))&&!/restaurant-demo|PO-1001|ing-001/.test(JSON.stringify(out))
 audit.traffic.push({site,phase,path,method,who,status:res.status,stable,safe,op:b?op:null,code:out.code})
 return {out,ok:res.ok,status:res.status,stable,safe,op}
}
async function start(label,state,opts={}){
 await stop();phase=label
 if(state){file=join(work,site+'-'+label+'.json');writeFileSync(file,d.serializeState(state))}
 svc=createPantriServer({strict:true,restaurantId:site,dataFile:file,modelEnabled:false,logger:()=>{},...opts})
 svc.listen(0,'127.0.0.1');await once(svc,'listening');url='http://127.0.0.1:'+svc.address().port+'/api/'
 token={}
 for(const [role]of ref.allow.slice(0,7))token[role]=(await req(null,'sessions',{accountId:role})).out.token
}
const deny=async(name,...args)=>{let x=await req(...args);verify(name,x.safe&&x.status<500);if(!x.safe)console.log(x.status,x.out.code)}
const ok=async(name,...args)=>{const x=await req(...args);verify(name,x.ok);if(!x.ok)console.log(name,x.out);return x}
const q=(restaurantId,task='stock',ingredientIds=[i1],start=day,end=day)=>({restaurantId,task,ingredientIds,start,end,...task==='advice'?{dailyDemand:6}:{}})
const readLedger=x=>x.inventoryEvents.slice(-55).map(e=>[e.id,e.batchId,e.kind,e.before,e.after,e.previousCorrectionId,e.relatedOrderId,e.unit,e.ingredientId])
try{
let oldToken
for(site of siteList){
 const other=siteList[(siteList.indexOf(site)+1)%3],seed=d.createSeed(site),summary={site};audit.sites.push(summary)
 await start('Matrix',seed)
 if(oldToken){token.old=oldToken;await deny('cross-site token','old','snapshot')}
 oldToken=token.manager
 for(const [i,row]of ref.deny.entries()){const x=await req(...row);verify('deny '+i,x.status===403&&x.safe)}
 for(const [i,row]of ref.allow.entries()){
  const x=await req(...row)
  verify('allow '+i,x.ok&&(i!==10||snap().orders.length===1)&&(!x.out.state||x.out.state.restaurantId===site)&&!JSON.stringify(x.out).includes(other))
 }
 await start('Scope',seed)
 for(const input of [q(site),q(site,'stock',['ing-002'],'2026-10-20'),q(site,'advice',[i1],day,'2026-10-22'),q(site,'advice',['ing-002'],day,'2026-10-23')]){
  for(let n=0;n<2;n++){
   const x=await req(mgr,'information',input);verify('scope '+input.task+n,x.stable&&eq(x.out.scope,input)&&eq(x.out.answers?.map(a=>a.id),input.ingredientIds))
   if(input.task==='advice'&&input.ingredientIds[0]===i1){const a=x.out.answers[0];verify('demand and stock',[a.advice.dailyDemand,a.advice.forecastQty,a.advice.usableStock,a.advice.horizonDays,a.advice.exclusionNotes.some(t=>t.includes('history'))],[6,12,8,2,true])}
  }
 }
 for(const bad of [q(other),q(undefined),q(site,'alter'),q(site,'metrics'),q(site,'stock',[]),q(site,'stock',['missing']),q(site,'stock',[i1],day,'2026-10-20')])await deny('bad scope',mgr,'information',bad)
 const pol={restaurantId:site,version:2,start:'2026-10-20',end:'2026-10-24',tasks:['export','disposition','collection']}
 for(const b of [{...pol,restaurantId:undefined},{...pol,restaurantId:other},{...pol,version:1},{...pol,tasks:['other']},{...pol,end:'2026-10-20'}])await deny('bad policy',su,'policies',b)
 await deny('wrong role',mgr,'policies',pol)
 const policy=await ok('active policy',su,'policies',pol)
 verify('stored policy',policy.out.policy,{operationId:policy.op,...pol,actor:su})
 const control={restaurantId:site,policyVersion:2,...decision}
 for(const bad of [{...control,restaurantId:undefined},{...control,task:'other'},{...control,policyVersion:1},{...control,restaurantId:other},{...control,batchId:undefined}])await deny('bad control',su,'commands',bad)
 await deny('manager cannot authorize',mgr,'commands',control)
 const c=await ok('authorized collection',su,'commands',control)
 verify('control ledger',Object.entries({...control,actor:su}).every(([k,v])=>c.out.command[k]===v)&&snap().recoveries.length===0)
 const {task,...collection}=decision
 await deny('wrong terms',mgr,'recoveries',{...collection,quantity:2})
 await ok('one scoped request',mgr,'recoveries',collection)
 await deny('one use',mgr,'recoveries',collection)
 const ob={restaurantId:site,date:day,covers:200,opportunities:100,unavailable:2}
 for(const bad of [{...ob,covers:-1},{...ob,opportunities:undefined},{...ob,unavailable:101},{...ob,restaurantId:other}])await deny('bad totals',st,'observations',bad)
 const obs=await ok('daily update',st,'observations',ob)
 verify('observation',Object.entries({...ob,actor:st}).every(([k,v])=>obs.out.observation[k]===v)&&!!Date.parse(obs.out.observation.at)&&snap().observationHistory.some(e=>e.date===day))
 const ids=Array.from({length:132},(_,i)=>'ing-'+String(i+1).padStart(3,'0'))
 const metrics=q(site,'metrics',ids)
 let x=await ok('metrics read',mgr,'information',metrics)
 verify('metrics period',x.stable&&eq(x.out.scope,metrics)&&x.out.report?.stockoutRate.value===2&&x.out.report?.covers===200)
 await deny('staff metrics',st,'information',metrics)
 const paths=[['inventory'],['reports?period=today'],['orders'],['recoveries'],['information',q(site)]]
 for(const [path,b]of paths){await ok(path,mgr,path,b);if(path==='orders')verify('separate supplier receives no orders',(await req('supplier-fresh-fields',path)).out.orders,[]);await deny(path+' denied',su,path,b)}
 await start('Journal')
 let logs=(await req(su,'support')).out.logs
 for(const [idx,[path,b]]of paths.entries()){
  let hits=logs.filter(x=>x.source==='P-F.0.'+(idx+1)&&x.event===(b?'POST':'GET')+' /api/'+path.split('?')[0])
  verify('retained '+path,hits.length>=2&&['ok','rejected'].every(state=>hits.some(e=>e.restaurantId===site&&e.taskId&&Date.parse(e.at)&&e.outcome===state)))
 }
 verify('distinct observations',new Set(logs.map(e=>e.taskId)).size,logs.length)
 summary.logs=logs.filter(e=>!e.event.includes('sessions')).slice(0,14)
 await stop();unlinkSync(file+'.observations.jsonl');await start('Missing journal')
 verify('gap',(await req(su,'support')).out.observationGap)

 await start('Orders',seed)
 const disposition={restaurantId:site,commandId:'follow-01',reason:'Confirm balance',policyVersion:1,action:'investigate'}
 const disp=[su,'orders/'+po+'/disposition',disposition]
 const ledger=[]
 for(const [i,[who,path,b,method='POST']]of [...actions.slice(0,4),disp,actions[4]].entries()){
  await deny('foreign '+i,who,path+'?restaurantId='+other,b,method)
  await deny('wrong role '+i,who===su?st:su,path,b,method)
  await deny('stale '+i,who,path,b,method,{'x-pantri-policy':'0'})
  if(i===4)await deny('mis-scoped disposition',su,path,{...b,restaurantId:other})
  if(i===2){
   await start('Hold',null,{uncertainOrders:[po]})
   const h=await req(who,path,b);verify('uncertain outcome held',h.safe&&h.status===409&&snap().orders[0].sentAt===null)
   await start('Orders')
  }
  const r=await ok('action '+i,who,path,b,method)
  const route='/api/'+path.replace(dr,':id').replace(po,':id'),eventId='api-'+sha(JSON.stringify([who,method,route,i<2?dr:po,r.op]))
  ledger.push([eventId,site,who,method+' '+route,dr,i?po:null,2,i?ledger[1]?.[0]??eventId:null,i1,5,'kg'])
  if(i===4){const dec=r.out.decision;verify('decision',[dec?.previous,dec?.actor,dec?.reason,dec?.restaurantId,dec?.orderId,snap().orders[0].supplierStatus],['Short shipment',su,'Confirm balance',site,po,'exception'])}
 }
 const project=x=>x.purchaseLedger.map(e=>[e.eventId,e.restaurantId,e.actor,e.eventType,e.draftId,e.orderId,e.version,e.approvalRef,e.lines[0].ingredientId,e.lines[0].managerQty,e.lines[0].unit])
 verify('purchase ledger',project(snap()),ledger)
 write('expected-'+site,{site,ledger,journalManifest,version:2,approvedBy:ref.manager,ingredient:i1,priceCents:1450})
 for(const [i,row]of moves.entries()){const r=await req(...row);verify('movement '+i,r.ok);if(!r.ok)throw Error(JSON.stringify(r.out))}
 const selected=snap()
 verify('55 events',readLedger(selected),journalManifest)
 verify('scoped events',selected.inventoryEvents.slice(-55).every((e,index)=>e.restaurantId===site&&e.reason===moves[index][2].reason&&e.occurredAt&&e.operationId&&e.recordedBy==='Restaurant Staff'))
 for(const reference of ['operational-records','purchase-history']){
   const commandId='release-'+reference,query='handover?commandId='+commandId
   await deny('no prior grant',mgr,query)
   const auth={restaurantId:site,policyVersion:1,commandId,task:'export',reference}
   await ok('grant '+reference,su,'commands',auth)
   await deny('wrong site export',mgr,query+'&restaurantId='+other)
   await deny('wrong role export',st,query)
   let result=await ok(reference,mgr,query),copy=result.out
   verify('transfer',result.stable&&copy.restaurantId===site&&copy.reference===reference&&eq(project(copy),ledger)&&copy.orders[0].approvedBy===ref.manager&&copy.orders[0].approvedVersion===2&&copy.orders[0].supplierStatus==='confirmed')
   if(reference==='operational-records'){
    verify('history exported',readLedger(copy),journalManifest)
    write('handover-'+site,copy)
   }else {
    const filtered={restaurantId:site,revision:copy.revision,commandId,purchaseLedger:ledger,reference,
      drafts:[dr],orders:[po],inventoryEvents:[['ev-1007',po,5,'kg']],partnerEvents:[[po,'exception'],[po,'confirmed']]}
    const view={...copy,purchaseLedger:project(copy),drafts:copy.drafts.map(x=>x.id),orders:copy.orders.map(x=>x.id),inventoryEvents:copy.inventoryEvents.map(x=>[x.id,x.relatedOrderId,x.after,x.unit]),partnerEvents:copy.partnerEvents.map(x=>[x.transactionId,x.kind])}
    verify('selected identifiers and relationships',view,filtered)
    write('purchase-'+site,copy)
    verify('subset only',!copy.batches&&!copy.observations&&copy.inventoryEvents.length===1&&copy.inventoryEvents[0].relatedOrderId===po)}
 }
 const baseline=snap(),known=hash()
 await stop()
 const timer=performance.now(),service=openState(file,site),elapsedMs=performance.now()-timer,restored=service.getSnapshot()
 const matched=readLedger(restored).filter((row,i)=>eq(row,journalManifest[i])).length
 summary.restore={elapsedMs,sha256:known,movementMatches:matched,expected:55,transactionMatches:project(restored).filter((row,i)=>eq(row,ledger[i])).length,expectedTransactions:6}
 verify('complete file',!service.getProblem()&&eq(restored,baseline)&&hash()===known)
 verify('reconcile',[matched,eq(project(restored),ledger),restored.batches[0].quantity],[55,true,6])
 await start('Stale revision',null,{minimumRevision:baseline.revision+1})
 const stale=await req(mgr,'orders');verify('stale snapshot held',stale.status===503&&stale.safe)
 for(const [label,mutate]of Object.entries({cross:s=>s.inventoryEvents.at(-1).restaurantId=other,dangling:s=>s.inventoryEvents.at(-1).previousCorrectionId='lost',missing:s=>s.inventoryEvents.splice(-3,1),receipt:s=>s.inventoryEvents.at(-55).relatedOrderId=null,approval:s=>s.orders[0].approvedLines[0].managerQty=7,transaction:s=>s.purchaseLedger[3].approvalRef='lost'})){
   const bad=structuredClone(baseline);mutate(bad)
   await start('Fault '+label,bad)
   const r=await req(mgr,'information',q(site));verify('quarantine '+label,r.safe&&r.status===503)
 }
 const horizon=structuredClone(seed)
 for(let i=0;i<4;i++){horizon.batches[i].expiresOn=[null,'2026-10-22',day,'2026-10-20'][i];horizon.batches[i].updatedAt='2026-10-18T08:00:00'}
 await start('Horizon',horizon)
 let result=await req(mgr,'information',q(site,'stock',ids.slice(0,4)))
 verify('date classifications',result.out.answers?.map(v=>[v.dates[0].classification,v.dates[0].freshness]),['unknown','later','in window','expired'].map(v=>[v,'stale']))
}
site=siteList[0]
const dates=d.createSeed(site)
dates.demoDate='2026-11-01'
const exp=['2026-10-31','2026-11-01','2026-11-02','2026-11-03',null]
dates.batches.slice(0,5).forEach((b,i)=>b.expiresOn=exp[i])
await start('Proposed date rule',dates)
const boundary=await req(mgr,'information',q(site,'advice',[i1,'ing-002','ing-003','ing-004','ing-005'],'2026-11-01','2026-11-02'))
verify('provisional inclusive two dates',boundary.out.answers?.map(x=>x.dates[0].classification),['expired','in window','in window','later','unknown'])
verify('unknown preserved',boundary.out.answers?.at(-1).dates[0].date,null)
const sr=d.createSeed(site);sr.batches[0].quantity=5
const ctx=[{userId:'U1',occurredAt:'2026-11-01T10:00:00-05:00'},{userId:'U2',occurredAt:'2026-11-01T11:00:00-05:00'}]
let i=0
await start('SR09',sr,{countContext:()=>ctx[i++]})
for(let n=0;n<2;n++)await ok('C'+(n+1),...inv('count',n?4:3,{reason:n?'count correction':'physical count',operationId:'C'+(n+1)}))
await stop()
const back=openState(file,site).getSnapshot()
verify('two signed contexts',back.inventoryEvents.slice(-2).map(e=>[e.id,e.previousCorrectionId,e.countedQuantity,e.unit,e.before,e.after,e.sourceActor,e.sourceTime,e.reason,e.occurredAt]),ctx.map((p,n)=>['ev-'+(1000+2*n),n?'ev-1000':null,n?4:3,'kg',n?3:5,n?4:3,p.userId,p.occurredAt,n?'count correction':'physical count','2026-11-01T1'+(5+n)+':00:00']))
verify('final count',back.batches[0].quantity,4)
}finally{
 await stop();write('extended',audit)
 const fails=audit.checks.filter(x=>!x.ok).length
 console.log(audit.checks.length,audit.traffic.length,fails)
 if(fails)process.exitCode=1
}

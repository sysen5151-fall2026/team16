import * as d from '../../classroom-demo/src/domain.js'
import {createPantriServer} from '../../classroom-demo/server/http.mjs'
import {openState} from '../../classroom-demo/server/continuity/storage.mjs'
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as eq} from 'node:util'
import vm from 'node:vm'
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8'),hash=x=>createHash('sha256').update(x).digest('hex')
const ref=JSON.parse(read('oracle.json')),r1=ref.site,foreign='restaurant-demo-2',ib='ing-001',bb='batch-001',id='draft-001'
const work=mkdtempSync(join(tmpdir(),'pantri-687-')),log={utc:new Date().toISOString(),node:process.version,baseCommit:ref.product,edition:"R4 strict",oracle:hash(read('oracle.json')),tests:{},traffic:[],checks:[]}
process.env.PANTRI_MODEL_ENABLED='0'
let group,server,file,url,users,seq=0,logs=[],cidx=0
const persist=()=>writeFileSync(new URL('evidence/product-observations.json',import.meta.url),JSON.stringify(log,null,1))
function test(tag,obs,expected=true){let ok=eq(obs,expected);let key=group+'.'+tag;if(key in log.tests)throw Error('duplicate '+key);log.tests[key]={obs,expected,ok};if(!ok) console.log('DIFF',key,JSON.stringify(obs)?.slice(0,148));return ok}
function show(k,v){log.checks.push([group,k,v])}
const clone=structuredClone, scid=(actor,route,txid,op)=>'api-'+hash(JSON.stringify([actor,'POST',route,txid,op]))
const vmc=vm.createContext({structuredClone})
const src=read('../../classroom-demo/PANTRI_Final.html').match(/<script type="module">([\s\S]*?)<\/script>/)[1].split("const root=document.getElementById('app');")[0]
new vm.Script(src+'\nglobalThis.renderers={orderOverlay,recoveryOverlay,draftOverlay,ingredientDetails,renderReportsPage,renderPurchasingPage,validateSaved,recommendPurchase};').runInContext(vmc)
const ui=vmc.renderers,flat=val=>JSON.stringify(val).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')
const snap=()=>JSON.parse(readFileSync(file,'utf8')).current,bytes=()=>hash(readFileSync(file))
const newOp=()=>'review-'+String(++seq).padStart(5,'0')
async function api(who,path,b,method=b?'POST':'GET'){
 const op=b?b.operationId||newOp():null
 const h=bytes()
 const res=await fetch(url+path,{method,headers:{...(who?{authorization:'Bearer '+users[who]}:{}),...(b?{'content-type':'application/json'}:{})},body:b?JSON.stringify({operationId:op,...b}):undefined})
 const body=await res.json(),status=res.status,stable=h===bytes()
 const denied=status>=400&&status<500&&stable&&!/(restaurant-demo-1|approvedLines|"batches"|"drafts"|"orders"|"ingredients"|"state"|restaurantId":")/.test(JSON.stringify(body))
 log.traffic.push({group,who,path,op,method,status,stable,denied,code:body.error?.code,record:body.recordId})
 return {body,status,stable,denied,ok:res.ok,op}
}
async function close(){if(server){let p=once(server,'close');server.close();await p;server=null}}
async function begin(name,s=d.createSeed(),prev=null,broken=false){
 await close();group=name;logs=[];file=join(work,++cidx+'.json')
 writeFileSync(file,broken===true?'{"format":':d.serializeState(s,prev))
 server=createPantriServer({strict:true,dataFile:file,modelEnabled:false,logger:x=>logs.push(JSON.parse(x))})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 url='http://127.0.0.1:'+server.address().port+'/api/'
 users={}
 for(const [role]of ref.allow.slice(0,7)){
  const a=await api(null,'sessions',{accountId:role});if(!a.body.token)throw Error('missing fixture session');users[role]=a.body.token
 }
 let health=(await api(null,'health')).body.storage.status;show('health',health);if(!broken&&health!=='ready')throw Error('bad setup '+name)
}
function tri(){let s=d.createSeed(),dr=s.drafts[0]
 dr.lines=ref.ids.map((ingredientId,i)=>({...dr.lines[0],ingredientId,dailyDemand:ref.demand[i],forecastQty:ref.forecast[i],usableStock:ref.stock[i],suggestedQty:ref.initial[i],managerQty:ref.initial[i],unitCostCents:s.batches[i].unitCostCents}))
 return s
}
const patch=(qty,v=1,extra={},who='manager',key=id)=>api(who,'drafts/'+key,{version:v,edits:[{ingredientId:ib,unit:"kg",managerQty:qty}],...extra},'PATCH')
const approve=(v,who='manager',ext={})=>api(who,'drafts/'+id+'/approval',{version:v,...ext})
const send=(o,ext={},who='manager')=>api(who,'orders/'+o+'/dispatch',ext)
const quantities=ls=>ls.map(l=>l.managerQty),identity=ls=>ls.map(l=>l.ingredientId),units=ls=>ls.map(l=>l.unit)
const rt='inventory/records',movement=(kind,props={},who='staff')=>api(who,rt,{kind,unit:'kg',ingredientId:ib,batchId:bb,reason:'check-'+kind,...props})
const input={partnerId:ref.partner,batchId:bb,quantity:1,requestedWindow:'2026-10-21 14:00'}
const event=(kind,i)=>({kind,note:'ledger-'+kind,occurredAt:'2026-10-21T12:0'+i+':00',operationId:'event-'+kind+'-'+i})
const failWrite=(s,fn)=>{let original=d.serializeState(s);let svc=d.createDemoService({getItem:()=>original,setItem:()=>{throw Error('fixture write unavailable')}});let r=svc.commit(fn);return [r.ok,eq(svc.getSnapshot(),s),r.code??r.error?.code]}
try{
await begin('Policy')
for(let [i,a]of ref.deny.entries()){let r=await api(...a);test('deny'+i,r.denied&&r.status===403)}
for(let [i,a] of ref.allow.entries()){let r=await api(...a);test('allow'+i,r.ok&&(i!==10||snap().orders.length===1))}
await begin('Draft',tri())
const orig=snap()
test('init',quantities(orig.drafts[0].lines),ref.initial)
for(let [label,q]of [['negative',-1],['infinite',Infinity],['NaN',NaN],['text','invalid']])test(label,(await patch(q)).denied)
test('staff',(await patch(2,1,{},'staff')).denied)
test('unknownUnit',(await patch(2,1,{edits:[{ingredientId:ib,managerQty:2,unit:'lb'}]})).denied)
test('foreign',(await patch(5,1,{restaurantId:foreign})).denied)
test('wrongDraft',(await patch(2,1,{},'manager','no-draft')).denied)
test('missingVersion',(await patch(2,1,{version:null})).denied)
test('noOrder',(await send('PO-missing')).denied&&snap().orders.length===0)
let amend=await patch(5),dr=snap().drafts[0]
test('amend',[amend.ok,dr.status,dr.version,quantities(dr.lines),identity(dr.lines),units(dr.lines),snap().orders.length], [true,'draft',2,ref.approved,ref.ids,ref.units,0])
test('unrelated',snap().drafts.slice(1),orig.drafts.slice(1))
let retry=await patch(5,1,{operationId:amend.op});test('retry',retry.ok&&eq(dr,snap().drafts[0]))
test('staleEdit',(await patch(7)).denied)
test('staleApproval',(await approve(1)).denied)
test('missingApproval',(await approve(null)).denied)
test('foreignApproval',(await approve(2,'manager',{restaurantId:foreign})).denied)
test('staffApproval',(await approve(2,'staff')).denied)
test('noTransmission',snap().orders.length===0&&(await api('supplier','orders')).body.orders.length===0)
let a=await approve(2),o=a.body.recordId,approved=snap(),order=approved.orders[0]
if(!order)throw Error('approval '+JSON.stringify(a.body).slice(0,175))
test('approved',[o,order.approvedBy,order.restaurantId,order.sourceDraftId,order.approvedVersion,identity(order.approvedLines),units(order.approvedLines),quantities(order.approvedLines),order.sentAt],[ref.po,ref.manager,r1,id,2,ref.ids,ref.units,ref.approved,null])
test('bound',eq(order.approvedLines,dr.lines))
test('noEdit',(await patch(6,2)).denied)
test('noSupplierYet',(await api('supplier','orders')).body.orders.length===0)
test('foreignSend',(await send(o,{restaurantId:foreign})).denied)
test('staffSend',(await send(o,{},'staff')).denied)
let dispatch=await send(o);test('sent',dispatch.ok)
let s1=snap();let sup=(await api('supplier','snapshot')).body.state,so=sup.orders[0];show('supplierPayload',so)
test('handoff',[sup.restaurantId,sup.orders.length,so.id,so.approvedVersion,identity(so.approvedLines),units(so.approvedLines),quantities(so.approvedLines),so.supplierStatus,so.fulfillmentStatus],[r1,1,o,2,ref.ids,ref.units,ref.approved,'awaiting_confirmation','not_received'])
test('secondSupplier',(await api('supplier-fresh-fields','orders')).body.orders,[])
test('afterSendEdit',(await patch(7,2)).denied)
await send(o,{operationId:dispatch.op});await send(o)
test('once',snap().orders.length===1&&eq(snap().orders[0],s1.orders[0])&&(await api('supplier','orders')).body.orders.length===1)
test('rehydrate',eq(openState(file).getSnapshot().orders[0].approvedLines,dr.lines))
const overlay=(st,k='order',idx=o)=>flat(ui[k+'Overlay'](st,{id:idx}))
let views=[overlay(snap())];show('pending',views[0].slice(0,300))
test('missingView',/not found|not available|could not|no longer|unavailable/i.test(overlay(snap(),'order','wrong-id')))
show('missingView',overlay(snap(),'order','wrong-id').slice(0,180))
test('nonManagerQuery',(await api('recovery','orders')).denied)
let tx=(orderId,ev,role='supplier')=>api(role,'orders/'+orderId+'/supplier-events',ev)
test('wrongOrder',(await tx('PO-unknown',event('partial',0))).denied)
test('wrongSite',(await tx(o,{...event('partial',0),restaurantId:foreign})).denied)
test('wrongPartner',(await tx(o,event('partial',0),'supplier-fresh-fields')).denied)
test('missingType',(await tx(o,{note:'no type'})).denied)
test('badTime',(await tx(o,{...event('partial',0),occurredAt:'invalid'})).denied)
for(let [i,k] of ref.events.entries()){
 const ev=event(k,i+1);let res=await tx(o,ev),st=snap(),q=st.orders[0],u=st.partnerEvents.at(-1)
 test(k,[res.ok,q.supplierStatus,q.id,u.transactionId,u.restaurantId,u.kind,u.id,u.occurredAt,u.note,q.fulfillmentStatus,st.batches[0].quantity],[true,ref.after[i],o,o,r1,k,scid('supplier','/api/orders/:id/supplier-events',o,ev.operationId),ev.occurredAt,ev.note,'not_received',8])
 let view=overlay(st);views.push(view);test('view'+i,view.toLowerCase().includes(k)&&view.includes(o));show('view'+i,view.slice(0,340))
 let r=await tx(o,ev);test('duplicate'+i,r.ok&&snap().partnerEvents.length===i+1)
}
test('distinct',new Set(views).size===5)
await tx(o,event('delayed',0))
test('older',snap().orders[0].supplierStatus,'confirmed')
show('audit',logs.filter(x=>x.event?.includes('dispatch')).slice(-2))
let history=await api('support','support')
show('support log',history.body.logs?.slice(0,4))
test('history',snap().orders[0].events.filter(x=>x.partnerType==='supplier').length,5)
let linkR=await movement('receipt',{quantity:5,orderId:o,batchId:undefined,expiresOn:'2026-11-02',unitCostCents:1450})
test('receiptLink',linkR.ok&&snap().inventoryEvents.at(-1).relatedOrderId===o)
const savedOrder=snap()
let follow=await api('manager','orders/'+o+'/follow-up-drafts',{})
let nextDraft=snap().drafts.at(-1)
test('followUp',follow.ok&&nextDraft.status==='draft'&&nextDraft.id!==id&&eq(snap().orders[0].approvedLines,dr.lines))
let edited=await patch(3,1,{},'manager',nextDraft.id)
test('followEdit',edited.ok&&snap().drafts.at(-1).status==='draft'&&snap().orders.length===1&&eq(snap().orders[0].approvedLines,dr.lines))
test('postFollowNoRelease',(await api('supplier','orders')).body.orders.length,1)
await begin('Revision',Object.assign(d.createSeed(),{}))
test('zero',(await patch(0)).ok&&snap().drafts[0].lines[0].managerQty===0&&snap().orders.length===0)
test('emptyApproval',(await approve(2)).denied)
let seeded=d.createSeed();seeded.drafts[0].lines[0].managerQty=5
await begin('Two',seeded)
let r=await patch(2);test('edit',r.ok&&snap().drafts[0].version===2&&snap().drafts[0].status==='draft'&&snap().orders.length===0)
test('repeat',(await patch(2,1,{operationId:r.op})).ok&&snap().drafts[0].version===2)
test('reject',(await patch(-1,2)).denied)
test('site',(await patch(3,2,{restaurantId:foreign})).denied)
let other=d.createSeed();other.drafts[0].restaurantId=foreign
test('siteDraft',!d.editDraft(other,id,1,[{ingredientId:ib,managerQty:2}],'x-edit').ok)
test('missing',(await send('PO-1001')).denied)
test('stale',(await approve(1)).denied)
test('good',(await approve(2)).ok)
let two=snap(),approved2=two.orders[0]
test('snapshot',[approved2.restaurantId,approved2.approvedVersion,approved2.approvedBy,approved2.approvedLines[0].managerQty,approved2.approvedLines[0].unit,approved2.sentAt],[r1,2,ref.manager,2,'kg',null])
test('match',(await send(approved2.id)).ok&&(await api('supplier','orders')).body.orders[0].approvedLines[0].managerQty===2)
for(let [j,mutate] of [x=>x.restaurantId=foreign,x=>x.approvedVersion=1,x=>x.approvedLines[0].ingredientId='ing-002',x=>x.approvedLines[0].managerQty=3,x=>x.approvedLines[0].unit='g'].entries()){
 let s=clone(two);mutate(s.orders[0]);await begin('Mismatch'+j,s,seeded,2);test("blocked",(await send(approved2.id)).status===503&&snap().orders[0].sentAt===null&&openState(file).getProblem()!==null)
}


group='Persistence'
let reqEdit=s=>d.editDraft(s,id,1,[{ingredientId:ib,managerQty:5}],'edit')
let q0=tri(),q1=reqEdit(q0).value
for(let [lab,s,fn]of [['Edit',q0,reqEdit],['Approval',q1,s=>d.approveDraft(s,id,2,'approve')],['Send',approved,s=>d.sendApprovedOrder(s,o,'commit')]]){
 let z=failWrite(s,fn);test(lab,z.slice(0,2),[false,true]); show(lab,z)
}
let staleData=d.serializeState(q1);let svc=d.createDemoService({getItem:()=>staleData,setItem:(_,s)=>{staleData=s}})
staleData=d.serializeState(q0)
test('foreignRevision',!svc.commit(s=>d.approveDraft(s,id,2,'appr')).ok&&JSON.parse(staleData).current.orders.length===0)
for(let [key,s] of Object.entries({beforeApproval:q1,afterApproval:approved,beforeDispatch:approved,afterDispatch:s1,receipt:savedOrder})){
 const p=join(work,key+'.json');writeFileSync(p,d.serializeState(s));let st=openState(p)
 test(key,!st.getProblem()&&eq(st.getSnapshot(),s))
 if(key==='afterDispatch'){let result=st.commit(s=>d.sendApprovedOrder(s,o,'retry-sent'));test('oneSent',result.ok&&st.getSnapshot().orders[0].events.filter(e=>e.kind==='sent').length===1)}
}
await begin('Stock')
for(let [label,cmd] of [['invalidID',{ingredientId:'none',quantity:1}],['unit',{unit:'lb',quantity:1}],['noUnit',{unit:undefined,quantity:1}],['invalidBatch',{batchId:'missing',quantity:1}],['quantity',{quantity:-1}],['foreign',{quantity:1,restaurantId:foreign}]]){
 let u=await movement('usage',cmd);test(label,u.denied&&!u.body.recordId)
}
for(let k of ['receipt','usage','waste'])for(let [label,bad] of [['Unit',{unit:'lb'}],['ID',{ingredientId:'wrong'}]])test(k+label,(await movement(k,{quantity:1,...bad, ...(k==='receipt'?{expiresOn:null,unitCostCents:null,batchId:undefined}:{})})).denied)
let ir=await movement('receipt',{quantity:2,expiresOn:null,batchId:undefined,unitCostCents:null})
let batch=snap().batches.at(-1),ev1=snap().inventoryEvents.at(-1)
test('newReceipt',[ir.ok,ir.body.recordId,r1,ev1.kind,ev1.ingredientId,ev1.unit,ev1.quantityDelta,ev1.before,ev1.after,ev1.recordedBy,ev1.reason,batch.id,batch.expiresOn,batch.unitCostCents,batch.quantity],[true,ev1.id,ev1.restaurantId,'receipt',ib,'kg',2,0,2,'Restaurant Staff','check-receipt',ev1.batchId,null,null,2])
for(let [i,k]of ['usage','waste'].entries()){
 let mv=await movement(k,{quantity:1}),ev=snap().inventoryEvents.at(-1)
 test(k,[mv.ok,mv.body.recordId,ev.ingredientId,ev.batchId,ev.restaurantId,ev.kind,ev.quantityDelta,ev.unit,ev.before,ev.after,ev.reason,ev.recordedBy],[true,ev.id,ib,bb,r1,k,-1,'kg',...ref.useWaste[i],'check-'+k,'Restaurant Staff'])
 show(k,ev)
}
test('reload',eq(openState(file).getSnapshot().inventoryEvents,snap().inventoryEvents))
let base5=d.createSeed();base5.batches[0].quantity=5;base5.inventoryEvents[0].after=5;base5.inventoryEvents[0].quantityDelta=5
await begin('Counts',base5)
let lastId=null
for(let [i,[prior,n]]of ref.expectedCounts.entries()){
 let reason=i?'count correction':'physical count'
 let mv=await movement('count',{countedQuantity:n,reason,operationId:'C'+(i+1)}),e=snap().inventoryEvents.at(-1)
 show('event'+i,e)
 test('event'+i,[mv.ok,e.id===mv.body.recordId,e.id!==lastId,e.restaurantId,e.ingredientId,e.batchId,e.before,e.after,e.unit,e.reason,e.previousCorrectionId??null,!!e.occurredAt],[true,true,true,r1,ib,bb,prior,n,'kg',reason,lastId,true])
 lastId=e.id
}
test('current',openState(file).getSnapshot().batches[0].quantity,4)
let countState=snap()
let bad=clone(base5);bad.batches[0].quantity=null
let p0=join(work,'unknown.json');writeFileSync(p0,d.serializeState(bad));let bsvc=openState(p0)
test('unknown',!!bsvc.getProblem()&&JSON.parse(readFileSync(p0)).current.batches[0].quantity===null)
test('unknownLock',!bsvc.commit(s=>d.applyInventoryCommand(s,{operationId:'cn',kind:'count',ingredientId:ib,batchId:bb,countedQuantity:4,unit:'kg',reason:'bad'})).ok)
test('history',eq(openState(file).getSnapshot().inventoryEvents.slice(-2).map(v=>[v.before,v.after]),ref.expectedCounts))
test('actorTimeControl',(await movement('count',{countedQuantity:3,recordedBy:'U1',occurredAt:'2026-11-01T10:00:00-05:00'})).denied)
let cc=d.createSeed(),manifest=[]
for(let i=0;i<52;i++){
 let n=i%2?8:7
 let result=d.applyInventoryCommand(cc,{kind:'count',ingredientId:ib,unit:'kg',batchId:bb,countedQuantity:n,operationId:'cnt-'+i,recordedBy:'Restaurant Staff',reason:'ledger-'+i})
 if(!result.ok)throw Error('count fixture')
 cc=result.value
 manifest.push(['ev-'+(1000+2*i),'cnt-'+i,r1,ib,bb,15-n,n,'kg','ledger-'+i,i?'ev-'+(998+2*i):null])
}
const ledger=x=>x.inventoryEvents.slice(-52).map(e=>[e.id,e.operationId,e.restaurantId,e.ingredientId,e.batchId,e.before,e.after,e.unit,e.reason,e.previousCorrectionId])
show('ledger',manifest)
await begin('Restore',cc)
let start=performance.now(),restored=openState(file),loadMs=performance.now()-start
test('initial52',ledger(restored.getSnapshot()),manifest)
let edited52=await patch(5),ref1=snap()
let a52=await approve(2),ref2=snap(),oid=a52.body.recordId
let snd52=await send(oid),ref3=snap()
let dup52=await send(oid,{operationId:snd52.op})
test('fixture',[edited52.ok,a52.ok,snd52.ok,dup52.ok,oid],[true,true,true,true,'PO-1105'])
let man=ref2.orders[0]
test('approval',[man.id,man.approvedVersion,man.approvedLines[0].managerQty,man.approvedLines[0].unit,man.sourceDraftId,man.approvedBy,man.restaurantId],['PO-1105',2,5,'kg',id,ref.manager,r1])
for(let [i,s]of [ref1,ref2,ref2,ref3].entries()){
 let p=join(work,'cut'+i+'.json');writeFileSync(p,d.serializeState(s))
 let t0=performance.now(),open=openState(p),state=open.getSnapshot()
 show('reopenMs'+i,performance.now()-t0)
 test('cut'+i,!open.getProblem()&&eq(state,s)&&eq(ledger(state),manifest))
 if(i===0)open.commit(st=>d.approveDraft(st,id,2,'resumed'))
 open.commit(st=>d.sendApprovedOrder(st,oid,'resend'))
 test('retry'+i,open.getSnapshot().orders.length===1&&open.getSnapshot().orders[0].events.filter(x=>x.kind==='sent').length===1)
}
let raw=await api('manager','storage/raw')
test('fullExport',eq(ledger(JSON.parse(raw.body.raw).current),manifest)&&eq(JSON.parse(raw.body.raw).current.orders,ref3.orders))
test('denied',(await api('supplier','storage/raw')).denied)
show('reopenMs',loadMs)
await begin('Recovery')
let rec=(body,actor='manager')=>api(actor,'recoveries',{commandId:'collect-001',...body})
async function permit() {
 const r=await api('support','commands',{...input,commandId:'collect-001',policyVersion:1,restaurantId:r1,task:'collection'})
 test('permit',r.ok && r.body.command?.actor==='support')
}
test('noScopedCommand',(await api('manager','recoveries',input)).denied)
await permit()
test('mismatchedScope',(await rec({...input,quantity:2})).denied)

for(let [key,b,role]of [['batch',{...input,batchId:'other'}],['noBatch',{...input,batchId:undefined}],['missing',{}],['partner',{...input,partnerId:'No partner'}],['wrongSite',{...input,restaurantId:foreign}],['staff',input,'staff'],['window',{...input,requestedWindow:''}]])test(key,(await rec(b,role)).denied)
let rq=await rec(input),rid=rq.body.recordId,rv=snap().recoveries[0],vis=(await api('recovery','snapshot')).body.state,rr=vis.recoveries[0]
test('request',[vis.restaurantId,rid,rr.id,rr.partnerId,rr.status,rr.requestedWindow,rr.lines[0],snap().batches[0].quantity],[r1,ref.rec,ref.rec,ref.partner,'requested',input.requestedWindow,{batchId:bb,ingredientId:ib,quantity:1,unit:'kg'},8])
test('command',rv.createdByOperation?.length>0&&rv.createdAt?.length>0)
show('request',rv);show('requestView',overlay(snap(),'recovery',rid).slice(0,225))
await rec({...input,operationId:rq.op});test('repeatRequest',snap().recoveries.length,1)
let respond=(k,b,role='recovery')=>api(role,'recoveries/'+k+'/partner-events',b)
test('wrong',(await respond('wrong',event('exception',1))).denied)
test('missingRef',(await api('recovery','recoveries/partner-events',event('exception',1))).denied)
test('wrongRestaurant',(await respond(rid,{...event('accepted',1),restaurantId:foreign})).denied)
test('wrongRole',(await respond(rid,event('accepted',1),'staff')).denied)
test('earlyCollection',(await api('recovery','recoveries/'+rid+'/collection',{})).denied)
for(let [i,k]of ['exception','accepted'].entries()){
 let ev=event(k,i+1),a=await respond(rid,ev),st=snap(),r=st.recoveries[0],e=st.partnerEvents.at(-1)
 test(k,[a.ok,r.id,r.owner,r.status,r.followUp,e.id,e.restaurantId,e.transactionId,e.kind,e.occurredAt,e.note,st.batches[0].quantity],[true,rid,'Manager',k,ev.note,scid('recovery','/api/recoveries/:id/partner-events',rid,ev.operationId),r1,rid,k,ev.occurredAt,ev.note,8])
 let vw=overlay(st,'recovery',rid);show('view'+i,vw.slice(0,400));test('view'+i,vw.includes(rid)&&vw.toLowerCase().includes(k))
 await respond(rid,ev)
 test('dedup'+i,snap().partnerEvents.length===i+1)
}
await respond(rid,event('exception',0));test('order',snap().recoveries[0].status,'accepted')
let coll=await api('recovery','recoveries/'+rid+'/collection',{})
let after=snap(),last=after.inventoryEvents.at(-1);show('movement',last)
test('pickup',coll.ok&&after.batches[0].quantity===7&&after.recoveries[0].status==='collected'&&after.recoveries[0].events.some(e=>e.kind==='exception'&&e.note==='ledger-exception'))
test('reload',eq(openState(file).getSnapshot().recoveries,after.recoveries))
await api('recovery','recoveries/'+rid+'/collection',{operationId:coll.op});test('movementCount',snap().inventoryEvents.filter(e=>e.kind==='collection').length,1)

await begin('Lock',orig,null,true)
for(let [n,task]of [['manager',['manager','drafts/'+id+'/approval',{version:1}]],['staff',['staff',rt,{kind:'usage',unit:'kg',quantity:1,batchId:bb,ingredientId:ib}]],['supplier',['supplier','orders/'+o+'/supplier-events',event('confirmed',1)]],['recovery',['recovery','recoveries/'+rid+'/partner-events',event('accepted',1)]],['edit',['manager','drafts/'+id,{version:1,edits:[{ingredientId:ib,managerQty:5}]},'PATCH']]]){
 let z=await api(...task);show(n,z.body);test(n,z.stable&&!z.body.state&&z.status===503)
}
await begin('Contract')
let withUnit=await patch(5,1,{edits:[{ingredientId:ib,managerQty:5,unit:'kg'}]})
test('unitPresent',withUnit.ok)
await begin('Omission')
test('rejectMissingUnit',(await patch(5,1,{edits:[{ingredientId:ib,managerQty:5}]})).denied)
let viewDraft=overlay(snap(),'draft',id);show('draft',viewDraft.slice(0,630))
let svw=(await api('support','support')).body;show('diagnosticKeys',Object.keys(svw));show('logKeys',Object.keys(logs.at(-1)??{}));show('stateKeys',Object.keys(snap()))
group='Advice'
for(let [i,[date,h,usable,want]]of [['2026-11-03',2,5,3],[null,2,0,8],['2026-10-31',2,0,8],['2026-11-01',2,0,8],['2026-11-02',2,5,3],['2026-11-02',3,0,12],['2026-11-01',1,5,0]].entries()){
 let s=clone(base5);s.demoDate='2026-11-01';s.batches[0].expiresOn=date
 let input={ingredientId:ib,dailyDemand:4,horizonDays:h},x=ui.recommendPurchase(s,input)
 show('basis'+i,x);test('rateWarning'+i,x.exclusionNotes.some(note=>note.includes('No usage history')));test('case'+i,[x.ingredientId,x.dailyDemand,x.forecastQty,x.usableStock,x.horizonDays,x.suggestedQty+0,x.unit,x.exclusionNotes.filter(v=>v.startsWith(bb+':')).length,s.orders.length],[ib,4,4*h,usable,h,want,'kg',+!usable,0])
 if(!date)test('missingExpiry',x.exclusionNotes.some(note=>note.includes('expiration unknown')))
}
let cold=clone(base5);cold.batches[0].quantity=7;cold.inventoryEvents=[];cold.drafts=[];cold.observations=[]
let display=flat(ui.ingredientDetails(cold,{id:ib}));show('noHistory',display.slice(0,650))
test('readOnly',cold.batches[0].quantity,7)
show('noHistoryAdvice',ui.recommendPurchase(cold,{ingredientId:ib,dailyDemand:4,horizonDays:2}))
let missingAdvice
try{missingAdvice=ui.recommendPurchase(bad,{ingredientId:ib,dailyDemand:4,horizonDays:2})}catch(e){missingAdvice={error:e.message}}
show('injectedNull',missingAdvice);test('rejectNullCore',!!missingAdvice.error||missingAdvice.usableStock!==0||missingAdvice.exclusionNotes.length>0)
group='Metrics'
for(let [i,[mass,covers,unavailable,opportunities,waste,stock]]of [...ref.report,[1,undefined,undefined,undefined,null,null],[1,0,0,0,null,null]].entries()){
 let s=clone(orig),date=s.demoDate
 s.observations=[{restaurantId:foreign,date,observationComplete:true,covers:1000,unavailable:0,opportunities:2000},...(i===6?[]:[{restaurantId:r1,date,covers,unavailable,opportunities,observationComplete:true}])]
 let move={kind:'waste',quantityDelta:-mass,ingredientId:ib,batchId:bb,occurredAt:date+'T10:00:00',unit:'kg',unitCostCents:1200,restaurantId:r1}
 s.inventoryEvents=[move,{...move,restaurantId:foreign,quantityDelta:-99},{...move,occurredAt:'2026-10-01T10:00:00',quantityDelta:-50}]
 let xx=d.calculateReport(s,{start:date,end:date}),a=xx.wastePer100,b=xx.stockoutRate
 show('metric'+i,xx);test('values'+i,[a.value,b.value],[waste,stock]);test('display'+i,[a.value,b.value].map(x=>x===null?x:Number(x.toFixed(2))),waste===null?[null,null]:[+waste.toFixed(2),+stock.toFixed(2)])
 if(waste===null)test('explicit'+i,!!a.reason&&!!b.reason)
 if([2,4,6].includes(i))show('view'+i,flat(ui.renderReportsPage(s,{reportPeriod:'today'})).slice(0,1070))
}

await begin('Flows',tri())
let initialDraft=overlay(snap(),'draft',id)
test('first',initialDraft.includes('Version 1')&&initialDraft.includes('stays a draft'))
await patch(5);let rdView=overlay(snap(),'draft',id)
test('second',rdView.includes('Version 2')&&rdView.includes('stays a draft')&&eq(quantities(snap().drafts[0].lines),ref.approved))
test('noApproval',(await send(ref.po)).denied&&!(await api('supplier','orders')).body.orders.length)
let porder=(await approve(2)).body.recordId;await send(porder)
test('noRef',(await api('supplier','orders/supplier-events',event('confirmed',1))).denied)
let cr=await tx(porder,event('exception',1)),ep=snap().orders[0];show('supplierException',ep.events.at(-1));show('exceptionRender',overlay(snap(),'order',porder).slice(0,930))
test('clash',(await tx(porder,{...event('exception',1),kind:'confirmed'})).stable&&snap().orders[0].supplierStatus==='exception')
test('otherDraft',(await api('staff','orders/'+porder+'/follow-up-drafts',{})).denied)
test('scopedDraft',(await api('manager','orders/'+porder+'/follow-up-drafts',{restaurantId:foreign})).denied)
test('supportRecovery',(await rec(input,'support')).denied)
await permit();await rec(input);test('denyOther',(await api('supplier','recoveries/'+rid+'/partner-events',event('accepted',0))).denied)
test('otherSiteCount',(await movement('count',{restaurantId:foreign,countedQuantity:2})).denied)
let loc=await api('manager','storage/raw?restaurantId='+foreign)
test('otherExport',loc.denied)
let sv=await api('support','support');show('logSample',sv.body.logs?.slice(-3));show('logShape',[...new Set(logs.map(e=>[e.type,e.event,e.outcome].join('/')))])
let newSite=(await api('manager','inventory/'+ib+'?restaurantId='+foreign));test('otherInfo',newSite.denied)
let conflicting=await api('support','policies',{version:2,restaurantId:r1});show('policy',conflicting.status)
let par=await api('support','orders/'+porder+'/disposition',{reason:'review'});show('disposition',par.status)
let rrq=await api('staff','observations',{date:orig.demoDate,covers:200,opportunities:100,unavailable:2});show('observation',rrq.status)
show('beforeRestart',logs.length)
let restoredNew=openState(file).getSnapshot()
show('observationKeys',Object.keys(restoredNew).filter(k=>/log|trace|monitor|support|performance|observ/i.test(k)))
test('exportScope',JSON.parse((await api('manager','storage/raw')).body.raw).current.restaurantId,r1)
for(let [eg,k,x]of log.checks.filter(([a,b])=>a==='Metrics'&&b.includes('view'))){
 test('visible'+k,k==='view2'?['5.00 kg','2.00 %','200 covers','2 of 100','1 of 1 days observed'].every(v=>x.includes(v)):x.includes('Not calculable'))
}
group='FieldMap'
test('time',!!ev1.occurredAt&&!!last.occurredAt)
test('approval',approved2.restaurantId===r1&&approved2.approvedBy===ref.manager&&approved2.approvedVersion===2&&approved2.approvedLines[0].managerQty===2)
test('noHistory',display.includes('7 kg')&&display.includes('No count adjustments'))
test('foreignCheck',!!snap().orders.every(x=>x.restaurantId===r1)&&snap().recoveries.every(x=>x.restaurantId===r1))
let link=savedOrder.inventoryEvents.at(-1)
test('link',[link.relatedOrderId,link.restaurantId,link.ingredientId,link.quantityDelta,link.unit,!!savedOrder.batches.find(b=>b.id===link.batchId&&b.ingredientId===ib),savedOrder.orders[0].sourceDraftId],[ref.po,r1,ib,5,'kg',true,id])
test('recordLink',last.batchId===bb&&last.ingredientId===ib&&last.restaurantId===r1&&last.quantityDelta===-1&&last.unit==='kg'&&after.recoveries[0].lines[0].batchId===bb)
show('recLink',after.recoveries[0].events.at(-1))
test('retained',eq(openState(file).getSnapshot().partnerEvents,snap().partnerEvents))

await begin('Evidence',tri())
let expectedEventKeys=['at','event','outcome','role','elapsedMs']
let denyAck=await movement('waste',{quantity:1,reason:''})
test('noReason',denyAck.denied&&!denyAck.body.recordId)
let badAck=await movement('usage',{quantity:1,batchId:'invalid'})
test('ack',badAck.denied&&!badAck.body.recordId)
let rejected=await movement('count',{countedQuantity:4,reason:''});test('noCountReason',rejected.denied&&!rejected.body.recordId)
let invalid=await movement('waste',{quantity:1,unit:undefined});test('omitUnit',invalid.denied&&!invalid.body.recordId)
let locked=(await api('manager','inventory/'+ib+'?restaurantId='+foreign)).body
show('foreignKeys',Object.keys(locked));test('foreignReadNoR2',!JSON.stringify(locked).includes(foreign))
let expR=await api('manager','storage/raw?restaurantId='+foreign)
test('foreignRawNoR2',expR.status===403&&!expR.body.raw&&!JSON.stringify(expR.body).includes(foreign))
await patch(5);let t1=(await approve(2)).body.recordId;await send(t1)
await tx(t1,event('exception',1));await tx('unknown',event('exception',2))
await movement('usage',{quantity:1});await permit();let pair=(await rec(input)).body.recordId;await respond(pair,event('exception',1));await respond('unknown',event('exception',2))
await api('manager','inventory/'+ib);await api('supplier','inventory/'+ib)
await api('manager','reports');await api('staff','reports')
let evidenceAll=(await api('support','support')).body.logs||[]
show('diagnostic',evidenceAll.map(x=>[x.event,x.outcome,x.role]))
test('logFields',evidenceAll.length>0&&evidenceAll.every(x=>expectedEventKeys.every(k=>x[k]!==undefined)))
test('leafCoverage',evidenceAll.filter(x=>x.type==='operation').some(x=>x.outcome==='ok'&&x.event.includes('GET')&&x.event.includes('inventory')))
let eorder=snap().orders[0]
show('orderKeys',Object.keys(eorder))
test('owner',!!(eorder.owner||eorder.responsibleParty||eorder.followUp||/responsible|owner/i.test(overlay(snap(),'order',t1))))
let ex=snap().recoveries[0];test('unsolved',[ex.id,ex.status,ex.followUp,ex.owner],[pair,'exception','ledger-exception','Manager'])
let rrsp=await respond(pair,event('accepted',2))
test('resolve',rrsp.ok&&snap().recoveries[0].events.some(x=>x.kind==='exception'&&x.note==='ledger-exception')&&snap().recoveries[0].status==='accepted')
test('notCollected',snap().batches[0].quantity,7)
test('oneUse',(await rec(input)).denied);let newreq=await api('manager','recoveries',{...input,operationId:''})
show('emptyID',newreq.status)
let staffBad=await api('staff',rt,{ingredientId:ib,kind:'count',countedQuantity:4,unit:'kg',reason:'no batch'})
test('requiresBatch',staffBad.denied)
let historyless=clone(orig);historyless.inventoryEvents=[];historyless.observations=[];historyless.batches[0].expiresOn=null
let adviceMiss=ui.recommendPurchase(historyless,{ingredientId:ib,dailyDemand:4,horizonDays:2})
test('historyLimit',/histor|insufficient data|no usage/i.test(adviceMiss.exclusionNotes.join(' ')))
show('historyLimit',adviceMiss.exclusionNotes)
test('absencePending',views[0].includes('Awaiting confirmation')&&views[0].includes('Not received'))
test('editReject',![...log.traffic].filter(x=>x.group==='Draft'&&x.status>=400).some(x=>x.record))
show('original',log.utc)


show('orderException',{owner:eorder.owner,followUp:eorder.followUp,site:eorder.restaurantId,id:eorder.id,status:eorder.supplierStatus,events:eorder.events})
test('ownerContext',eorder.owner==='Manager'&&eorder.followUp==='ledger-exception'&&eorder.restaurantId===r1&&eorder.id===ref.po)
test('noCommand',newreq.denied)
test('commandScope',after.recoveries[0].restaurantId===r1&&after.recoveries[0].createdByOperation===scid('manager','/api/recoveries',undefined,rq.op))
show('requestCommand',rv.createdByOperation)
test('missingHistory',/no count adjustments/i.test(display))
test('unusedAuth',(await api('staff','orders/'+t1+'/supplier-events',event('confirmed',3))).denied)
test('rejectEntry',(await movement('usage',{unit:'g',quantity:1})).denied)
test('displayAfter',/manager/i.test(overlay(snap(),'recovery',pair)))
show('actualDisplay',overlay(snap(),'order',t1).slice(-310))
let reports=await api('manager','reports');show('reportKeys',Object.keys(reports.body))
test('storedNoAck',!(await api('staff',rt,{kind:'receipt',ingredientId:ib,quantity:2})).body.recordId)
test('explicit',!!ev1.id&&!!ev1.occurredAt&&!!ev1.operationId&&ev1.after===2&&ev1.before===0)
test('retainedPurchase',eorder.approvedVersion===2&&eq(quantities(eorder.approvedLines),ref.approved)&&!!eorder.approvedAt&&eorder.approvedBy===ref.manager&&eorder.sourceDraftId===id)
test('confirmedNoReceipt',savedOrder.orders[0].events.some(x=>x.kind==='confirmed'&&x.note==='ledger-confirmed'))
test('queryAuthorized',!!(await api('manager','orders')).body.orders?.find(x=>x.id===t1))
test('ops',!!eorder.events.at(-1).id&&!!snap().operations)
show('operationKeys',Object.keys(Object.values(snap().operations)[0]||{}))

let auditRead=(await api('support','support')).body.logs
show('orderAudit',auditRead.filter(e=>e.event.includes('orders')).map(e=>[e.event,e.outcome]))
test('statusRead',auditRead.some(x=>x.outcome==='ok'&&x.event==='GET /api/orders'))
test('verifiedNoStatusWrite',eorder.events.length===snap().orders[0].events.length)
test('wakeScope',log.traffic.filter(x=>x.group==='Lock'&&x.method!=='GET'&&x.path!=='sessions').every(x=>x.status===503&&x.stable))
}finally{await close();persist()}
const diff=Object.entries(log.tests).filter(([,v])=>!v.ok)
console.log(Object.keys(log.tests).length,log.traffic.length,diff.length)
if(diff.length)process.exitCode=1

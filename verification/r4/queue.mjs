import {Worker,isMainThread,parentPort} from 'node:worker_threads'
import {openState} from '../../classroom-demo/server/continuity/storage.mjs'
import * as d from '../../classroom-demo/src/domain.js'
import {mkdtempSync,readFileSync,writeFileSync,renameSync,openSync,fsyncSync,closeSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {once} from 'node:events'
function dispatch(file,entry){
 const st=openState(file),s=st.getSnapshot(),o=s.orders.find(o=>o.id===entry.id)
 if(!o||entry.site!==s.restaurantId||o.approvedVersion!==entry.version||JSON.stringify(o.approvedLines)!==entry.lines)return 'held'
 if(o.sentAt)return 'replay'
 const res=st.commit(x=>d.sendApprovedOrder(x,entry.id,entry.key))
 return res.ok?'sent':'held'
}
if(!isMainThread){
 parentPort.on('message',file=>{const start=performance.now(),entry=JSON.parse(readFileSync(file+'.pending'))
  const status=dispatch(file,entry)
  parentPort.postMessage({status,workerMs:performance.now()-start})
 })
}else{
 const dir=mkdtempSync(join(tmpdir(),'pantri-queue-'))
 const approved=d.approveDraft(d.createSeed(),'draft-001',1,'mgr-ok').value,o=approved.orders[0]
 const entry={id:o.id,site:'restaurant-demo-1',version:1,lines:JSON.stringify(o.approvedLines),key:'confirmed-dispatch-1'}
 const retain=(file,obj)=>{
  const fd=openSync(file+'.new','w');try{writeFileSync(fd,JSON.stringify(obj));fsyncSync(fd)}finally{closeSync(fd)}renameSync(file+'.new',file+'.pending')
 }
 const rows=[]
 let worker
 async function launch(){worker=new Worker(new URL(import.meta.url));await once(worker,'online')}
 async function send(file){worker.postMessage(file);return (await once(worker,'message'))[0]}
 await launch()
 try{
 for(let i=-4;i<30;i++){
  const row={i},order=i%2?['queue','direct']:['direct','queue']
  for(const kind of order){
   const file=join(dir,i+'-'+kind)
   writeFileSync(file,d.serializeState(approved))
   const t=performance.now()
   if(kind==='queue'){
    retain(file,entry)
    const t1=performance.now()
    const r=await send(file);row.queue=performance.now()-t;row.save=t1-t;row.worker=r.workerMs
    assert.equal(r.status,'sent')
    if(i%5===0){await worker.terminate();await launch()}
    assert.equal((await send(file)).status,'replay')
    renameSync(file+'.pending',file+'.done')
   }else{
    assert.equal(dispatch(file,entry),'sent');row.direct=performance.now()-t
   }
   const after=openState(file).getSnapshot().orders[0]
   assert.equal(after.events.filter(e=>e.kind==='sent').length,1)
   assert.deepEqual(after.approvedLines,o.approvedLines)
  }
  if(i>=0)rows.push(row)
 }
 const file=join(dir,'cut')
 writeFileSync(file,d.serializeState(approved))
 for(const obj of [{...entry,site:'restaurant-demo-2'},{...entry,version:2},{...entry,lines:'[]'}]){
  retain(file,obj);assert.equal((await send(file)).status,'held')
  assert.equal(openState(file).getSnapshot().orders[0].sentAt,null)
 }
 retain(file,entry);await worker.terminate();await launch()
 assert.equal((await send(file)).status,'sent')
 const mean=Object.fromEntries(['direct','queue','worker','save'].map(k=>[k,rows.reduce((a,r)=>a+r[k],0)/rows.length]))
 writeFileSync(new URL('evidence/queue.json',import.meta.url),JSON.stringify({utc:new Date().toISOString(),mean,rows,discardedWarmups:4,replay:30,restartsAfter:6,holds:3,restartBefore:1},null,2))
 console.log(mean)
 }finally{await worker.terminate()}
}

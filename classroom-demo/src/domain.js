const ok = value => ({ok:true,value});
const fail = (message,code='INVALID') => ({ok:false,code,message});
const qty = n => Math.round(n*1000)/1000;
function validQuantity(n,unit,allowZero=false){return Number.isFinite(n)&&n>=0&&(allowZero||n>0)&&n<=1e9&&Math.abs(n-qty(n))<1e-8&&(unit==='kg'||Number.isInteger(n));}
function validDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;}
function validTimestamp(v){return typeof v==='string'&&validDate(v.slice(0,10))&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(v);}
function addDays(s,n){const d=new Date(s+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function dateDays(start,end){const out=[];if(!validDate(start)||!validDate(end)||end<start)return out;for(let d=start;d<=end&&out.length<370;d=addDays(d,1))out.push(d);return out;}
const entityId = (prefix,s) => `${prefix}-${s.nextId++}`;
function eventTime(s){const seconds=9*3600+s.nextId;return `${s.demoDate}T${String(Math.floor(seconds/3600)%24).padStart(2,'0')}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;}
function transition(state,operationId,work){if(!operationId)return fail('This operation needs an identifier.');if(state.operations.includes(operationId))return ok(state);const s=structuredClone(state);try{work(s);s.nextId++;s.operations.push(operationId);return ok(s);}catch(e){return fail(e.message)}}
function requireThat(condition,message){if(!condition)throw Error(message);}
function reservedForBatch(s,batchId){return qty(s.recoveries.filter(r=>!['cancelled','collected'].includes(r.status)).reduce((n,r)=>n+r.lines.filter(l=>l.batchId===batchId).reduce((a,l)=>a+l.quantity,0),0));}
function recordInventoryEvent(s,batch,kind,delta,operationId,reason='',orderId,recordedBy){const before=batch.quantity;batch.quantity=qty(before+delta);batch.updatedAt=eventTime(s);const previous=s.inventoryEvents.filter(e=>e.batchId===batch.id&&e.kind==='count').at(-1);const e={id:entityId('ev',s),restaurantId:s.restaurantId,ingredientId:batch.ingredientId,batchId:batch.id,kind,quantityDelta:qty(delta),unit:s.ingredients.find(i=>i.id===batch.ingredientId).unit,before,after:batch.quantity,occurredAt:batch.updatedAt,reason,operationId,unitCostCents:batch.unitCostCents,relatedOrderId:orderId??null,...(recordedBy ? {recordedBy} : {}),...(kind==='count'?{countedQuantity:batch.quantity}:{}),previousCorrectionId:kind==='count'?previous?.id??null:null};s.inventoryEvents.push(e);return e;}

function getIngredientSummary(s,id,asOf=s.demoDate){const i=s.ingredients.find(i=>i.id===id);if(!i)return null;const batches=s.batches.filter(b=>b.ingredientId===id&&b.restaurantId===s.restaurantId);const positive=batches.filter(b=>b.quantity>0);const onHand=qty(batches.reduce((n,b)=>n+b.quantity,0));const reserved=qty(batches.reduce((n,b)=>n+reservedForBatch(s,b.id),0));const usableStock=qty(positive.filter(b=>b.expiresOn&&b.expiresOn>=asOf).reduce((n,b)=>n+b.quantity-reservedForBatch(s,b.id),0));const risks=[];if(positive.some(b=>b.expiresOn&&b.expiresOn<asOf))risks.push('expired');if(positive.some(b=>!b.expiresOn))risks.push('unknown');if(usableStock<i.reorderPoint)risks.push('low');if(positive.some(b=>b.expiresOn&&b.expiresOn>=asOf&&b.expiresOn<=addDays(asOf,3)))risks.push('expiring');const nearest=positive.map(b=>b.expiresOn).filter(Boolean).sort()[0]??null;return{...i,batches,onHand,reserved,usableStock,nearest,status:risks[0]??'healthy',risks,updatedAt:batches.map(b=>b.updatedAt).sort().at(-1),valueCents:Math.round(batches.reduce((n,b)=>n+(b.unitCostCents??0)*b.quantity,0)),costCovered:batches.every(b=>b.unitCostCents!==null&&Number.isFinite(b.unitCostCents))};}
function selectInventory(state, filter = {}) {
  const query = (filter.query ?? '').trim().toLowerCase();
  const matchesRisk = item => {
    if (!filter.risk) return true;
    if (filter.primaryRisk) return item.status === filter.risk;
    if (filter.risk === 'attention') return item.risks.length > 0;
    if (filter.risk === 'healthy') return item.risks.length === 0;
    return item.risks.includes(filter.risk);
  };
  return state.ingredients.filter(item => item.restaurantId === state.restaurantId)
    .map(item => getIngredientSummary(state, item.id))
    .filter(item => (!query || item.name.toLowerCase().includes(query) || item.category.toLowerCase().includes(query))
      && (!filter.category || item.category === filter.category) && matchesRisk(item));
}
function applyInventoryCommand(state,c){return transition(state,c.operationId,s=>{let batch=s.batches.find(b=>b.id===c.batchId),ingredient=s.ingredients.find(i=>i.id===(c.ingredientId??batch?.ingredientId)&&i.restaurantId===s.restaurantId);requireThat(ingredient,'Ingredient not found in this restaurant.');requireThat(c.unit===ingredient.unit,'Use the ingredient’s original stock unit.');const amount=c.kind==='count'?c.countedQuantity:c.quantity;requireThat(validQuantity(amount,c.unit,c.kind==='count'),'Enter a valid quantity using the ingredient’s unit precision.');if(c.kind!=='receipt')requireThat(c.reason?.trim(),'A reason is required.');requireThat(['receipt','usage','waste','count'].includes(c.kind),'Unsupported record type.');if(c.kind==='receipt'){requireThat(c.expiresOn===null||validDate(c.expiresOn),'Enter a valid expiration date or choose Unknown.');requireThat(cost(c.unitCostCents), 'Enter a unit cost between $0 and $10,000,000 or leave it unknown.');let order;if(c.orderId){order=s.orders.find(o=>o.id===c.orderId&&o.restaurantId===s.restaurantId);requireThat(order?.sentAt,'Only a sent approved order can be received.');const line=order.approvedLines.find(l=>l.ingredientId===ingredient.id);requireThat(line&&line.unit===c.unit,'Ingredient or unit does not match the approved order.');requireThat(qty((order.receivedQuantities[ingredient.id]??0)+amount)<=line.managerQty,'Received quantity exceeds the approved remaining quantity.');order.receivedQuantities[ingredient.id]=qty((order.receivedQuantities[ingredient.id]??0)+amount);order.fulfillmentStatus=order.approvedLines.every(l=>(order.receivedQuantities[l.ingredientId]??0)>=l.managerQty)?'received':'partially_received';}if(batch){requireThat(batch.ingredientId===ingredient.id&&batch.restaurantId===s.restaurantId,'The batch does not belong to this ingredient.');requireThat(batch.expiresOn===c.expiresOn&&batch.unitCostCents===c.unitCostCents,'Existing batches retain their original expiration and cost. Create a new batch.');}else{batch={id:entityId('batch',s),restaurantId:s.restaurantId,ingredientId:ingredient.id,quantity:0,expiresOn:c.expiresOn,unitCostCents:c.unitCostCents,receivedAt:eventTime(s),updatedAt:eventTime(s)};s.batches.push(batch);}requireThat(validQuantity(qty(batch.quantity+amount),c.unit),'Resulting batch quantity exceeds the supported limit.');recordInventoryEvent(s,batch,'receipt',amount,c.operationId,c.reason??'Delivery recorded',c.orderId,c.recordedBy);}else{requireThat(batch&&batch.restaurantId===s.restaurantId&&batch.ingredientId===ingredient.id,'Select a valid batch belonging to this ingredient.');const reservation=reservedForBatch(s,batch.id);const delta=c.kind==='count'?qty(amount-batch.quantity):-amount;requireThat(qty(batch.quantity+delta)>=reservation,'Quantity exceeds available unreserved stock. Resolve reservations first.');recordInventoryEvent(s,batch,c.kind,delta,c.operationId,c.reason,undefined,c.recordedBy);}});}
function selectOverview(s){const items=selectInventory(s);const statuses={healthy:0,low:0,expiring:0,expired:0,unknown:0};for(const i of items)statuses[i.status]++;return{items,total:items.length,valueCents:items.reduce((n,i)=>n+i.valueCents,0),costCovered:items.filter(i=>i.costCovered).length,attention:items.filter(i=>i.risks.length).length,statuses,drafts:s.drafts.filter(d=>d.status==='draft').length,pendingReceipts:s.orders.filter(o=>o.sentAt&&o.fulfillmentStatus!=='received').length,categories:[...new Set(items.map(i=>i.category))].map(category=>({category,count:items.filter(i=>i.category===category).length}))};}

function recommendPurchase(s,input){const i=s.ingredients.find(i=>i.id===input.ingredientId&&i.restaurantId===s.restaurantId);if(!i)throw Error('Ingredient not found.');requireThat(validQuantity(input.dailyDemand,i.unit,true)&&Number.isInteger(input.horizonDays)&&input.horizonDays>=1&&input.horizonDays<=30,'Enter valid demand and a horizon of 1–30 days.');const end=addDays(s.demoDate,input.horizonDays-1);let stock=0,all=0;const notes=[];
 if(!s.inventoryEvents.some(e=>e.restaurantId===s.restaurantId&&e.ingredientId===i.id&&e.kind==='usage')) notes.push('No usage history. Demand is a supplied estimate.');
 for(const b of s.batches.filter(b=>b.ingredientId===i.id&&b.restaurantId===s.restaurantId)){
 requireThat(Number.isFinite(b.quantity)&&b.quantity>=0,'Unknown inventory quantity. Check the batch before planning.');
 all+=b.quantity;const reserved=reservedForBatch(s,b.id);if(!b.expiresOn){if(b.quantity)notes.push(`${b.id}: expiration unknown`);}else if(b.expiresOn<end){if(b.quantity)notes.push(`${b.id}: expires before ${end}`);}else{stock+=b.quantity-reserved;if(reserved)notes.push(`${b.id}: ${reserved} ${i.unit} reserved`);}}const forecastQty=qty(input.dailyDemand*input.horizonDays),usableStock=qty(stock),raw=Math.max(0,qty(forecastQty-usableStock)),suggestedQty=qty(Math.ceil((raw-1e-9)/i.packSize)*i.packSize);return{ingredientId:i.id,unit:i.unit,dailyDemand:input.dailyDemand,horizonDays:input.horizonDays,forecastQty,usableStock,excludedStock:qty(all-stock),exclusionNotes:notes,suggestedQty,managerQty:suggestedQty,unitCostCents:s.batches.find(b=>b.ingredientId===i.id)?.unitCostCents??null};}
/** PMC2_MODEL: P-F.0.3.1 / PA.3.1 Revise Purchase Drafts. Input: restaurant-scoped state, draft id and quantity edits. Control: editable draft and current version. Output: new unapproved version; no order. */
function editDraft(state,id,version,edits,operationId=`edit-${id}-${version}-${JSON.stringify(edits)}`){return transition(state,operationId,s=>{const d=s.drafts.find(d=>d.id===id&&d.restaurantId===s.restaurantId);requireThat(d?.status==='draft','This draft is no longer editable.');requireThat(d.version===version,'The draft has changed. Reload its current version.');for(const edit of edits){const l=d.lines.find(l=>l.ingredientId===edit.ingredientId);requireThat(l&&validQuantity(edit.managerQty,l.unit,true),'Enter a valid quantity for an ingredient in this draft.');l.managerQty=edit.managerQty;}d.version++;d.updatedAt=eventTime(s);});}
function refreshDraft(state,id,version,demands,operationId=`refresh-${id}-${version}`){return transition(state,operationId,s=>{const d=s.drafts.find(d=>d.id===id&&d.restaurantId===s.restaurantId);requireThat(d?.status==='draft'&&d.version===version,'The draft has changed. Reopen it.');d.lines=d.lines.map(l=>recommendPurchase(s,{ingredientId:l.ingredientId,dailyDemand:demands?.[l.ingredientId]??l.dailyDemand,horizonDays:2}));d.version++;d.updatedAt=eventTime(s);});}
/** PMC2_MODEL: P-F.0.3.2 / PA.3.2 Record Explicit Purchase Approval. Input: state and reviewed draft. Control: explicit UI approval, restaurant association and current version. Output: retained approvedLines snapshot. The UI invokes this only from Approve & send. */
function approveDraft(state,id,version,operationId){return transition(state,operationId,s=>{const d=s.drafts.find(d=>d.id===id&&d.restaurantId===s.restaurantId);requireThat(d?.status==='draft','This draft has already been approved.');requireThat(d.version===version,'The draft version has changed. Review it again.');const lines=d.lines.filter(l=>l.managerQty>0);requireThat(lines.length,'Add at least one nonzero purchase quantity.');for(const l of lines){requireThat(validQuantity(l.managerQty,l.unit),'Invalid purchase quantity.');const current=recommendPurchase(s,l);requireThat(current.usableStock===l.usableStock&&current.forecastQty===l.forecastQty,'Inventory changed. Refresh the recommendation before approving.');}const order={id:entityId('PO',s),restaurantId:s.restaurantId,supplierId:d.supplierId,sourceDraftId:d.id,approvedVersion:d.version,approvedLines:structuredClone(lines),approvedBy:'manager-demo-1',approvedAt:eventTime(s),sentAt:null,supplierStatus:'not_sent',fulfillmentStatus:'not_received',receivedQuantities:{},events:[{kind:'approved',occurredAt:eventTime(s),note:`Version ${d.version} explicitly approved`}],latestSupplierAt:null,owner:'Manager',followUp:''};s.orders.push(order);d.status='approved';});}
/** PMC2_MODEL: P-F.0.3.3 / PA.3.3 Transmit Approved Purchase Orders. Input: retained order id and operation id. Control: approved record and restaurant association. Output: unchanged approvedLines with awaiting_confirmation. Simulated handoff, not external network delivery. */
function sendApprovedOrder(state,id,operationId,note='Approved snapshot sent to simulated supplier'){return transition(state,operationId,s=>{const o=s.orders.find(o=>o.id===id&&o.restaurantId===s.restaurantId);requireThat(o,'Approved order not found.');if(o.sentAt)return;o.sentAt=eventTime(s);o.supplierStatus='awaiting_confirmation';o.events.push({kind:'sent',occurredAt:o.sentAt,note});});}
/** PMC2_MODEL: P-F.0.3.4 / PA.3.4 Maintain Supplier Order State. Input: associated supplier event. Control: sent order, restaurant, allowed kind and valid event time. Output: recorded simulated supplier state. Does not receive stock. */
function recordSupplierEvent(state,e){return transition(state,e.id,s=>{const o=s.orders.find(o=>o.id===e.transactionId&&o.restaurantId===e.restaurantId&&e.restaurantId===s.restaurantId);requireThat(o?.sentAt,'Select a sent order from this restaurant.');requireThat(['confirmed','partial','delayed','exception'].includes(e.kind),'Unknown supplier event.');requireThat(validTimestamp(e.occurredAt),'Invalid event time.');const event={...e,partnerType:'supplier',simulated:e.simulated??true};s.partnerEvents.push(event);o.events.push({...event,note:e.note||'Simulated supplier response'});if(!o.latestSupplierAt||e.occurredAt>=o.latestSupplierAt){o.supplierStatus=e.kind;o.latestSupplierAt=e.occurredAt;o.followUp=['delayed','exception'].includes(e.kind)?(e.note||'Manager to follow up with supplier'):'';} });}
function createDraftFromOrder(state,id,operationId){return transition(state,operationId,s=>{const o=s.orders.find(o=>o.id===id&&o.restaurantId===s.restaurantId);requireThat(o,'Approved order not found.');s.drafts.push({id:entityId('draft',s),createdByOperation:operationId,restaurantId:s.restaurantId,supplierId:o.supplierId,version:1,status:'draft',lines:o.approvedLines.map(l=>recommendPurchase(s,l)),updatedAt:eventTime(s)});});}

function requestRecovery(state,input,operationId){return transition(state,operationId,s=>{const b=s.batches.find(b=>b.id===input.batchId&&b.restaurantId===s.restaurantId),i=s.ingredients.find(i=>i.id===b?.ingredientId);requireThat(b&&i,'Select a valid batch.');requireThat(b.expiresOn&&b.expiresOn>=s.demoDate,'Recovery requests require a known, nonexpired batch.');requireThat(validQuantity(input.quantity,i.unit)&&input.quantity<=qty(b.quantity-reservedForBatch(s,b.id)),'Quantity exceeds available unreserved stock or has invalid precision.');requireThat(input.partnerId?.trim()&&input.requestedWindow?.trim(),'Partner and pickup window are required.');s.recoveries.push({id:entityId('REC',s),createdByOperation:operationId,restaurantId:s.restaurantId,partnerId:input.partnerId,lines:[{batchId:b.id,ingredientId:i.id,quantity:input.quantity,unit:i.unit}],requestedWindow:input.requestedWindow,...(input.commandId?{commandId:input.commandId}:{}),status:'requested',owner:'Manager',followUp:input.note??'',createdAt:eventTime(s),version:1,latestPartnerAt:null,events:[{kind:'requested',occurredAt:eventTime(s),note:'Collection request created; quantity reserved'}]});});}
function recordRecoveryEvent(state,e){return transition(state,e.id,s=>{const r=s.recoveries.find(r=>r.id===e.transactionId&&r.restaurantId===e.restaurantId&&e.restaurantId===s.restaurantId);requireThat(r&&!['collected','cancelled'].includes(r.status),'Select an active request.');requireThat(['accepted','exception'].includes(e.kind),'Unsupported recovery response.');requireThat(validTimestamp(e.occurredAt),'Invalid event time.');const event={...e,partnerType:'recovery',simulated:e.simulated??true};s.partnerEvents.push(event);r.events.push(event);if(!r.latestPartnerAt||e.occurredAt>=r.latestPartnerAt){r.status=e.kind;r.followUp=e.note??'';r.latestPartnerAt=e.occurredAt;r.version++;}});}
function cancelRecovery(state,id,operationId){return transition(state,operationId,s=>{const r=s.recoveries.find(r=>r.id===id&&r.restaurantId===s.restaurantId);requireThat(r&&!['cancelled','collected'].includes(r.status),'Request cannot be cancelled.');r.status='cancelled';r.version++;r.events.push({kind:'cancelled',occurredAt:eventTime(s),note:'Reservation released'});});}
function recordCollection(state,id,operationId,recordedBy){return transition(state,operationId,s=>{const r=s.recoveries.find(r=>r.id===id&&r.restaurantId===s.restaurantId);requireThat(r?.status==='accepted','Record an accepted request before collection.');for(const l of r.lines){const b=s.batches.find(b=>b.id===l.batchId);requireThat(b.quantity>=l.quantity,'Recorded stock no longer supports this collection.');recordInventoryEvent(s,b,'collection',-l.quantity,operationId,`Collection recorded for ${id}`,undefined,recordedBy);}r.status='collected';r.version++;r.events.push({kind:'collected',occurredAt:eventTime(s),note:'Physical collection explicitly recorded by '+(recordedBy??'manager')});});}

function selectCostSeries(state, range) {
  return dateDays(range.start, range.end).map(date => {
    const events = state.inventoryEvents.filter(event =>
      event.restaurantId === state.restaurantId && event.occurredAt.slice(0, 10) === date);
    const usage = events.filter(event => event.kind === 'usage');
    const waste = events.filter(event => event.kind === 'waste');
    const sumKnownCosts = entries => Math.round(entries.reduce(
      (sum, event) => sum + Math.abs(event.quantityDelta) * (event.unitCostCents ?? 0), 0));
    const isComplete = entries => entries.every(event => Number.isFinite(event.unitCostCents));
    const usageCostComplete = isComplete(usage);
    const wasteCostComplete = isComplete(waste);
    return {
      date,
      usageCents: sumKnownCosts(usage),
      wasteCents: sumKnownCosts(waste),
      usageCostComplete,
      wasteCostComplete,
      costComplete: usageCostComplete && wasteCostComplete,
    };
  });
}
function calculateReport(s,range){const days=dateDays(range.start,range.end),obs=days.map(d=>s.observations.find(o=>o.date===d&&o.restaurantId===s.restaurantId));const complete=days.length>0&&obs.every(o=>o?.observationComplete);const covers=obs.reduce((n,o)=>n+(o?.covers??0),0),opportunities=obs.reduce((n,o)=>n+(o?.opportunities??0),0),unavailable=obs.reduce((n,o)=>n+(o?.unavailable??0),0);const waste=s.inventoryEvents.filter(e=>e.restaurantId===s.restaurantId&&e.kind==='waste'&&e.occurredAt.slice(0,10)>=range.start&&e.occurredAt.slice(0,10)<=range.end);let mass=0,massComplete=true;for(const e of waste){const i=s.ingredients.find(i=>i.id===e.ingredientId);const weight=e.unit==='kg'?1:i?.unitWeightKg;if(!Number.isFinite(weight)){massComplete=false;}else mass+=Math.abs(e.quantityDelta)*weight;}const missing='Missing or incomplete observations for the selected period.';const wasteReason=!complete?missing:!massComplete?'Missing mass conversion for some waste records.':obs.some(o=>!Number.isFinite(o.covers))?'Missing diner cover counts.':covers<=0?'No diner covers recorded.':null;const stockReason=!complete?missing:obs.some(o=>!Number.isFinite(o.opportunities)||!Number.isFinite(o.unavailable))?'Missing stockout opportunity observations.':opportunities<=0?'No demand opportunities recorded.':null;return{range,covers,opportunities,unavailable,coverage:obs.filter(o=>o?.observationComplete).length,days:days.length,wasteKg:qty(mass),wasteMassComplete:massComplete,wasteCostComplete:waste.every(e=>Number.isFinite(e.unitCostCents)),wastePer100:{value:wasteReason?null:mass*100/covers,reason:wasteReason},stockoutRate:{value:stockReason?null:unavailable*100/opportunities,reason:stockReason},series:selectCostSeries(s,range),wasteEntries:waste.length};}
const exportDemoState=s=>JSON.stringify(s,null,2);

const CATALOG={
Proteins:['Sliced beef','Beef short rib','Beef brisket','Ground beef','Beef tendon','Pork belly','Pork shoulder','Pork loin','Pork ribs','Chicken thigh','Chicken breast','Chicken wings','Chicken stock bones','Lamb shoulder','Lamb slices','Duck breast','Turkey breast','Firm tofu','Soft tofu','Fried tofu','Tofu skin','Tempeh','Seitan','Beef meatballs','Pork meatballs','Chicken meatballs','Quail eggs','Soy curls','Sausage','Ham','Bacon'],
Produce:['Baby bok choy','Napa cabbage','Spinach','Romaine lettuce','Kale','Arugula','Cilantro','Parsley','Scallions','Yellow onions','Red onions','Garlic','Ginger','Carrots','Daikon radish','Potatoes','Sweet potatoes','Shiitake mushrooms','Enoki mushrooms','Oyster mushrooms','Button mushrooms','Tomatoes','Cucumbers','Bell peppers','Zucchini','Broccoli','Cauliflower','Bean sprouts'],
'Dry goods':['Jasmine rice','Brown rice','Rice noodles','Wheat noodles','Udon noodles','Glass noodles','Dried vermicelli','Dried shiitake','Dried seaweed','Sesame seeds','White pepper','Black pepper','Chili flakes','Star anise','Cinnamon sticks','Bay leaves','Cornstarch','All-purpose flour','Sugar','Salt','Dried red dates','Dried goji berries','Peanuts','Cashews','Dried beans','Oats'],
Seafood:['Shrimp','Scallops','Salmon fillet','Cod fillet','Tilapia','Mussels','Clams','Squid','Octopus','Fish balls','Crab sticks','Imitation crab','Fish cakes','Prawns','Oysters','White fish'],
'Dairy & eggs':['Large eggs','Butter','Heavy cream','Whole milk','Skim milk','Cheddar','Mozzarella','Parmesan','Cream cheese','Plain yogurt','Greek yogurt','Sour cream','Evaporated milk','Condensed milk','Egg whites','Egg yolks','Ghee','Feta'],
Other:['Soy sauce','Dark soy sauce','Oyster sauce','Chili oil','Sesame oil','Rice vinegar','Cooking wine','Hot pot base','Vegetable stock','Chicken stock','Canola oil','Olive oil','Sparkling water']};
function createSeed(restaurantId='restaurant-demo-1'){const s={schemaVersion:1,revision:0,restaurantId,demoDate:'2026-10-21',nextId:1000,ingredients:[],batches:[],drafts:[],orders:[],inventoryEvents:[],partnerEvents:[],recoveries:[],observations:[],operations:[]};
const low=new Set([0,12,41,60,78,101,120]),soon=new Set([5,17,27,34,48,65,73,86,96,111,129]);
for(const [category,names] of Object.entries(CATALOG))for(const name of names){const index=s.ingredients.length,id=`ing-${String(index+1).padStart(3,'0')}`,batchId=`batch-${String(index+1).padStart(3,'0')}`;const unit=category==='Other'?'bottle':name==='Large eggs'||name==='Quail eggs'?'tray':category==='Dry goods'?'bag':'kg';const quantity=index===0?8:low.has(index)?2:unit==='kg'?qty(15+(index*7%220)/10):12+index%24;const cost=category==='Proteins'?1450+index*9:category==='Seafood'?1800+index*7:350+index*4;s.ingredients.push({id,restaurantId:s.restaurantId,name,category,unit,reorderPoint:index===0?10:5,packSize:1,dailyDemand:index===0?6:unit==='kg'?4:2,defaultSupplierId:category==='Produce'?'Fresh Fields Produce':category==='Dry goods'||category==='Other'?'Pantry Supply Co.':'Prime Foods'});s.batches.push({id:batchId,restaurantId:s.restaurantId,ingredientId:id,quantity,expiresOn:addDays(s.demoDate,soon.has(index)?index%3+1:10+index%16),unitCostCents:cost,receivedAt:'2026-10-14T08:00:00',updatedAt:'2026-10-21T08:30:00'});}
// The historical ledger starts with opening receipts and reconciles to current batch quantities.
for(let j=0;j<7;j++){const date=addDays(s.demoDate,j-6);s.observations.push({date,restaurantId:s.restaurantId,covers:180+j*8,opportunities:550+j*12,unavailable:9+j%3,observationComplete:true});}
for(let n=0;n<s.batches.length;n++){const b=s.batches[n],i=s.ingredients[n];const movements=[];if(n>=18&&n<30&&i.unit==='kg')for(let d=0;d<7;d++){const date=addDays(s.demoDate,d-6);movements.push({kind:'usage',quantity:qty(.7+(n+d)%5*.2),occurredAt:date+(d===6?'T08:00:00':'T18:00:00'),reason:'Dinner service'});if((n+d)%3===0)movements.push({kind:'waste',quantity:.1,occurredAt:date+(d===6?'T08:15:00':'T19:00:00'),reason:'Preparation loss'});}let balance=qty(b.quantity+movements.reduce((sum,m)=>sum+m.quantity,0));s.inventoryEvents.push({id:`opening-${n}`,restaurantId:s.restaurantId,ingredientId:i.id,batchId:b.id,kind:'receipt',quantityDelta:balance,unit:i.unit,before:0,after:balance,occurredAt:'2026-10-14T08:00:00',reason:'Opening inventory',operationId:`seed-opening-${n}`,unitCostCents:b.unitCostCents});for(let m=0;m<movements.length;m++){const move=movements[m],before=balance;balance=qty(balance-move.quantity);s.inventoryEvents.push({id:`history-${n}-${m}`,restaurantId:s.restaurantId,ingredientId:i.id,batchId:b.id,kind:move.kind,quantityDelta:-move.quantity,unit:i.unit,before,after:balance,occurredAt:move.occurredAt,reason:move.reason,operationId:`seed-history-${n}-${m}`,unitCostCents:b.unitCostCents});}}
const draftDefs=[['draft-001','Prime Foods','ing-001'],['draft-002','Fresh Fields Produce','ing-042'],['draft-003','Pantry Supply Co.','ing-061']];for(const [id,supplierId,ingredientId] of draftDefs){const i=s.ingredients.find(i=>i.id===ingredientId);const line=recommendPurchase(s,{ingredientId,dailyDemand:ingredientId==='ing-001'?6:qty((s.batches.find(b=>b.ingredientId===ingredientId).quantity+4)/2),horizonDays:2});s.drafts.push({id,restaurantId:s.restaurantId,supplierId,version:1,status:'draft',lines:[line],updatedAt:'2026-10-21T08:45:00'});}return s;}


const text=v=>typeof v==='string'&&v.length>0;
const natural=v=>Number.isSafeInteger(v)&&v>=0;
const timestamp=validTimestamp;
const unique=rows=>rows.every(x=>text(x.id))&&new Set(rows.map(x=>x.id)).size===rows.length;
const cost=v=>v===null||(natural(v)&&v<=1e9);

function validateSaved(s,site='restaurant-demo-1'){
  if(s?.schemaVersion!==1||!natural(s.revision)||s.restaurantId!==site||!validDate(s.demoDate)||!natural(s.nextId))return false;
  for(const k of ['ingredients','batches','drafts','orders','inventoryEvents','partnerEvents','recoveries','observations','operations'])if(!Array.isArray(s[k]))return false;
  for(const rows of [s.ingredients,s.batches,s.drafts,s.orders,s.inventoryEvents,s.partnerEvents,s.recoveries])if(!unique(rows))return false;
  const scoped=x=>x.restaurantId===s.restaurantId;
  const ingredient=id=>s.ingredients.find(i=>i.id===id);
  const batch=id=>s.batches.find(b=>b.id===id);
  const line=l=>!!ingredient(l.ingredientId)&&l.unit===ingredient(l.ingredientId).unit&&validQuantity(l.managerQty,l.unit,true)&&validQuantity(l.suggestedQty,l.unit,true)&&Number.isFinite(l.forecastQty)&&l.forecastQty>=0&&Number.isFinite(l.usableStock)&&l.usableStock>=0&&Number.isFinite(l.excludedStock)&&l.excludedStock>=0&&Number.isFinite(l.dailyDemand)&&l.dailyDemand>=0&&natural(l.horizonDays)&&l.horizonDays>0&&Array.isArray(l.exclusionNotes)&&l.exclusionNotes.every(x=>typeof x==='string')&&cost(l.unitCostCents);
  const history=events=>Array.isArray(events)&&events.every(e=>text(e.kind)&&timestamp(e.occurredAt));
  if(!s.ingredients.length||!s.ingredients.every(i=>scoped(i)&&text(i.name)&&['Produce','Proteins','Dry goods','Seafood','Dairy & eggs','Other'].includes(i.category)&&['kg','bag','bottle','tray'].includes(i.unit)&&validQuantity(i.reorderPoint,i.unit,true)&&validQuantity(i.packSize,i.unit)&&text(i.defaultSupplierId)&&(i.unitWeightKg===undefined||(Number.isFinite(i.unitWeightKg)&&i.unitWeightKg>0))))return false;
  if(!s.batches.every(b=>scoped(b)&&ingredient(b.ingredientId)&&validQuantity(b.quantity,ingredient(b.ingredientId).unit,true)&&(b.expiresOn===null||validDate(b.expiresOn))&&cost(b.unitCostCents)&&timestamp(b.receivedAt)&&timestamp(b.updatedAt)))return false;
  if(!s.drafts.every(d=>scoped(d)&&text(d.supplierId)&&['draft','approved'].includes(d.status)&&natural(d.version)&&d.version>0&&Array.isArray(d.lines)&&d.lines.length>0&&d.lines.every(line)&&timestamp(d.updatedAt)))return false;
  if(!s.orders.every(o=>scoped(o)&&text(o.supplierId)&&natural(o.approvedVersion)&&o.approvedVersion>0&&s.drafts.some(d=>d.id===o.sourceDraftId)&&Array.isArray(o.approvedLines)&&o.approvedLines.length>0&&o.approvedLines.every(line)&&timestamp(o.approvedAt)&&(o.sentAt===null||timestamp(o.sentAt))&&['not_sent','awaiting_confirmation','confirmed','partial','delayed','exception'].includes(o.supplierStatus)&&['not_received','partially_received','received'].includes(o.fulfillmentStatus)&&history(o.events)&&o.receivedQuantities&&typeof o.receivedQuantities==='object'&&Object.entries(o.receivedQuantities).every(([id,n])=>o.approvedLines.some(l=>l.ingredientId===id&&validQuantity(n,l.unit,true)&&n<=l.managerQty))))return false;
  const corrections=new Map();
  for(const e of s.inventoryEvents){
    if(e.kind==='count'){
      if((e.previousCorrectionId??null)!==(corrections.get(e.batchId)??null))return false;
      corrections.set(e.batchId,e.id);
    }
    if(e.relatedOrderId && !s.orders.some(o=>o.id===e.relatedOrderId&&o.approvedLines.some(l=>l.ingredientId===e.ingredientId)))return false;
  }
  for(const o of s.orders)for(const [ingredient,n] of Object.entries(o.receivedQuantities)){
    const linked=s.inventoryEvents.filter(e=>e.kind==='receipt'&&e.relatedOrderId===o.id&&e.ingredientId===ingredient);
    if(Math.abs(linked.reduce((total,e)=>total+e.quantityDelta,0)-n)>0.000001)return false;
  }
  if(s.purchaseLedger && (!Array.isArray(s.purchaseLedger)||!s.purchaseLedger.every(e=>scoped(e)&&s.operations.includes(e.eventId)&&
    s.drafts.some(d=>d.id===e.draftId)&&(!e.orderId||s.orders.some(o=>o.id===e.orderId&&o.sourceDraftId===e.draftId&&
    o.approvedVersion===e.version&&JSON.stringify(o.approvedLines)===JSON.stringify(e.lines)))&&
    (!e.approvalRef||s.purchaseLedger.some(a=>a.eventId===e.approvalRef&&a.orderId===e.orderId&&a.eventType.endsWith('/approval'))))))return false;
  if(!s.inventoryEvents.every(e=>scoped(e)&&ingredient(e.ingredientId)&&batch(e.batchId)?.ingredientId===e.ingredientId&&['receipt','usage','waste','count','collection'].includes(e.kind)&&e.unit===ingredient(e.ingredientId).unit&&Number.isFinite(e.quantityDelta)&&Number.isFinite(e.before)&&e.before>=0&&Number.isFinite(e.after)&&e.after>=0&&Math.abs(e.after-e.before-e.quantityDelta)<.000001&&cost(e.unitCostCents)&&timestamp(e.occurredAt)))return false;
  if(!s.recoveries.every(r=>scoped(r)&&text(r.partnerId)&&text(r.requestedWindow)&&['requested','accepted','exception','cancelled','collected'].includes(r.status)&&Array.isArray(r.lines)&&r.lines.length>0&&r.lines.every(l=>batch(l.batchId)?.ingredientId===l.ingredientId&&ingredient(l.ingredientId)?.unit===l.unit&&validQuantity(l.quantity,l.unit))&&history(r.events)))return false;
  for(const b of s.batches){const reserved=s.recoveries.filter(r=>!['cancelled','collected'].includes(r.status)).reduce((n,r)=>n+r.lines.filter(l=>l.batchId===b.id).reduce((a,l)=>a+l.quantity,0),0);if(reserved>b.quantity+1e-9)return false;}
  if(!s.partnerEvents.every(e=>scoped(e)&&timestamp(e.occurredAt)&&['supplier','recovery'].includes(e.partnerType)&&typeof e.simulated==='boolean'&&(e.partnerType==='supplier'?s.orders.some(o=>o.id===e.transactionId):s.recoveries.some(r=>r.id===e.transactionId))))return false;
  if(!s.observations.every(o=>scoped(o)&&validDate(o.date)&&[o.covers,o.opportunities,o.unavailable].every(n=>n===null||natural(n))&&(o.opportunities===null||o.unavailable===null||o.unavailable<=o.opportunities)&&typeof o.observationComplete==='boolean'))return false;
  if (new Set(s.orders.map(order => order.sourceDraftId)).size !== s.orders.length) return false;
  for (const draft of s.drafts) {
    const order = s.orders.find(candidate => candidate.sourceDraftId === draft.id);
    if (draft.status === 'draft' && order) return false;
    if (draft.status === 'approved' && (!order || order.approvedVersion !== draft.version ||
        order.supplierId !== draft.supplierId ||
        JSON.stringify(order.approvedLines) !== JSON.stringify(draft.lines.filter(line => line.managerQty > 0)))) {
      return false;
    }
  }
  if(s.taskPolicy && (!scoped(s.taskPolicy) || s.taskPolicy.actor!=='support' || !natural(s.taskPolicy.version) || !validDate(s.taskPolicy.start) || !validDate(s.taskPolicy.end) || !Array.isArray(s.taskPolicy.tasks)))return false;
  const commands=s.supportCommands??[];
  if(!Array.isArray(commands)||!commands.every(c=>scoped(c)&&c.actor==='support'&&text(c.commandId)&&s.operations.includes(c.operation))||new Set(commands.map(x=>x.commandId)).size!==commands.length)return false;
  const tied=s.recoveries.filter(r=>r.commandId);
  if(new Set(tied.map(r=>r.commandId)).size!==tied.length||tied.some(r=>!commands.some(c=>c.commandId===r.commandId&&c.task==='collection'&&c.partnerId===r.partnerId&&c.requestedWindow===r.requestedWindow&&c.batchId===r.lines[0]?.batchId&&c.quantity===r.lines[0]?.quantity)))return false;
  if((s.observationHistory??[]).some(x=>!scoped(x))||s.orders.some(o=>o.dispositions?.some(d=>!scoped(d)||d.orderId!==o.id||d.actor!=='support')))return false;
  return s.operations.every(text)&&new Set(s.operations).size===s.operations.length;
}

const STORAGE_KEY = 'pantri.final.v1';
function freezeTree(x){if(x&&typeof x==='object'&&!Object.isFrozen(x)){Object.freeze(x);Object.values(x).forEach(freezeTree)}return x;}
const STORAGE_FORMAT = 'pantri-checkpoint-v1';
const RESET_OPERATION_PREFIX = 'pantri-reset-';

function serializeState(current, checkpoint = null) {
  return JSON.stringify({ format: STORAGE_FORMAT, current, checkpoint });
}

function usableCheckpoint(value,site) {
  try {
    return validateSaved(value,site);
  } catch {
    return false;
  }
}

function createDemoService(storage,site='restaurant-demo-1') {
  let state = freezeTree(createSeed(site));
  let problem = null;
  let raw = null;
  let checkpoint = null;
  const listeners = new Set();

  function load() {
    raw = null;
    checkpoint = null;
    try {
      raw = storage.getItem(STORAGE_KEY);
      if (raw !== null) {
        const record = JSON.parse(raw);
        const versioned = record?.format === STORAGE_FORMAT;
        const current = versioned ? record.current : record;
        if (versioned && usableCheckpoint(record.checkpoint,site)) checkpoint = record.checkpoint;
        if (!validateSaved(current,site)) throw Error('Saved approval or transaction records are inconsistent or damaged.');
        state = freezeTree(current);
      } else {
        state = freezeTree(createSeed(site));
      }
      problem = null;
    } catch (error) {
      problem = `Saved data could not be loaded: ${error.message} Download the saved record and reconcile before continuing.`;
    }
  }

  function notify() {
    for (const listener of listeners) listener(state);
  }

  function persist(next, previous) {
    const serialized = serializeState(next, previous);
    storage.setItem(STORAGE_KEY, serialized);
    state = freezeTree(next);
    raw = serialized;
    checkpoint = previous;
    problem = null;
    notify();
    return ok(state);
  }

  function markExternalChange(latest) {
    if (latest !== undefined) raw = latest;
    problem = 'Saved data changed outside this workspace. Reload it before continuing.';
    notify();
  }

  load();
  return {
    getSnapshot: () => state,
    getProblem: () => problem,
    getRaw: () => raw,
    getCheckpoint: () => checkpoint === null ? null : exportDemoState(checkpoint),
    getCheckpointRevision: () => checkpoint?.revision ?? null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reload() {
      load();
      notify();
      return !problem;
    },
    markExternalChange,
    commit(work) {
      if (problem) return fail(problem, 'STORAGE');
      try {
        const latest = storage.getItem(STORAGE_KEY);
        if (latest !== raw) {
          markExternalChange(latest);
          return fail(problem, 'CONFLICT');
        }
        const result = work(state);
        if (!result.ok) return result;
        if (result.value === state) return ok(state);
        const next = { ...result.value, revision: state.revision + 1 };
        if (!validateSaved(next,site)) return fail('Changes would leave inconsistent transaction records.', 'INVALID_STATE');
        return persist(next, state);
      } catch (error) {
        return fail(`Changes were not saved: ${error.message}`, 'STORAGE');
      }
    },
    resetDemo(operationId) {
      try {
        const latest = storage.getItem(STORAGE_KEY);
        if (latest !== raw) {
          markExternalChange(latest);
          return fail(problem, 'CONFLICT');
        }
        const resetOperations = [...new Set([
          ...state.operations, ...(checkpoint?.operations ?? []),
        ].filter(key => key.startsWith(RESET_OPERATION_PREFIX)))];
        if (operationId && (state.operations.includes(operationId) || resetOperations.includes(operationId))) {
          return problem ? fail(problem, 'STORAGE') : ok(state);
        }
        const next = { ...createSeed(site), revision: state.revision + 1 };
        if (operationId) next.operations.push(...resetOperations, operationId);
        return persist(next, null);
      } catch (error) {
        return fail(`Reset could not be saved: ${error.message}`, 'STORAGE');
      }
    },
  };
}

export {
  RESET_OPERATION_PREFIX, recommendPurchase, addDays, approveDraft, applyInventoryCommand, calculateReport, cancelRecovery, createDemoService,
  createDraftFromOrder, createSeed, editDraft, eventTime, getIngredientSummary, qty, recordCollection,
  recordRecoveryEvent, recordSupplierEvent, refreshDraft, requestRecovery, selectInventory,
  sendApprovedOrder, serializeState, validDate, validQuantity, validTimestamp,
};

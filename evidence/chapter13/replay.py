import argparse, json, os, pathlib, re, subprocess, tempfile, time, uuid, urllib.request, urllib.error
import yaml, jsonschema
from collections import defaultdict
parser=argparse.ArgumentParser(description='Exercise the classroom HTTP contract on isolated synthetic state.')
parser.add_argument('--repo', type=pathlib.Path, default=pathlib.Path(__file__).resolve().parents[2])
parser.add_argument('--output', type=pathlib.Path, required=True)
parser.add_argument('--live', action='store_true', help='Require live Ollama classification on the final stock question.')
args=parser.parse_args()
R=args.repo.resolve()
run=tempfile.TemporaryDirectory(prefix='pantri-replay-')
W=pathlib.Path(run.name)
observed={}
if args.output.exists():
    parser.error('Choose a new output file to preserve earlier observations.')
spec=yaml.safe_load((R/'classroom-demo/contracts/pantri-api.yaml').read_text(encoding='utf8'))
stats=defaultdict(list)
def check(schema,x):
    jsonschema.Draft202012Validator({'$defs':{},'components':spec['components'],**schema} ).validate(x)
def call(method,p,role=None,body=None,expected=200,bad=False):
    path=p.split('?')[0]
    pattern=next(k for k in spec['paths'] if re.fullmatch(k.replace('{id}','[^/]+'),path) and method.lower() in spec['paths'][k])
    op=spec['paths'][pattern][method.lower()]
    headers={}
    if role: headers['Authorization']='Bearer '+tokens[role]
    if body is not None:
        headers['Content-Type']='application/json'
        if method in ('POST','PATCH') and 'assistant' not in p: body={'operationId':uuid.uuid4().hex,**body}
        check(op['requestBody']['content']['application/json']['schema'],body)
    if bad and p in ('/api/health','/api/accounts','/api/sessions'):headers['Origin']='https://example.invalid'
    req=urllib.request.Request(base+p,data=json.dumps(body).encode() if body is not None else None,headers=headers,method=method)
    t=time.perf_counter()
    try: res=urllib.request.urlopen(req,timeout=30)
    except urllib.error.HTTPError as e: res=e
    with res: raw=res.read(); status=res.status
    ms=1000*(time.perf_counter()-t); x=json.loads(raw)
    assert status==expected,(method,p,status,expected,str(x)[:150])
    rs=op['responses'][str(status)]
    if '$ref' in rs: rs=spec['components']['responses'][rs['$ref'].split('/')[-1]]
    check(rs['content']['application/json']['schema'],x)
    stats[op['operationId']].append([status,round(ms,2),len(raw)])
    return x
env={**os.environ,'PANTRI_MODEL_ENABLED':'1' if args.live else '0','PANTRI_DEMO_PORT':'0','PANTRI_DATA_FILE':str(W/'load-state.json')}
proc=subprocess.Popen(['node','classroom-demo/serve.mjs'],cwd=R,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
try:
    while True:
        ln=proc.stdout.readline()
        if 'http://127.0.0.1:' in ln: base=re.search(r'http://127.0.0.1:\d+',ln)[0];break
        if proc.poll()!=None: raise ValueError(ln)
    import threading
    def drain():
        for unused in proc.stdout:
            pass
    threading.Thread(target=drain,daemon=True).start()
    assert 'PANTRI' in urllib.request.urlopen(base).read().decode()
    if args.live:
        deadline=time.monotonic()+100
        while time.monotonic()<deadline:
            with urllib.request.urlopen(base+'/api/health') as response:
                observed['health']=json.load(response)['model']
            if observed['health']['status']=='ready':break
            time.sleep(1)
        assert observed['health']['status']=='ready', observed['health']
    for rep in range(1 if args.live else 6):
        tokens={}
        def g(p,role='manager'):return call('GET','/api/'+p,role)
        def w(p,body,role='manager'):return call('POST','/api/'+p,role,body)
        g('health',None); acc=g('accounts',None)
        for a in acc['accounts']:
            tokens[a['id']]=call('POST','/api/sessions',body={'accountId':a['id']},expected=201)['token']
        w('demo/reset',{});g('snapshot');g('support','support');g('inventory','staff');g('drafts');g('drafts/draft-001');observed['draftSource']=g('drafts/draft-001/explanation')['explanation']['source']
        w('drafts/draft-002/refresh',{'version':1})
        call('PATCH','/api/drafts/draft-001','manager',{'version':1,'edits':[{'ingredientId':'ing-001','managerQty':5}]})
        order='orders/'+w('drafts/draft-001/approval',{'version':2})['recordId']
        w(order+'/dispatch',{});g('orders','supplier');w(order+'/supplier-events',{'kind':'confirmed'},'supplier')
        assert g('inventory/ing-001','staff')['item']['onHand']==8
        w('inventory/records',{'kind':'receipt','ingredientId':'ing-001','quantity':5,'unit':'kg','unitCostCents':1450,'orderId':order.split('/')[1],'expiresOn':'2026-10-28'},'staff')
        assert g('inventory/ing-001')['item']['onHand']==13
        w('inventory/records',{'kind':'waste','ingredientId':'ing-001','batchId':'batch-001','quantity':1,'unit':'kg','reason':'Overproduction'},'staff')
        req={'batchId':'batch-001','quantity':1,'partnerId':'Community Food Recovery','requestedWindow':'Today 3 PM'}
        rec='recoveries/'+w('recoveries',req)['recordId']
        assert g('inventory/ing-001')['item']['onHand']==12
        w(rec+'/partner-events',{'kind':'accepted'},'recovery');g('recoveries','recovery');w(rec+'/collection',{},'recovery')
        assert g('inventory/ing-001')['item']['onHand']==11
        rec='recoveries/'+w('recoveries',req)['recordId'];w(rec+'/cancellation',{})
        w(order+'/follow-up-drafts',{});g('reports?period=today');g('reports/waste-insights?period=today')
        answer=w('assistant/questions',{'question':'How much sliced beef do we have?'})
        assert '11 kg' in answer['answer']['text']
        assert answer['understoodBy']==('model' if args.live else 'keywords'), answer['understoodBy']
        observed.update(assistantSource=answer['understoodBy'],onHandKgAfterConfirmationReceiptWastePickup=[8,13,12,11])
        g('storage/raw');g('checkpoints/previous'); assert len(stats)==29
    for path,methods in spec['paths'].items():
        for m,op in methods.items():
            if not isinstance(op,dict) or 'operationId' not in op: continue
            p=path.replace('{id}','test-id')
            public=p in ['/api/health','/api/accounts','/api/sessions']
            if m=='post' and p=='/api/sessions': b={'accountId':'manager'}
            else:b=None
            call(m.upper(),p,body=b,expected=403 if public else 401,bad=True)
    args.output.write_text(json.dumps(dict(operations=stats,observed=observed),indent=2)+'\n', encoding='utf8')
    print('verified',len(stats),'operations;',sum(map(len,stats.values())),'responses')
finally:
    proc.terminate();proc.wait();run.cleanup()

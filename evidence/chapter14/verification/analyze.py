import csv, json, math, random, statistics as st
from pathlib import Path
from collections import Counter
w=Path(__file__).resolve().parent
def load(n):return json.loads((w/n).read_text())
p=load('policy.json');rows=load('restarts.json')
assert len(rows)==40 and len(p)==15
d=list(csv.DictReader((w/'duration_ledger.csv').open(encoding='utf-8-sig')))
rng=random.Random(515114);u=[rng.random() for _ in range(10000)];a=[];hits=[]
for s in ['S1','S2']:
 stages=sorted([r for r in d if r['number'].startswith('SIM.'+s+'.')],key=lambda r:r['number'])
 times={};total=0
 for r in stages:
  total+=float(r['value']);times[r['name']]=total
 lo,hi=times['Save Approval'],times['Save Dispatch']
 v=[int(lo<=phase*total<hi) for phase in u];hits.append(v)
 a.append(dict(scenario=s,lo=lo,hi=hi,total=total,theory=(hi-lo)/total,observed=st.mean(v),count=sum(v)))
paired=[b-a for a,b in zip(*hits)]
summary=dict(allowed=sum(x['pass'] for x in p if x['expected']==200),denied=sum(x['pass'] for x in p if x['expected']==403),intact=sum(x['equal'] for x in rows),replays=sum(x['replay'] is True for x in rows),recordInstances=sum(sum(r['records'].values()) for r in rows),fieldInstances=sum(r['linkFields'] for r in rows),median=st.median(r['ms'] for r in rows),low=min(r['ms'] for r in rows),high=max(r['ms'] for r in rows),ci=40/(40+1.95996398454005**2),model=a,diff=st.mean(paired),se=st.stdev(paired)/math.sqrt(len(paired)))
(w/'statistics.json').write_text(json.dumps(summary,indent=2))
print(summary)

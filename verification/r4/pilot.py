"""Offline 28-day audit. Inputs use ISO dates and UTC minute indices within each declared operating day.
One disjoint interval per row [first, stop), after split at every workflow, outage and probe change.
Include explicit closed hours. Two logs must agree on availability and purchase attribution.
"""
import csv,sys,datetime,json
calendar='site,date,first,stop,workflows,calendar_ref'.split(',')
observation='site,date,first,stop,workflow,state,purchase,probe_ref,independent_ref'.split(',')
def audit(days,logs):
 D={};obs={};keys=set()
 for r in days:
  site=r['site'].strip();date=datetime.date.fromisoformat(r['date'])
  if not site or not r['calendar_ref'].strip():raise ValueError('Missing site or calendar authority')
  a,b=int(r['first']),int(r['stop']);flows=r['workflows'].strip()
  if not flows or not 0<=a<b<=1440:raise ValueError('Invalid interval')
  D.setdefault(site,{}).setdefault(date,[]).append((a,b,flows))
 if not D:raise ValueError('No approved calendar')
 for r in logs:
  key=(r['site'],datetime.date.fromisoformat(r['date']),int(r['first']),int(r['stop']),r['workflow'])
  if key in obs:raise ValueError('Duplicate interval observation')
  obs[key]=r
 out={}
 for site,day in D.items():
  if len(day)!=28 or (max(day)-min(day)).days!=27:raise ValueError('Require 28 consecutive dates per site')
  minutes=lost=pcr=gap=0;exceptions=[]
  for date,rows in sorted(day.items()):
   cursor=0
   for a,b,flows in sorted(rows):
    if a!=cursor:raise ValueError('Overlapping or unaccounted time')
    cursor=b
    if flows=='CLOSED':continue
    minutes+=b-a;down=purchase=unknown=False
    for flow in set(flows.split('|')):
     key=(site,date,a,b,flow);keys.add(key);r=obs.get(key)
     if not r or r['state'] not in ('up','down') or r['purchase'] not in ('0','1') or not r['probe_ref'].strip() or not r['independent_ref'].strip() or r['probe_ref']==r['independent_ref'] or (r['purchase']=='1' and r['state']!='down'):
      unknown=True;continue
     down|=r['state']=='down';purchase|=r['purchase']=='1'
    lost+=(b-a)*down;pcr+=(b-a)*purchase;gap+=(b-a)*unknown
    if down or unknown:exceptions.append([date.isoformat(),a,b,down,purchase,unknown])
   if cursor!=1440:raise ValueError('Incomplete day')
  if not minutes:raise ValueError('Zero operating denominator')
  result=lambda ok:'Inconclusive' if gap else 'Within limit' if ok else 'Outside limit'
  out[site]=dict(operating=minutes,unavailable=lost,purchase_unavailable=pcr,gap=gap,
   availability_pct=None if gap else 100*(minutes-lost)/minutes,purchase_outage_pct=None if gap else 100*pcr/minutes,
   system=result(100*lost<=minutes),purchase=result(100*lost<=minutes and 10000*pcr<=15*minutes),exceptions=exceptions)
 if set(obs)-keys:raise ValueError('Out-of-calendar log')
 return out
def test():
 rows=[];obs=[]
 for i in range(28):
  date=str(datetime.date(2026,1,1)+datetime.timedelta(days=i))
  for a,b in [(0,1),(1,1440)]:
   rows.append(dict(zip(calendar,['synthetic',date,a,b,'A|B','test'])))
   for f in 'AB':obs.append(dict(zip(observation,['synthetic',date,a,b,f,'down' if a==0 else 'up','1' if a==0 else '0','p','i'])))
 def run(log):return audit(rows,log)['synthetic']
 assert run(obs)['unavailable']==28 and run(obs)['purchase']=='Within limit'
 assert run(obs[:-1])['system']=='Inconclusive'
 copy=[dict(r) for r in obs];copy[2].update(state='down',purchase='1')
 assert run(copy)['system']=='Outside limit'
 try:audit(rows[:-2],obs)
 except ValueError:pass
 else:raise AssertionError('short calendar')
 print('PASS: synthetic controls only. 28 overlapping outage pairs, missing observation, excess downtime, short calendar.')
if __name__=='__main__':
 if sys.argv[1:]==['--test']:test()
 else:
  if len(sys.argv)!=3:sys.exit('python pilot.py calendar.csv observations.csv')
  print(json.dumps(audit(*(list(csv.DictReader(open(f,encoding='utf-8-sig')))for f in sys.argv[1:])),indent=2))

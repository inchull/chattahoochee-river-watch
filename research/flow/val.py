import json,statistics as st
H=json.load(open('q_hourly.json'));hrs=sorted(H['02334430:00060'])
dam=[H['02334430:00060'].get(h) for h in hrs]
K={'02334653':[0,0.01,0.43,0.379,0.016,0.176,0.018,0.081,0,0.041,0,0.019,0,0.015,0.002,0.012,0.005,0.011,0.006,0.012,0.006,0.01,0.009,0.003,0.014,0.001,0.001,0.001,0.003,0.009,0,0.005,0.001,0.004,0.003,0.005,0,0.002,0,0.001],
'02335000':[.001,.002,.003,.01,.045,.119,.152,.141,.127,.107,.088,.071,.057,.045,.035,.028,.022,.016,.012,.009,.007,.005,.005,.004,.004,.003,0,0,.002,.003,.001,0,.001,.001,0,0,0,.002,.001,.001],
'02335450':[.002,.001,.002,.002,.003,.004,.011,.026,.057,.093,.109,.109,.101,.09,.078,.066,.056,.047,.04,.032,.026,.021,.017,.014,.011,.009,.008,.008,.006,.002,.001,.001,.001,.001]}
rain=[(H['02335000:00045'].get(h) or 0) for h in hrs]
def routed(k,i): 
  s=0
  for h,w in enumerate(k):
    v=dam[i-h]
    if v is None: return None
    s+=w*v
  return s
for g,k in K.items():
  y=[H[g+':00060'].get(h) for h in hrs]
  for lead in (6,12,24):
    errs=[];pers=[]
    for i0 in range(60,len(hrs)-lead,7):
      i=i0+lead
      if sum(rain[i0-48:i+1])>0.15 or y[i0] is None or y[i] is None: continue
      r0=routed(k,i0);r1=routed(k,i)
      if r0 is None or r1 is None: continue
      p=y[i0]-r0+r1; errs.append(abs(p-y[i])/y[i]); pers.append(abs(y[i0]-y[i])/y[i])
    errs.sort();pers.sort()
    print(g,lead,'h  model median err',f'{100*st.median(errs):.1f}%','p90',f'{100*errs[int(.9*len(errs))]:.0f}%','| no-model',f'{100*st.median(pers):.1f}%','p90',f'{100*pers[int(.9*len(pers))]:.0f}%')

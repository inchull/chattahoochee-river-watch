import json,numpy as np
from scipy.optimize import nnls
H=json.load(open('q_hourly.json'))
hrs=sorted(H['02334430:00060'])
dam=np.array([H['02334430:00060'].get(h,np.nan) for h in hrs])
rain=np.array([np.nansum([H.get(k,{}).get(h,0) for k in ['02335000:00045','02334653:00045']])/2 for h in hrs])
NK=40
for g,name in [('02334653','McGinnis'),('02335000','Medlock'),('02335450','Roswell'),('02335815','belowMF')]:
  y=np.array([H[g+':00060'].get(h,np.nan) for h in hrs])
  rows=[];ys=[];blk=[]
  r48=np.convolve(rain,np.ones(72))[:len(rain)]
  for i in range(NK,len(hrs)):
    x=(dam[i-NK+1:i+1]-dam[i-NK:i])[::-1]
    if np.isnan(x).any() or np.isnan(y[i]) or np.isnan(y[i-1]) or r48[i]>0.15: continue
    rows.append(x);ys.append(y[i]-y[i-1])
  X=np.array(rows)/1000;Y=np.array(ys)/1000
  A=X;k,_=nnls(A,Y)
  ker=k[:NK];pred=A@k
  print(name,'n',len(Y),'sum',ker.sum().round(3),'rmse',(1000*np.sqrt(np.mean((pred-Y)**2))).round(1), 'R2', (1-np.var(pred-Y)/np.var(Y)).round(3))
  print('  ',[round(v,3) for v in ker])

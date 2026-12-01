import json,urllib.request,datetime as dt,time
sites='02334430,02334653,02335000,02335450,02335815,02336000'
out={}
start=dt.date(2025,11,1)
while start<dt.date(2026,12,1):
  end=min(start+dt.timedelta(days=60),dt.date(2026,12,1))
  u=f'https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all&sites={sites}&parameterCd=00060,00045&startDT={start}&endDT={end}'
  for k in range(3):
    try: j=json.load(urllib.request.urlopen(u,timeout=120));break
    except Exception as e: print('retry',e);time.sleep(5)
  for ts in j['value']['timeSeries']:
    key=ts['sourceInfo']['siteCode'][0]['value']+':'+ts['variable']['variableCode'][0]['value']
    for blk in ts['values']:
      for v in blk['value']:
        if v['value']=='-999999':continue
        h=v['dateTime'][:13]  # local hour
        out.setdefault(key,{}).setdefault(h,[]).append(float(v['value']))
  print(start,'ok',flush=True);start=end
H={k:{h:(sum(v) if k.endswith('00045') else sum(v)/len(v)) for h,v in d.items()} for k,d in out.items()}
json.dump(H,open('q_hourly.json','w'))
print({k:len(v) for k,v in H.items()})

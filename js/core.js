// Hooch Watch shared helpers: formatting, sun times, lookups. Used by every river page.
const $=id=>document.getElementById(id);
const fmtT=d=>d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
// "Last checked 12:31 PM" (weekday added when the last check wasn't today)
const lastChecked=()=>{if(!SCHED||!SCHED.updated) return 'Last checked: never'; const u=new Date(SCHED.updated); return 'Last checked '+(dayKey(u)===dayKey(new Date())?'':u.toLocaleDateString([], {weekday:'short'})+' ')+fmtT(u);};
const fmtDT=d=>{const today=new Date();
  const day=d.toDateString()===today.toDateString()?'':d.toLocaleDateString([], {weekday:'short'})+' ';
  return day+fmtT(d)};
const relH=d=>{const h=(d-Date.now())/H, a=Math.abs(h), v=a<1?Math.round(a*60)+' min':a.toFixed(1)+' h'; return h>=0?'in '+v:v+' ago'};
function last(a){return a&&a.length?a[a.length-1]:null}
function pct(arr,p){const s=[...arr].sort((a,b)=>a-b);return s[Math.floor((s.length-1)*p)]}
function sun(date){
  // NOAA simplified sunrise/sunset
  const rad=Math.PI/180, d=new Date(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate(),12));
  const n=Math.floor((d-Date.UTC(2000,0,1,12))/86400e3)+0.0008;
  const J=n-LON/360, M=(357.5291+0.98560028*J)%360;
  const C=1.9148*Math.sin(M*rad)+0.02*Math.sin(2*M*rad)+0.0003*Math.sin(3*M*rad);
  const L=(M+C+180+102.9372)%360;
  const Jt=2451545+J+0.0053*Math.sin(M*rad)-0.0069*Math.sin(2*L*rad);
  const dec=Math.asin(Math.sin(L*rad)*Math.sin(23.44*rad));
  const w=Math.acos((Math.sin(-0.833*rad)-Math.sin(LAT*rad)*Math.sin(dec))/(Math.cos(LAT*rad)*Math.cos(dec)))/rad;
  const toDate=j=>new Date((j-2440587.5)*86400e3);
  return {rise:toDate(Jt-w/360), set:toDate(Jt+w/360)};
}
const dayKey=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function bsearch(arr,t){let lo=0,hi=arr.length-1,r=-1;while(lo<=hi){const m=(lo+hi)>>1;if(+arr[m].t<=t){r=m;lo=m+1}else hi=m-1}return r}
function valAt(arr,t,maxAge=2*H){const i=bsearch(arr,t);if(i<0) return null;return t-arr[i].t<=maxAge?arr[i].v:null}
const fmtDur=h=>{const m=Math.round(h*60), hh=Math.floor(m/60), mm=m%60; return hh&&mm?`${hh} h ${mm} min`:hh?`${hh} h`:`${mm} min`;};
const fmtH=t=>new Date(t).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}).replace(':00','').replace(' ','').toLowerCase();
const pad2=n=>String(n).padStart(2,'0');
const toLocalInput=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const dayStart=t=>{const d=new Date(t); return new Date(d.getFullYear(),d.getMonth(),d.getDate())};

// ---- Saved copies (worker/): gauge readings and forecast collected every 10 min for all visitors ----
// If a copy is missing or old the page asks USGS and the Weather Service itself.
const FEED_BASE=window.FEED_BASE??'https://hoochwatch-data.hoochwatch-data.workers.dev/v1/';
async function feedGet(name,maxAgeMin){
  if(!FEED_BASE) throw new Error('no saved copies');
  const ctl=new AbortController(), tm=setTimeout(()=>ctl.abort(),4000);
  try{ const r=await fetch(FEED_BASE+name,{signal:ctl.signal}); if(!r.ok) throw new Error('HTTP '+r.status);
    if(!(Date.now()-r.headers.get('X-Fetched-At')<maxAgeMin*60e3)) throw new Error('saved copy is old');
    return await r.text(); }finally{ clearTimeout(tm); }
}
const wantOf=groups=>new Set(groups.flatMap(([ss,ps])=>ss.flatMap(s=>ps.split(',').map(p=>s+':'+p))));

// ---- USGS readings ----
// groups: [[sites...], 'param,param'] pairs. Returns {"site:param":[{t:Date,v}]} for readings since `since` (ms).
// USGS's newer service answers one combined request in about a second; the older one takes 4-40 s, so it is only the backup.
async function usgsPull(groups,since){
  const want=wantOf(groups);
  const iso=new Date(since).toISOString().replace(/\.\d+Z$/,'Z');
  try{ return await usgsNew(want,iso); }catch(e){ return usgsOld(groups,iso); }
}
async function usgsNew(want,iso){
  const uniq=i=>[...new Set([...want].map(k=>k.split(':')[i]))], LIM=50000;
  const url='https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items?f=csv&skipGeometry=true&properties=monitoring_location_id,parameter_code,time,value'+
    `&limit=${LIM}&monitoring_location_id=${uniq(0).map(s=>'USGS-'+s).join(',')}&parameter_code=${uniq(1).join(',')}&time=${iso}/..`;
  const ctl=new AbortController(), tm=setTimeout(()=>ctl.abort(),8000); let txt;
  try{ const r=await fetch(url,{cache:'no-store',signal:ctl.signal}); if(!r.ok) throw new Error('HTTP '+r.status); txt=await r.text(); }finally{ clearTimeout(tm); }
  return usgsCsv(txt,want,LIM);
}
// The newer service's CSV -> {"site:param":[{t,v}]}
function usgsCsv(txt,want,LIM=50000){
  const rows=txt.trim().split(/\r?\n/).map(l=>l.split(',')), h=rows.shift();
  const [cs,cp,ct,cv]=['monitoring_location_id','parameter_code','time','value'].map(n=>h.indexOf(n));
  if(Math.min(cs,cp,ct,cv)<0||!rows.length||rows.length>=LIM) throw new Error('unexpected USGS answer');
  const by={};
  for(const r of rows){ const k=r[cs].replace('USGS-','')+':'+r[cp]; if(!want.has(k)||!r[cv]||!isFinite(r[cv])||+r[cv]===-999999) continue;
    const t=Date.parse(r[ct].replace(' ','T')), m=by[k]||(by[k]=new Map()); m.has(t)?m.get(t).push(+r[cv]):m.set(t,[+r[cv]]); }
  // E. coli comes as the estimate plus two pairs of lower/upper bounds; the middle value is the estimate.
  // An even count means a bound is missing, so skip that time.
  const S={};
  for(const [k,m] of Object.entries(by)) S[k]=[...m].filter(([,v])=>v.length%2).sort((a,b)=>a[0]-b[0]).map(([t,v])=>({t:new Date(t),v:v.sort((a,b)=>a-b)[v.length>>1]}));
  return S;
}
async function usgsOld(groups,iso){
  const js=await Promise.all(groups.map(async([ss,ps])=>{
    const r=await fetch(`https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all&startDT=${iso}&sites=${ss.join(',')}&parameterCd=${ps}`,{cache:'no-store'});
    if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); }));
  const S={};
  for(const ts of js.flatMap(j=>j.value.timeSeries)){
    const blk=ts.values.find(b=>b.value.length); if(!blk) continue;
    S[ts.sourceInfo.siteCode[0].value+':'+ts.variable.variableCode[0].value]=blk.value.filter(v=>v.value!=='-999999').map(v=>({t:new Date(v.dateTime),v:+v.value}));
  }
  return S;
}

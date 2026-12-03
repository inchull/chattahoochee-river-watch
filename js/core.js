// Hooch Watch shared helpers: formatting, sun times, lookups. Used by every river page.
const $=id=>document.getElementById(id);
const fmtT=d=>d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
// "Last checked 12:31 PM" (weekday added when the last check wasn't today)
const lastChecked=()=>{if(!SCHED||!SCHED.updated) return 'Last checked: never'; const u=new Date(SCHED.updated); return 'Last checked '+(dayKey(u)===dayKey(new Date())?'':u.toLocaleDateString([], {weekday:'short'})+' ')+fmtT(u);};
const fmtDT=d=>{const today=new Date();const tom=new Date(Date.now()+86400e3);
  const day=d.toDateString()===today.toDateString()?'':d.toDateString()===tom.toDateString()?'Tmrw ':d.toLocaleDateString([], {weekday:'short'})+' ';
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

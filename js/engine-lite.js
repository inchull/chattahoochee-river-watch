// Hooch Watch 'lite' model, for rivers without the Chattahoochee's gauge chain: water state at each access point
// from the dam schedule plus per-access arrival ("arrive") and recession ("recede") offsets in hours.
// Times are UTC ms; days and clock times are the river's own zone (RIVER.tz), whatever zone the viewer is in.
const LAT=RIVER.center.lat, LON=RIVER.center.lon, TZ=RIVER.tz;

// ---- Time in the river's zone ----
const _fmt={};
const tzf=(o)=>{const k=JSON.stringify(o); return _fmt[k]||(_fmt[k]=new Intl.DateTimeFormat('en-US',{timeZone:TZ,...o}));};
function tzParts(t){
  const p={}; for(const x of tzf({year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',weekday:'short'}).formatToParts(new Date(t))) p[x.type]=x.value;
  return {y:+p.year,m:+p.month,d:+p.day,h:+p.hour%24,mi:+p.minute,wd:p.weekday};
}
const rDayKey=t=>{const p=tzParts(t); return `${p.y}-${String(p.m).padStart(2,'0')}-${String(p.d).padStart(2,'0')}`;};
// UTC ms of local midnight (or hh:mm) on a river-zone day "YYYY-MM-DD"
function rTime(key,mins=0){
  const [y,m,d]=key.split('-').map(Number); let g=Date.UTC(y,m-1,d)+mins*60e3;
  for(let i=0;i<2;i++){ const p=tzParts(g), off=Date.UTC(p.y,p.m-1,p.d,p.h,p.mi)-g; g=Date.UTC(y,m-1,d)+mins*60e3-off; }
  return g;
}
const addDays=(key,n)=>{const [y,m,d]=key.split('-').map(Number); const u=new Date(Date.UTC(y,m-1,d+n)); return u.toISOString().slice(0,10);};
const rT=t=>tzf({hour:'numeric',minute:'2-digit'}).format(new Date(t));
const rH=t=>rT(t).replace(':00','').replace(' ','').toLowerCase();
const rWd=t=>tzf({weekday:'short'}).format(new Date(t));
const rDate=t=>tzf({weekday:'short',month:'short',day:'numeric'}).format(new Date(t));
// "3:00 PM", "Tmrw 3:00 PM", "Sat 3:00 PM" relative to now in the river's zone
function rDT(t,now=Date.now()){ const k=rDayKey(t), n=rDayKey(now); return (k===n?'':k===addDays(n,1)?'Tmrw ':rWd(t)+' ')+rT(t); }
// Sunrise/sunset for a river-zone day (core.js sun() reads the calendar day from a local Date, so build one)
function sunOn(key){ const [y,m,d]=key.split('-').map(Number); return sun(new Date(y,m-1,d)); }

// ---- Arrival and recession at an access point ----
const forkVal=(x,fork)=>x==null?null:typeof x==='number'?x:(x[fork]??x.main??x.both??null);
function offsets(a,fork){
  const arr=forkVal(a.arrive,fork), rec=forkVal(a.recede,fork)??arr;
  const tr=RIVER.travel||{};
  return {arr,rec,caution:Math.max(0.25,arr*(tr.cautionFrac??0.15)),fall:tr.fallH??1.5};
}
// The windows a release creates at access point a: rising (caution), high, falling
function relWindows(a,e){
  const o=offsets(a,e.fork), dam=(RIVER.dams.find(d=>d.id===e.dam)||{});
  const arrive=e.on+o.arr*HR, down=e.off+o.rec*HR;
  return {e,riseFrom:arrive-o.caution*HR,arrive,down,settled:down+o.fall*HR,raisedOnly:e.fork!=='both'&&!!dam.raisedOnly};
}
// Latest arrival offset over the river's forks: how far past the dam's horizon an access point is still known
function maxArr(a){ const v=a.arrive; return typeof v==='number'?v:Math.max(...Object.values(v)); }
function minArr(a){ const v=a.arrive; return typeof v==='number'?v:Math.min(...Object.values(v)); }
function accessKnown(ctx,a){ if(!ctx.known) return null; return {start:ctx.known.start+maxArr(a)*HR,end:ctx.known.end+minArr(a)*HR}; }

const RANK={low:0,falling:1,raised:2,rising:3,high:4};
// Water at access a at time t: 'low' | 'falling' | 'raised' (one fork, wadeable with care) | 'rising' | 'high' | 'unknown'
function waterAt(ctx,a,t){
  const k=accessKnown(ctx,a); if(!k||t<k.start||t>=k.end) return {water:'unknown'};
  let best={water:'low'};
  for(const e of ctx.events){ const w=relWindows(a,e); let s=null;
    if(t>=w.arrive&&t<w.down) s=w.raisedOnly?'raised':'high';
    else if(t>=w.riseFrom&&t<w.arrive) s='rising';
    else if(t>=w.down&&t<w.settled) s='falling';
    if(s&&RANK[s]>RANK[best.water]) best={water:s,w}; }
  return best;
}

// ---- Sensors: the latest reading of a parameter at the gauge nearest the access point ----
function sensor(ctx,a,p){
  const G=(RIVER.gauges||[]).filter(g=>g.params.includes(p)&&ctx.gauges[g.site+':'+p]&&ctx.gauges[g.site+':'+p].length);
  if(!G.length) return null;
  const g=G.reduce((x,y)=>Math.abs(y.mile-a.mile)<Math.abs(x.mile-a.mile)?y:x), arr=ctx.gauges[g.site+':'+p], l=arr[arr.length-1];
  if(ctx.now-l.t>6*HR) return null;
  return {g,v:l.v,t:l.t};
}
const TB=(RIVER.turbBands&&RIVER.turbBands.bands||[]).map(b=>({...b,max:b.max==null?Infinity:b.max}));
const turbBandL=v=>TB.find(b=>v<b.max);

// ---- Score: 0-100 for fishing at access a at time t, wading or from a boat ----
const QBASE={wade:{low:100,falling:55,raised:50,rising:10,high:0},boat:{low:85,falling:90,raised:90,rising:70,high:80}};
function pointScore(ctx,a,t,mode){
  const w=waterAt(ctx,a,t); if(w.water==='unknown') return {q:null,w};
  const key=rDayKey(t), s=sunOn(key);
  if(t<+s.rise-30*60e3||t>+s.set+30*60e3) return {q:null,dark:true,w};
  let q=QBASE[mode][w.water];
  const tf=sensor(ctx,a,'00010'), tu=sensor(ctx,a,'63680');
  if(tf){ const f=tf.v*9/5+32; q+= f>68?-40: f>65?-10: f<45?-8:0; }
  if(tu){ q+= tu.v<=3?0: tu.v>=10?-45: -45*(tu.v-3)/7; }
  // Low light fishes best: up to -10 around midday
  const noon=(+s.rise+ +s.set)/2, half=(+s.set-+s.rise)/2, x=Math.abs(t-noon)/half;
  if(x<0.75) q-=10*Math.pow(Math.cos(Math.PI/2*x/0.75),2);
  return {q:Math.round(Math.max(0,Math.min(100,q))),w};
}
// A session starting at T: the average over SESSION_H, so water that rises partway through counts against it
const SESSION_H=2;
function sessionScore(ctx,a,T,mode){
  let sum=0,n=0,first=null,unknown=false,dark=false,rise=null;
  for(let t=T;t<T+SESSION_H*HR;t+=STEP15){ const r=pointScore(ctx,a,t,mode); if(!first) first=r;
    if(r.w.water==='unknown'){ unknown=true; continue; } if(r.dark){ dark=true; continue; }
    if(mode==='wade'&&!rise&&(r.w.water==='rising'||r.w.water==='high')&&t>T) rise=t;
    sum+=r.q; n++; }
  if(first&&first.dark) return {score:null,dark:true};
  if(first&&first.w.water==='unknown') return {score:null,unknown:true};
  return {score:n?Math.round(sum/n):null,first,rise,partial:unknown||dark};
}
// Half-hour slots for a river-zone day, plus windows of good (80+) and prime (90+) starts
function dayWindowsL(ctx,a,key,mode){
  const d0=rTime(key), d1=rTime(addDays(key,1)), slots=[];
  for(let t=d0;t<d1;t+=30*60e3){ const r=sessionScore(ctx,a,t,mode), w=waterAt(ctx,a,t+15*60e3);
    slots.push({t,score:r.score,dark:!!r.dark,unknown:!!r.unknown,release:w.water==='high'||w.water==='rising'||w.water==='raised'}); }
  const wins=[]; let cur=null;
  for(const s of slots){ const cls=s.score==null?null:s.score>=90?'prime':s.score>=80?'good':null;
    if(cls){ if(cur&&cur.cls===cls&&cur.end===s.t){cur.end=s.t+30*60e3;cur.best=Math.max(cur.best,s.score)} else {cur={cls,start:s.t,end:s.t+30*60e3,best:s.score};wins.push(cur)} }
    else cur=null; }
  return {slots,wins};
}
// Zones (closures, special regulations) that cover access a on day key
function zonesAt(a,key){
  const md=key.slice(5);
  const inSeason=z=>!z.from||(z.from<=z.to?(md>=z.from&&md<=z.to):(md>=z.from||md<=z.to));
  return (RIVER.zones||[]).filter(z=>a.mile>=z.fromMile-0.05&&a.mile<=z.toMile+0.05).map(z=>({...z,active:inSeason(z)}));
}

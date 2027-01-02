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
// "3:00 PM" today, else "Sat 3:00 PM". No "tomorrow": it misreads next to a trip planned for another day
function rDT(t,now=Date.now()){ const k=rDayKey(t), n=rDayKey(now); return (k===n?'':rWd(t)+' ')+rT(t); }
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

// ---- Sensors: a parameter's reading at the gauge nearest the access point. For now and future times that is the
// latest reading; for a past time t it is the reading taken then (within 2 h), or nothing when the page holds no
// reading that old (it loads the last 2 days) ----
function sensor(ctx,a,p,t){
  const G=(RIVER.gauges||[]).filter(g=>g.params.includes(p)&&ctx.gauges[g.site+':'+p]&&ctx.gauges[g.site+':'+p].length);
  if(!G.length) return null;
  const g=G.reduce((x,y)=>Math.abs(y.mile-a.mile)<Math.abs(x.mile-a.mile)?y:x), arr=ctx.gauges[g.site+':'+p], l=arr[arr.length-1];
  if(t!=null&&t<l.t){
    let i=arr.length-1; while(i>=0&&arr[i].t>t) i--;
    return i>=0&&t-arr[i].t<=2*HR?{g,v:arr[i].v,t:arr[i].t,past:true}:null;
  }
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
  const tf=sensor(ctx,a,'00010',t), tu=sensor(ctx,a,'63680',t);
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

// ---- River map: water state at any mile, not only at the access points ----
// Offsets are interpolated linearly by mile between anchors: the dam (mile 0, offset 0, unless RIVER.map gives a
// mile-0 anchor, e.g. the Tuckasegee's fork confluence), any extra RIVER.map.anchors, and the access points.
// Fields: arrive, recede, and where sources disagree arriveLate (latest published arrival) and recedeEarly
// (earliest published recession), which bound an "uncertain" band.
const OFFK=['arrive','recede','arriveLate','recedeEarly'];
const FORKK=(()=>{ const o=RIVER.access.map(a=>a.arrive).find(v=>v&&typeof v==='object'); return o?Object.keys(o):null; })();
const hasLate=RIVER.access.some(a=>a.arriveLate!=null);
// One offset field as {fork: hours} (or a plain number on single-dam rivers)
const OFF_FALLBACK={arrive:a=>a.arrive,recede:a=>a.recede??a.arrive,arriveLate:a=>a.arriveLate??a.arrive,recedeEarly:a=>a.recedeEarly??a.recede??a.arrive};
function offField(a,k){
  const v=OFF_FALLBACK[k](a); if(v==null) return null;
  if(!FORKK) return typeof v==='number'?v:forkVal(v,'main');
  const o={}; for(const f of FORKK) o[f]=typeof v==='number'?v:forkVal(v,f); return o;
}
const MAP_ANCH=(()=>{
  const extra=((RIVER.map||{}).anchors||[]), pts=[...extra,...RIVER.access].map(a=>{ const p={mile:a.mile}; for(const k of OFFK) p[k]=offField(a,k); return p; });
  if(!extra.some(a=>a.mile===0)){ const z=FORKK?Object.fromEntries(FORKK.map(f=>[f,0])):0; pts.push({mile:0,arrive:z,recede:z,arriveLate:z,recedeEarly:z}); }
  return pts.sort((p,q)=>p.mile-q.mile);
})();
const lerpV=(p,q,f)=>typeof p==='number'?p+(q-p)*f:Object.fromEntries(Object.keys(p).map(k=>[k,p[k]+(q[k]-p[k])*f]));
// A pseudo access point at river mile m (clamped to the mapped range)
function pointAtMile(m){
  const A=MAP_ANCH; let i=0; while(i<A.length-2&&A[i+1].mile<m) i++;
  const p=A[i], q=A[Math.min(i+1,A.length-1)], f=q.mile>p.mile?Math.max(0,Math.min(1,(m-p.mile)/(q.mile-p.mile))):0, o={mile:m};
  for(const k of OFFK) o[k]=lerpV(p[k],q[k],f);
  if(!hasLate){ delete o.arriveLate; delete o.recedeEarly; }
  return o;
}
// A point on one fork above the confluence: frac 0 = the powerhouse, 1 = the confluence; that fork's releases only
function forkPoint(fork,frac){ const c=pointAtMile(0), v=x=>({[fork]:forkVal(x,fork)*frac}); return {mile:0,fork,arrive:v(c.arrive),recede:v(c.recede)}; }
function forkCtx(ctx,fork){ return {...ctx,events:ctx.events.flatMap(e=>e.fork===fork?[e]:e.fork==='both'?(e.parts||[]).filter(p=>p.fork===fork):[])}; }
// Water at a map point: as waterAt, plus 'uncertain' where release water may or may not be there yet (or still),
// i.e. between the earliest and the latest published arrival, and between the earliest and latest recession
const MRANK={...RANK,uncertain:3.5};
function mapWater(ctx,pt,t){
  const k=accessKnown(ctx,pt); if(!k||t<k.start||t>=k.end) return 'unknown';
  let best='low';
  for(const e of ctx.events){ const w=relWindows(pt,e); let s=null;
    if(t>=w.arrive&&t<w.down){ s=w.raisedOnly?'raised':'high';
      if(pt.arriveLate!=null){ const a1=e.on+forkVal(pt.arriveLate,e.fork)*HR, d0=e.off+forkVal(pt.recedeEarly,e.fork)*HR; if(t<a1||t>=d0) s='uncertain'; } }
    else if(t>=w.riseFrom&&t<w.arrive) s='rising';
    else if(t>=w.down&&t<w.settled) s='falling';
    if(s&&MRANK[s]>MRANK[best]) best=s; }
  return best;
}

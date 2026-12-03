// Hooch Watch lite pages: load normalised dam schedules (data/dams/<id>.json) and USGS gauges, and turn them into
// release events. All instants are UTC milliseconds; nothing here depends on the viewer's time zone.
const HR=3600e3, STEP15=15*60e3;
const isoMs=s=>Date.parse(s);  // "2026-12-03T17:00Z"
const STALE_H=3;               // a schedule file older than this gets a warning banner

// {dam, data, error}: never throws; a missing or broken file comes back as {error}
async function loadDam(dam,base){
  try{
    const r=await fetch(base+'data/dams/'+dam.id+'.json',{cache:'no-store'});
    if(!r.ok) return {dam,error:'HTTP '+r.status};
    const data=await r.json();
    if(!data||!Array.isArray(data.blocks)) return {dam,error:'unreadable file'};
    return {dam,data};
  }catch(e){ return {dam,error:e.message||String(e)}; }
}

// Release events for one dam. The past uses the dam's observed discharge where the scraper captured it (it catches
// unscheduled pulses); everything else uses the published schedule. A gap in both means "unknown" and ends an event.
function damEvents(dam,data){
  const out={events:[],start:null,horizon:null,observed:[]};
  if(!data||!data.blocks||!data.blocks.length) return out;
  const thr=dam.releaseThreshold??1, qthr=dam.observedReleaseCfs;
  const blocks=data.blocks.map(b=>({s:isoMs(b.start),e:isoMs(b.end),v:b.value,raw:b.raw}));
  const obs=(data.observed||[]).filter(o=>o.cfs!=null).map(o=>({e:isoMs(o.t),s:isoMs(o.t)-HR,cfs:o.cfs}));
  out.observed=obs;
  const t0=Math.min(...blocks.map(b=>b.s),...(obs.length?obs.map(o=>o.s):[Infinity]));
  const t1=Math.max(...blocks.map(b=>b.e));
  out.start=t0; out.horizon=t1;
  let cur=null;
  for(let t=t0;t<t1;t+=STEP15){
    const mid=t+STEP15/2; let on=null, src=null, val=null;
    if(qthr){ const o=obs.find(o=>mid>=o.s&&mid<o.e); if(o){ on=o.cfs>=qthr; src='observed'; val=o.cfs; } }
    if(on===null){ const b=blocks.find(b=>mid>=b.s&&mid<b.e); if(b){ on=b.v>=thr; src='schedule'; val=b.v; } }
    if(on){
      if(cur&&cur.off===t){ cur.off=t+STEP15; cur.srcs.add(src); if(src==='schedule') cur.value=Math.max(cur.value||0,val); else cur.peakCfs=Math.max(cur.peakCfs||0,val); }
      else { cur={on:t,off:t+STEP15,srcs:new Set([src]),value:src==='schedule'?val:null,peakCfs:src==='observed'?val:null,dam:dam.id,fork:dam.fork||'main'}; out.events.push(cur); }
    } else cur=null;
  }
  for(const e of out.events){ e.src=e.srcs.has('schedule')?(e.srcs.has('observed')?'mixed':'schedule'):'observed'; e.openEnd=e.off>=t1; delete e.srcs; }
  return out;
}

// Two forks releasing together (starting within 30 min of each other) reach the river as one combined pulse;
// otherwise each fork's release travels on its own.
function combineForks(events){
  const ev=[...events].sort((a,b)=>a.on-b.on), used=new Set(), out=[];
  for(const a of ev){ if(used.has(a)) continue;
    const b=ev.find(x=>x!==a&&!used.has(x)&&x.fork!==a.fork&&x.fork!=='main'&&a.fork!=='main'&&Math.abs(x.on-a.on)<=30*60e3);
    if(b){ used.add(a); used.add(b); out.push({...a,on:Math.min(a.on,b.on),off:Math.max(a.off,b.off),fork:'both',parts:[a,b],openEnd:a.openEnd||b.openEnd}); }
    else { used.add(a); out.push(a); } }
  return out.sort((a,b)=>a.on-b.on);
}

// Everything the page knows about the river's water, from all its dams
function buildRiverCtx(river,loaded,gauges,now){
  const per=loaded.map(x=>({...x,...damEvents(x.dam,x.data)}));
  const ok=per.filter(x=>x.horizon!=null);
  const events=combineForks(per.flatMap(x=>x.events));
  // Known span: from the latest start to the earliest horizon across dams (every dam must be known)
  const known=ok.length===per.length&&ok.length?{start:Math.max(...ok.map(x=>x.start)),end:Math.min(...ok.map(x=>x.horizon))}:null;
  return {river,per,events,known,gauges:gauges||{},now};
}

// ---- USGS gauges (browser-direct, CORS allowed): last 2 days of every configured parameter ----
async function loadGauges(river){
  const G=river.gauges||[]; if(!G.length) return {};
  const params=[...new Set(G.flatMap(g=>g.params))].join(','), sites=G.map(g=>g.site).join(',');
  try{
    const r=await fetch(`https://waterservices.usgs.gov/nwis/iv/?format=json&siteStatus=all&period=P2D&sites=${sites}&parameterCd=${params}`,{cache:'no-store'});
    if(!r.ok) throw new Error('HTTP '+r.status);
    const j=await r.json(), S={};
    for(const ts of j.value.timeSeries){
      const site=ts.sourceInfo.siteCode[0].value, p=ts.variable.variableCode[0].value;
      const blk=ts.values.find(b=>b.value.length); if(!blk) continue;
      S[site+':'+p]=blk.value.filter(v=>v.value!=='-999999').map(v=>({t:Date.parse(v.dateTime),v:+v.value}));
    }
    return S;
  }catch(e){ return {error:e.message||String(e)}; }
}

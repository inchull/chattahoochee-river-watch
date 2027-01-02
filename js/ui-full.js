// Hooch Watch 'full' page: data loading, rendering and controls for index.html.
const CHARTS={}, CHART_READ={chart:'readout',zchart:'zReadout'};


// ---- Gauge data: cached, incremental, throttled ----
// The page keeps the last 5 full days plus today. USGS posts new readings every 15 min; a refresh asks only for
// readings newer than what this browser already has (a few KB), and never more often than once every 2 minutes.
const CACHE_KEY='usgsCacheV4', MIN_GAP=2*60e3, FULL_DAYS=5;
const histStart=()=>{const d=new Date(); return +new Date(d.getFullYear(),d.getMonth(),d.getDate()-FULL_DAYS);};
let DATA=null, lastFetch=0, inflight=null;
function cacheLoad(){
  try{const c=JSON.parse(localStorage.getItem(CACHE_KEY)||'null'); if(!c) return null;
    const cut=histStart(), S={}; for(const [k,arr] of Object.entries(c.S)) S[k]=arr.filter(p=>p[0]>=cut).map(([t,v])=>({t:new Date(t),v}));
    return {S,fetchedAt:c.fetchedAt};}catch(e){return null}
}
function cacheSave(S,fetchedAt){
  try{const o={}; for(const [k,arr] of Object.entries(S)) o[k]=arr.map(p=>[+p.t,p.v]);
    localStorage.setItem(CACHE_KEY,JSON.stringify({S:o,fetchedAt}));}catch(e){}
}
const USGS_GROUPS=[[[SITES.dam],'00060'],[[SITES.med],'00060,00065,63680,99407,00010,00045'],[[SITES.atl],'00060,00065,63680,99407,00010'],
  [[SITES.buf,SITES.pow],'63680'],[[SITES.settles,SITES.ros,SITES.mfd],'00060'],[RAIN_SITES.filter(x=>x!==SITES.med),'00045']];
// Our saved copy first (the last 12 h, plus 6 days when this phone has less than that); USGS itself only if it's missing or old
async function fetchUSGS(since){
  try{
    const want=wantOf(USGS_GROUPS), recent=feedGet('chatt-recent',45), hist=since>Date.now()-11*H?null:feedGet('chatt-history',180);
    const [r,h]=await Promise.all([recent,hist]), R=usgsCsv(r,want); return h?mergeSeries(usgsCsv(h,want),R):R;
  }catch(e){ return usgsPull(USGS_GROUPS,since||histStart()); }
}
function mergeSeries(old,add){
  const cut=histStart(), out={};
  for(const k of new Set([...Object.keys(old),...Object.keys(add)])){
    const m=new Map(); for(const p of (old[k]||[])) m.set(+p.t,p); for(const p of (add[k]||[])) m.set(+p.t,p);
    out[k]=[...m.values()].filter(p=>+p.t>=cut).sort((a,b)=>a.t-b.t);
  }
  return out;
}
// Gauge history saved on this site once a day by scripts/snapshot_usgs.py: a first visit starts from this file
// and asks USGS only for what's newer.
async function snapLoad(){
  try{const r=await fetch('data/usgs.json'); if(!r.ok) return null; const j=await r.json();
    if(!(j.at<=Date.now())||j.at<Date.now()-3*86400e3) return null;
    const S={}; for(const [k,[t0,dt,v]] of Object.entries(j.S)){ let t=t0; S[k]=v.map((x,i)=>({t:new Date((t+=dt[i])*60e3),v:x})); }
    return {S,fetchedAt:j.at};}catch(e){return null}
}
const newestT=S=>Math.max(0,...Object.values(S).map(a=>a.length?+a[a.length-1].t:0));
// HOLD: the readings on hand are over 90 min old and newer ones are on the way, so don't show a "now" score from them.
let HOLD=false, starting=false;
async function load(force){
  if(inflight||starting) return inflight;
  if(!DATA){
    let c=cacheLoad();
    if(!c||newestT(c.S)<Date.now()-3*86400e3){ starting=true; c=await snapLoad()||c; starting=false; }
    if(c){ DATA=c; lastFetch=c.fetchedAt; HOLD=newestT(c.S)<Date.now()-90*60e3; render(DATA.S); }
  }
  const age=Date.now()-lastFetch;
  if(DATA && age<MIN_GAP){ if(force) $('updated').textContent=`Up to date. Checked USGS ${Math.max(1,Math.round(age/1000))} s ago; new readings arrive every 15 min.`; return; }
  if(!DATA) $('verdict').textContent='Loading gauges…';
  inflight=(async()=>{
    try{
      // Incremental only if the cache covers the window; overlap 3 h so late-posted readings are picked up
      const newest=DATA?newestT(DATA.S):0;
      const fresh=DATA&&newest>Date.now()-3*86400e3 ? await fetchUSGS(newest-3*H) : await fetchUSGS(null);
      const S=DATA&&newest>Date.now()-3*86400e3 ? mergeSeries(DATA.S,fresh) : mergeSeries({},fresh);
      lastFetch=Date.now(); DATA={S,fetchedAt:lastFetch}; HOLD=false; cacheSave(S,lastFetch); render(S);
    }catch(e){
      if(DATA){ if(HOLD){ HOLD=false; render(DATA.S); } $('updated').textContent=`Couldn’t reach USGS (${e.message}). Showing readings from ${fmtDT(new Date(lastFetch))}.`; }
      else { $('verdict').innerHTML='<span class="err">Can’t reach USGS</span>'; $('verdictSub').textContent='USGS did not answer ('+e.message+'). Check your connection and tap Refresh.'; }
    }finally{ inflight=null }
  })();
  return inflight;
}




let TILE_NOW=false, NOW_EST=false;
// Condition tiles for the selected ramp at time T (null = now). Stage is only measured at Medlock, so other ramps
// show the water level in words; their numbers are estimated from the gauges on either side.
function tilesHTML(ctx,T,tag){
  const L=launch(), nm=SHORT[L.id]||L.name, live=T==null, t=live?+ctx.now:T, S=ctx.S, med=live&&L.id==='medlock';
  const tile=(k,v,u,cls,x)=>`<div class="tile${tag==='Estimated'?' fc':''}"><div class="k">${k}</div><div class="v">${v}<small> ${u}</small></div><div class="s"><i class="dot ${cls}"></i>${x}</div>${tag?`<span class="fcTag">${tag}</span>`:''}</div>`;
  const st=stateAt(L.km,t,ctx)||{}, w=st.water, wc=w==='low'?'g':w==='falling'||w==='caution'?'w':'b';
  const lm=med?last(S[SITES.med+':00065']):null, lq=med?last(S[SITES.med+':00060']):null;
  const q=lq?{v:lq.v,est:false}:flowAt(L.km,t,ctx), ld=live?last(S[SITES.dam+':00060']):null, dq=ld?ld.v:damQ(t,ctx);
  const tu=st.turb!=null?Math.round(st.turb*10)/10:null, ec=st.ec!=null?Math.round(st.ec):null, tf=st.tf;
  const long=w?{low:'Normal low water',falling:'Settling after a release',caution:'Release arriving',high:'Release water'}[w]:'';
  return [
    lm?tile(nm+' stage',lm.v.toFixed(2),'ft',wc,long):tile(nm+' water',w?{low:'Low',falling:'Dropping',caution:'Rising',high:'High'}[w]:'–','',wc,long),
    tile(nm+' flow',q?fmtQ(q.v,q.est):'–','cfs',wc,dq?'Dam '+(ld?Math.round(dq):Math.round(dq/10)*10).toLocaleString()+' cfs':''),
    tile('Turbidity',tu??'–','FNU',tu==null?'':turbBand(tu).c,tu==null?'':turbBand(tu).name),
    tile('E. coli est.',ec??'–','/100mL',ec==null?'':ec<235?'g':ec<1000?'w':'b',ec==null?'':ec<235?'Under 235':'Over 235'),
    tile('Water temp',tf!=null?tf.toFixed(0):'–','°F',tf==null?'':tf<=65&&tf>=45?'g':tf>68?'b':'w',tf==null?'':tf<45?'Cold for trout':tf<=65?'Trout range':tf<=68?'Getting warm':'Too warm')
  ].join('');
}
// "Now" tiles. Away from Medlock, say the numbers are estimates.
const estNote=L=>L.id==='medlock'?'':` Estimated for ${L.name} from the nearest USGS gauges.`;
// USGS posts readings late, often by an hour or more, so "now" tiles are really the newest reading. Say when that
// was. Once it is over 30 minutes old, offer an estimate for this minute: the same model the Fish-at times use,
// run forward from the newest reading.
const STALE=30*60e3;
const readAt=(ctx,L)=>{const r=last(ctx.S[(L.pool==='lower'?SITES.atl:SITES.med)+':00065']); return r?+r.t:null};
const readTxt=(ctx,rt)=>`${fmtT(new Date(rt))}, ${fmtDur(Math.max(0,+ctx.now-rt)/H)} ago`;
function nowTiles(ctx){
  const L=launch(), med=L.id==='medlock', rt=readAt(ctx,L), old=rt!=null&&+ctx.now-rt>STALE;
  $('tilesBar').hidden=rt==null&&med; $('tilesTabs').hidden=!old;
  if(old){
    $('tilesNow').textContent=`${med?'Measured':'Readings'} ${fmtT(new Date(rt))}`; $('tilesFc').textContent='Estimated now';
    $('tilesNow').setAttribute('aria-pressed',String(!NOW_EST)); $('tilesFc').setAttribute('aria-pressed',String(NOW_EST));
  }
  if(old&&NOW_EST){
    $('tilesNote').textContent=`Estimated ${L.name} conditions right now, worked out from the dam releases and the ${fmtT(new Date(rt))} gauge readings. Not a live reading.`;
    $('tiles').innerHTML=tilesHTML({...ctx,now:new Date(rt)},+ctx.now,'Estimated'); return;
  }
  $('tilesNote').textContent=rt==null?estNote(L).trim():med?`Measured at ${readTxt(ctx,rt)}.`:`Estimated for ${L.name} from the USGS gauge readings at ${readTxt(ctx,rt)}.`;
  $('tiles').innerHTML=tilesHTML(ctx,null,med?'':'Estimated');
}
// Tiles for a picked Fish-at time. Only a past time at Medlock is an actual gauge reading; all else is estimated.
function projTiles(ctx,T,pj){
  const L=launch(), word=pj==='measured'?'Measured':'Estimated';
  const whenTxt=`${new Date(T).toLocaleDateString([], {weekday:'short'})} ${fmtT(new Date(T))}`;
  const rt=readAt(ctx,L);
  $('tilesBar').hidden=false; $('tilesTabs').hidden=false; $('tilesNow').textContent='Now'; $('tilesFc').textContent=`${word} ${whenTxt}`;
  $('tilesNow').setAttribute('aria-pressed',String(TILE_NOW)); $('tilesFc').setAttribute('aria-pressed',String(!TILE_NOW));
  if(TILE_NOW){ $('tilesNote').textContent=`${L.name} ${rt==null?'right now':`at the newest gauge reading (${readTxt(ctx,rt)})`}, not for the time you picked.${estNote(L)}`; $('tiles').innerHTML=tilesHTML(ctx,null,launch().id==='medlock'?'':'Estimated'); return; }
  $('tilesNote').textContent=`${word} ${L.name} conditions for ${whenTxt}, not live readings.`;
  $('tiles').innerHTML=tilesHTML(ctx,T,word);
}
function render(S){
  const dam=S[SITES.dam+':00060']||[], medStage=S[SITES.med+':00065']||[];
  const turb=S[SITES.med+':63680']||[], ecoli=S[SITES.med+':99407']||[];
  const now=new Date();
  const st=last(medStage), dq=last(dam);
  const base=lowOf('stage',SITES.med)??(medStage.length?pct(medStage.map(x=>x.v),0.1):null);

  // Release phase prediction
  const ev=analyzeRelease(dam); const e=last(ev);
  let phase='low', lines=[], status='';
  const LP=launch(), p=prof(LP.km), atMed=LP.id==='medlock', where=atMed?'Medlock':LP.name;
  if(e){
    const on=e.on, off=e.off, p=relProf(LP.km,e);
    const rise=new Date(+on+p.rise*H), peak=new Date(+on+p.peak*H);
    if(!off){
      phase = now<rise?'incoming':'rising';
      status=`Dam is generating now (${Math.round(dq.v).toLocaleString()} cfs since ${fmtT(on)}).`;
      const po=projOff(on);
      if(po){ const pw=new Date(+po+p.wade*H), pn=new Date(+po+p.settle*H);
        lines=[[on,'Dam opened'],[po,'Dam scheduled to shut off (Corps schedule)'],[rise,`Water starts rising at ${where}`],[peak,`${where} near peak (about +${p.ft.toFixed(1)} ft)`],[pw,'Wadeable again (projected)'],[pn,'Back to normal low water (projected)']];
      } else lines=[[on,'Dam opened'],[rise,`Water starts rising at ${where}`],[peak,`${where} near peak (about +${p.ft.toFixed(1)} ft)`],[null,`Wadeable again about ${p.wade.toFixed(1)} h after the dam shuts off`]];
    } else {
      const wade=new Date(+off+p.wade*H), normal=new Date(+off+p.settle*H);
      if(now<rise) phase='incoming'; else if(now<wade) phase='high'; else if(now<normal) phase='falling'; else phase='low';
      status = phase==='low' ? `Last release ended ${fmtDT(off)}. ${where} is back to low water.` : `Release ran ${fmtT(on)} to ${fmtT(off)} (${((off-on)/H).toFixed(1)} h).`;
      lines=[[on,'Dam opened'],[off,'Dam shut off'],[rise,`Water starts rising at ${where}`],[peak,`${where} peak, about +${p.ft.toFixed(1)} ft`],[wade,'Wadeable again'],[normal,'Back to normal low water']];
    }
  } else status='No release in the last 48 hours. River at base flow.';
  $('sub').textContent=`Launching from ${LP.name} · ${(LP.km/1.609).toFixed(1)} river miles below ${RIVER.damName}`;
  $('playTitle').textContent=`How a release plays out at ${where}`;
  const row=(w,t)=>w===''?`<tr><td colspan="2" class="foot">${t}</td></tr>`:`<tr><td class="mono when">${w}</td><td>${t}</td></tr>`, hh=x=>x<0.1?'right away':'+'+x.toFixed(1)+' h';
  $('playBody').innerHTML=[
    row(hh(p.rise),'Water starts rising. Get out of the river if you’re wading.'),
    row('+'+p.peak.toFixed(1)+' h',`Peak, about ${p.ft.toFixed(1)} ft above low water`),
    row(p.wade<0.1?'at shut-off':'off +'+p.wade.toFixed(1)+' h','Wadeable again'),
    row('off +'+p.settle.toFixed(1)+' h','Back to normal low water'),
    row('',`Times are after the dam opens, or after it shuts off (“off”). The water you motor into upstream rises sooner than this.`)].join('');
  // Cross-check with actual stage (only measured at Medlock)
  if(atMed && st && base!=null && phase==='low' && st.v>base+0.8) phase='high';
  $('releaseStatus').textContent=status;
  $('timeline').innerHTML=lines.map(([t,txt])=>{
    if(!t) return `<li><time>–</time><span>${txt}</span></li>`;
    const cls=t<now?'past':(Math.abs(t-now)<1.5*H?'now':'');
    return `<li class="${cls}"><time>${fmtT(t)}</time><span>${txt} <span class="foot">${t.toDateString()!==now.toDateString()?t.toLocaleDateString([], {weekday:'short'})+' · ':''}${relH(t)}</span></span></li>`}).join('');
  LIVE_TL={status,html:$('timeline').innerHTML};

  const atlSt=S[SITES.atl+':00065']||[], baseAtl=lowOf('stage',SITES.atl)??(atlSt.length?pct(atlSt.map(x=>x.v),0.1):null);
  LAST={S,ev,base,baseAtl,now,condScore:0,R:[],phaseTxt:''};

  // Score, from conditions at the selected ramp
  const here=stateAt(LP.km,+now,buildCtx())||{}, tu=here.turb!=null?{v:Math.round(here.turb*10)/10}:null, ec=here.ec!=null?{v:Math.round(here.ec)}:null, tempF=here.tf;
  // Below Morgan Falls the Atlanta gauge says what the water is doing; the Buford timing model doesn't apply there
  if(LP.km>=59&&here.water&&!(here.water==='low'&&phase==='incoming')) phase={low:'low',falling:'falling',caution:'rising',high:'high'}[here.water];
  let score=100, R=[];
  const add=(cls,txt,pen)=>{R.push([cls,txt]);score-=pen};
  ({low:()=>add('g','Low, stable water. Best wading and drifting conditions.',0),
    incoming:()=>{const r=new Date(+e.on+p.rise*H);add('w',`Release on the way. Rise reaches ${where} about ${fmtT(r)}. Fish the hour before it, then get out.`,10)},
    rising:()=>add('b','Water is rising now. Not safe for wading.',45),
    high:()=>add('b','High release water. Boat or bank only. Fish slow edges and eddies.',35),
    falling:()=>add('w','Water still dropping after a release. Fishing improves as it settles and clears.',12)})[phase]();
  if(tu){ if(tu.v<=3) add('g',`Clear water (${tu.v} FNU): good fishing. Go light and natural.`,0);
    else if(tu.v<10) add('w',`${turbBand(tu.v).name} (${tu.v} FNU): ${turbBand(tu.v).fish}. Use bigger, brighter patterns.`,Math.round(50*(tu.v-3)/7));
    else add('b',`${turbBand(tu.v).name} (${tu.v} FNU): not worth going.`,50); }
  if(ec){ if(ec.v<235) add('g',`E. coli estimate ${ec.v}/100 mL, under the 235 swimming limit.`,0);
    else if(ec.v<1000) add('w',`E. coli estimate ${ec.v}/100 mL, over 235. Limit skin contact, wash hands.`,10);
    else add('b',`E. coli estimate ${ec.v}/100 mL. Avoid contact with the water.`,25); }
  if(tempF!=null){ if(tempF<45) add('w',`Cold water (${tempF.toFixed(0)}°F). Trout are sluggish; fish slow and deep.`,8);
    else if(tempF<=65) add('g',`Water ${tempF.toFixed(0)}°F, in the trout comfort range.`,0);
    else if(tempF<=68) add('w',`Water ${tempF.toFixed(0)}°F, getting warm for trout.`,10);
    else add('b',`Water ${tempF.toFixed(0)}°F. Too warm for trout; skip catch-and-release.`,30); }
  const s=sun(now), dawn=Math.abs(now-s.rise)<1.5*H, dusk=Math.abs(now-s.set)<1.5*H;
  if(dawn||dusk) add('g',`Low light (sunrise ${fmtT(s.rise)}, sunset ${fmtT(s.set)}). Prime feeding time.`,0);
  else if(now<s.rise-1.5*H||now>s.set+H) add('w',`Dark (sunrise ${fmtT(s.rise)}). Legal fishing hours apply.`,20);
  else add('w',`Midday. Sunrise ${fmtT(s.rise)}, sunset ${fmtT(s.set)}. Shade and riffles fish best.`,5);
  score=Math.max(0,Math.min(100,score));
  const phaseTxt={low:`Low water at ${where}.`,incoming:'Release heading downstream.',rising:'Release arriving.',high:'Release water at the ramp.',falling:'Release water dropping out.'}[phase];

  drawChart(medStage,dam,turb,ecoli,now);
  setTimeout(()=>drawRampChart('chart'),0);
  Object.assign(LAST,{condScore:score,R,phaseTxt});
  renderWindows();
  renderSeason(now);
  $('updated').textContent='Updated '+fmtDT(now)+(st?' · latest Medlock reading '+fmtT(st.t):'');
}

const G48={};
async function gaugeStage(site){
  const S=LAST&&LAST.S, have=S&&S[site+':00065'];
  if(have&&have.length) return have;
  const c=G48[site]; if(c&&Date.now()-c.at<10*60e3) return c.data;
  try{
    const data=(await usgsPull([[[site],'00065']],Date.now()-48*H))[site+':00065']||[];
    G48[site]={at:Date.now(),data}; return data;
  }catch(e){ return null; }
}
// Draw the 48-hour chart for the selected ramp: nearest gauge's water level, dam outflow,
// and clarity/E. coli from Medlock (upper river) or Atlanta (below Morgan Falls)
async function drawRampChart(id){
  if(!LAST) return;
  const L=launch(), g=nearestGauge(L), S=LAST.S, q=L.pool==='lower'?SITES.atl:SITES.med;
  let stage=await gaugeStage(g.site); const ok=!!(stage&&stage.length);
  if(!ok) stage=S[SITES.med+':00065']||[];
  drawChart(stage,S[SITES.dam+':00060']||[],S[q+':63680']||[],S[q+':99407']||[],LAST.now,id);
  const lbl=`Stage at ${ok?g.name:'Medlock Bridge'} gauge (ft)`;
  document.querySelectorAll('.stageLbl').forEach(e=>e.textContent=lbl);
  const src=`${L.name}: water level from the USGS gauge ${ok?g.name:'at Medlock Bridge'}${ok&&Math.abs(g.km-L.km)>1.5?` (${(Math.abs(g.km-L.km)/1.609).toFixed(1)} mi ${g.km>L.km?'downstream':'upstream'})`:''}${ok?'':' (that gauge didn’t answer)'}; turbidity and E. coli from ${q===SITES.atl?'the Atlanta gauge':'the Medlock gauge'}.`;
  $('chartSrc').textContent=src; if($('zChartSrc')) $('zChartSrc').textContent=src;
}
function chartHover(ev){
  const svg=ev.currentTarget, CHART=CHARTS[svg.id]; if(!CHART) return;
  const box=svg.getBoundingClientRect(), {t0,t1,L,w,W,ys}=CHART;
  const vx=(ev.clientX-box.left)/box.width*W;
  if(vx<L||vx>L+w){chartLeave(ev);return}
  const t=t0+(vx-L)/w*(t1-t0);
  if(t>+CHART.now){chartLeave(ev);return}
  const near=a=>{const i=bsearch(a,t);if(i<0) return null;const j=Math.min(i+1,a.length-1);return Math.abs(a[j].t-t)<Math.abs(a[i].t-t)?a[j]:a[i]};
  const st=near(CHART.stage), dq=near(CHART.dam), tu=near(CHART.turb), ec=near(CHART.ecoli);
  const hv=svg.querySelector('.hover'), hl=svg.querySelector('.hLine'), hd=svg.querySelector('.hDot');
  hv.style.display=''; hl.setAttribute('x1',vx); hl.setAttribute('x2',vx);
  if(st){hd.setAttribute('cx',vx);hd.setAttribute('cy',ys(st.v))}
  const d=new Date(t);
  const rows=[
    ['--river','Stage',st?st.v.toFixed(2)+' ft':'–'],
    ['--dam','Dam',dq?Math.round(dq.v).toLocaleString()+' cfs':'–'],
    ['--turb','Turbidity',tu?tu.v+' FNU':'–'],
    ['--ecoli','E. coli',ec?ec.v+(ec.v>=235?' ⚠':'')+' /100 mL':'–']];
  const r=$(CHART_READ[svg.id]);
  r.innerHTML=`<div class="t">${d.toLocaleDateString([], {weekday:'short'})} ${d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</div>`+rows.map(([c,k,v])=>`<div><i style="background:var(${c})"></i>${k} <b>${v}</b></div>`).join('');
  r.hidden=false;
  const px=(vx/W)*box.width, rw=r.offsetWidth, wrapW=svg.parentElement.clientWidth;
  if(getComputedStyle(r).position==='absolute') r.style.left=Math.max(4,Math.min(px>wrapW/2?px-rw-12:px+12, wrapW-rw-4))+'px'; else r.style.left='';
}
// ---- River-by-hour map: fishing quality at every spot and time ----
const MAPS={};
function mapDay(now){ let day=new Date(now.getFullYear(),now.getMonth(),now.getDate()); if(+now>+sun(day).set+30*60e3) day=new Date(day.getFullYear(),day.getMonth(),day.getDate()+1); return day; }
// Good-water map follows the Fish at pick: that day, with the planned trip drawn on it
function mapPick(){
  if(!FISH_AT) return {};
  const P=tripPath(FISH_AT), path=[]; const L=launch();
  if(TRIP.boat==='wade') return {day:mapDay(new Date(FISH_AT))};
  for(let t=P.mStart;t<=P.end;t+=5*60e3){ const inF=t>=P.fStart&&t<=P.fEnd;
    const km=P.floatFirst?(t<=P.fEnd?P.floatKm((t-P.fStart)/(P.fEnd-P.fStart)):P.motorKm((t-P.mStart)/(P.end-P.mStart))):(inF?P.floatKm((t-P.fStart)/(P.fEnd-P.fStart)):P.motorKm((t-P.mStart)/(P.fStart-P.mStart)));
    path.push({t,km}); }
  return {day:mapDay(new Date(FISH_AT)),path,ramps:[L.id]};
}
function renderMap(ctx,o={}){
  const id=o.svg||'rmap', now=ctx.now, day=o.day||mapDay(now), sunT=sun(day);
  const isToday=dayKey(day)===dayKey(now);
  if(!o.svg) $('mapTitle').textContent=`Where the good water is ${isToday?'today':day.toLocaleDateString([], {weekday:'long'})}`;
  const W=640,Hh=o.tall?1800:440,L=o.tall?124:104,R=8,T=o.tall?24:8,B=22, w=W-L-R, h=Hh-T-B;
  const t0=+sunT.rise-30*60e3, t1=+sunT.set+30*60e3, step=15*60e3, cols=Math.ceil((t1-t0)/step);
  // Two bands: the upper river (dam to Overlook Park) and, below Morgan Falls Dam, the lower river.
  // The lower band gets more height per mile so its closely spaced ramps stay readable.
  const k0=LAUNCHES[0].km, kU=RIVER.map.upperEndKm, kL=RIVER.map.lowerStartKm, k1=END_KM, gap=18, hU=Math.round((h-gap)*0.64), hL=h-gap-hU;
  const Y=km=>km<=kU+0.3 ? T+(Math.min(km,kU)-k0)/(kU-k0)*hU : T+hU+gap+(Math.max(km,kL)-kL)/(k1-kL)*hL;
  const rowsU=o.tall?112:56, rowsL=o.tall?56:28, rows=rowsU+rowsL, rhU=hU/rowsU, rhL=hL/rowsL;
  const rowY=r=>r<rowsU?T+r*rhU:T+hU+gap+(r-rowsU)*rhL, rowH=r=>r<rowsU?rhU:rhL;
  const rowKm=r=>r<rowsU?k0+(r+0.5)*(kU-k0)/rowsU:kL+(r-rowsU+0.5)*(k1-kL)/rowsL;
  const cw=w/cols, rh=rhU, cells=[], X=t=>L+(t-t0)/(t1-t0)*w;
  let g=`<defs><pattern id="hStain" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.6" height="6" fill="#7a4a1c" opacity=".55"/></pattern><pattern id="hMud" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="4" fill="#5a3410" opacity=".75"/></pattern></defs>`;
  for(let r=0;r<rows;r++){
    const km=rowKm(r);
    for(let c=0;c<cols;c++){
      const t=t0+(c+0.5)*step, f=fishQ(t,km,ctx,sunT);
      let fill='var(--line)', st=null, q=null;
      if(f&&f.s){ st=f.s.water; q=f.q;
        fill= st==='high'?'var(--river)': (st==='caution'||st==='falling')?'color-mix(in srgb,var(--river) 45%,var(--panel))': heat(q); }
      cells.push({r,c,km,t,st,q,s:f&&f.s});
      g+=`<rect x="${(L+c*cw).toFixed(1)}" y="${rowY(r).toFixed(1)}" width="${(cw+0.4).toFixed(1)}" height="${(rowH(r)+0.4).toFixed(1)}" fill="${fill}"/>`;
      if(f&&f.s&&f.s.turb!=null&&f.s.turb>=10) g+=`<rect x="${(L+c*cw).toFixed(1)}" y="${rowY(r).toFixed(1)}" width="${(cw+0.4).toFixed(1)}" height="${(rowH(r)+0.4).toFixed(1)}" fill="url(#${f.s.turb>=20?'hMud':'hStain'})"/>`;
    }
  }
  const marked=o.ramps||[TRIP.launch];
  for(const lp of LAUNCHES){
    const y=Y(lp.km), on=marked.includes(lp.id);
    g+=`<line x1="${L-4}" x2="${L+w}" y1="${y}" y2="${y}" stroke="var(--ink)" stroke-width="${on?1.6:0.6}" opacity="${on?0.9:0.3}"/>`;
    const ly=lp.id==='overlook'?y-2:lp.id==='mfpark'?y+9:Math.min(Math.max(y+3.5,T+9),T+h);
    g+=`<text x="${L-7}" y="${ly}" text-anchor="end" class="${on?'ramp':''}">${SHORT[lp.id]||lp.name}</text>`;
  }
  // Morgan Falls Dam and the delayed-harvest section
  { const yd=T+hU+gap/2; g+=`<rect x="${L-4}" y="${yd-3}" width="${w+4}" height="6" fill="var(--ink)"/><text x="${L+w-4}" y="${yd+3.5}" text-anchor="end" style="fill:var(--panel);font-weight:600;font-size:9px">MORGAN FALLS DAM</text>`;
    const y1=Y(DH.from), y2=Y(DH.to); g+=`<rect x="${L+w-5}" y="${y1}" width="5" height="${y2-y1}" fill="#f2c14e"/><text x="${L+w-9}" y="${y1+11}" text-anchor="end" style="fill:var(--ink);font-weight:600">Delayed harvest</text>`; }
  for(let hr=new Date(t0).getHours()+1; ; hr++){
    const t=+day+hr*H; if(t>t1) break; const x=X(t);
    if(hr%2===0){ g+=`<text x="${x}" y="${Hh-6}" text-anchor="middle">${fmtH(t)}</text>`; if(o.tall) g+=`<text x="${x}" y="${T-8}" text-anchor="middle">${fmtH(t)}</text>`; }
    g+=`<line x1="${x}" x2="${x}" y1="${T+h}" y2="${T+h+4}" stroke="var(--muted)"/>`;
  }
  if(isToday && +now>t0 && +now<t1){ const x=X(+now);
    g+=`<line x1="${x}" x2="${x}" y1="${T}" y2="${T+h}" stroke="var(--ink)" stroke-width="1.5"/><text x="${x+3}" y="${T+h-4}" style="fill:var(--ink);font-weight:600;paint-order:stroke;stroke:var(--panel);stroke-width:3px">now</text>`; }
  if(o.path&&o.path.length){
    const pts=o.path.filter(p=>p.t>=t0&&p.t<=t1).map(p=>`${X(p.t).toFixed(1)},${Y(p.km).toFixed(1)}`).join(' ');
    const a=o.path[0], z=o.path[o.path.length-1];
    g+=`<polyline points="${pts}" fill="none" stroke="var(--panel)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`;
    g+=`<polyline points="${pts}" fill="none" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    for(const [p,lab] of [[a,'Put in'],[z,'Take out']]) if(p.t>=t0&&p.t<=t1){
      const cx=X(p.t), cy=Y(p.km), right=cx>L+w-90;
      // keep labels inside the plot: below the dot near the top edge, above it near the bottom
      let ly=lab==='Put in'?cy-8:cy+15; if(ly<T+12) ly=cy+15; if(ly>T+h-4) ly=cy-8;
      g+=`<circle cx="${cx}" cy="${cy}" r="5" fill="var(--ink)" stroke="var(--panel)" stroke-width="2"/>`;
      g+=`<text x="${cx+(right?-9:9)}" y="${ly}" text-anchor="${right?'end':'start'}" style="fill:var(--ink);font-weight:600;paint-order:stroke;stroke:var(--panel);stroke-width:3px">${lab} ${fmtH(p.t)}</text>`;
    } else if(p===z && z.t>t1){
      g+=`<text x="${L+w-6}" y="${Math.min(Math.max(Y(z.km)-6,T+12),T+h-4)}" text-anchor="end" style="fill:var(--ink);font-weight:600;paint-order:stroke;stroke:var(--panel);stroke-width:3px">Take out ${fmtH(z.t)} (after dark) →</text>`;
    }
  }
  g+=`<rect class="mapSel" width="${cw}" height="${rh}" fill="none" stroke="var(--ink)" stroke-width="1.5" style="display:none"/>`;
  const svg=$(id); svg.setAttribute('viewBox',`0 0 ${W} ${Hh}`); svg.innerHTML=g; svg.classList.toggle('tall',!!o.tall);
  MAPS[id]={cells,cols,rows,L,T,w,h,W,Hh,cw,rowY,rowH,read:o.read||'mapRead'};
}
function mapHover(ev){
  const id=ev.currentTarget.id, M=MAPS[id]; if(!M) return;
  const box=ev.currentTarget.getBoundingClientRect(), {L,T,w,h,W,Hh,cols,rows,cw,rowY,rowH}=M;
  const vx=(ev.clientX-box.left)/box.width*W, vy=(ev.clientY-box.top)/box.height*Hh;
  if(vx<L||vx>L+w||vy<T||vy>T+h) return;
  let r=0; for(let i=0;i<rows;i++) if(vy>=rowY(i)) r=i;
  if(vy>rowY(r)+rowH(r)) return; // in the dam gap
  const c=Math.min(cols-1,Math.floor((vx-L)/cw)), cell=M.cells[r*cols+c];
  const sel=ev.currentTarget.querySelector('.mapSel'); sel.setAttribute('x',L+c*cw); sel.setAttribute('y',rowY(r)); sel.setAttribute('height',rowH(r)); sel.style.display='';
  const near=LAUNCHES.reduce((a,b)=>Math.abs(b.km-cell.km)<Math.abs(a.km-cell.km)?b:a);
  const mi=Math.abs(near.km-cell.km)/1.609, where=mi<0.4?`at ${near.name}`:`${mi.toFixed(1)} mi ${cell.km>near.km?'below':'above'} ${near.name}`;
  const label={high:'Release water: high and fast',caution:'Water rising',falling:'Falling back after a release',low:'Low, normal water'}[cell.st]||'No data';
  const s=cell.s||{}, fq=CUR_CTX?flowAt(cell.km,cell.t,CUR_CTX):null;
  $(M.read).innerHTML=`<div class="t">${fmtT(new Date(cell.t))}, ${where}</div><div>${label}${fq?` · <b>${fmtQ(fq.v,fq.est)} cfs</b>`:''}${cell.q!=null?` · score <b>${cell.q}</b>`:''}</div>`+
    (s.turb!=null?`<div>Turbidity <b>${s.turb} FNU</b> (${turbBand(s.turb).name.toLowerCase()}) · E. coli <b>${s.ec??'–'}</b>${s.tf!=null?` · <b>${s.tf.toFixed(0)}°F</b>`:''}</div>`:'');
  $(M.read).hidden=false;
}
for(const id of ['rmap','dmap']){ $(id).addEventListener('pointermove',mapHover); $(id).addEventListener('pointerdown',mapHover); }
// ---- Drift calculator page ----
function driftPage(){
  if(!LAST) return;
  const ctx=buildCtx(), from=LAUNCHES.find(x=>x.id===$('dFrom').value)||LAUNCHES[0];
  const downs=LAUNCHES.filter(x=>x.km>from.km&&x.pool===from.pool);
  if(!downs.length){ $('dSum').innerHTML=''; $('dNotes').innerHTML='<li><i class="dot w"></i><span>No ramp below this one in the same stretch. Morgan Falls Dam blocks drifts between the upper and lower river.</span></li>'; return; }
  const keep=$('dTo').value; $('dTo').innerHTML=rampOptions(downs); $('dTo').value=downs.some(x=>x.id===keep)?keep:downs[0].id;
  const to=LAUNCHES.find(x=>x.id===$('dTo').value);
  $('dRampInfo').innerHTML=rampInfoHTML([from,to],'kayak',new Date(+new Date($('dDay').value+'T12:00')));
  { const h=horizon(from); $('dDay').max=dayKey(h);
    if($('dDay').value>dayKey(h)){ $('dDay').value=dayKey(h); } }
  const [y,m,d]=$('dDay').value.split('-').map(Number), [hh,mm]=($('dTime').value||'07:00').split(':').map(Number);
  let T=+new Date(y,m-1,d,hh,mm); const day=new Date(y,m-1,d);
  { const h=+horizon(from); if(T>h){ T=h; } }
  const r=simulateDrift(from,to,T,ctx), mi=(to.km-from.km)/1.609;
  const tile=(k,v,sub)=>`<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub||''}</div></div>`;
  const sc=r.score;
  $('dSum').innerHTML=[
    tile('Drift time',r.hours>=24?`${Math.floor(r.hours/24)}d ${Math.round(r.hours%24)}h`:`${Math.floor(r.hours)}h ${String(Math.round((r.hours%1)*60)).padStart(2,'0')}m`,`${mi.toFixed(1)} river miles`),
    tile('Take out',(dayKey(new Date(r.end))!==dayKey(new Date(T))?new Date(r.end).toLocaleDateString([], {weekday:'short'})+' ':'')+fmtT(new Date(r.end)),to.name),
    tile('Release water',`${Math.round(r.hiShare*100)}%`,'of the drift'),
    tile('Drift score',sc??'–',`<i class="dot ${sc>=80?'g':sc>=60?'w':'b'}"></i>${sc>=90?'Prime':sc>=80?'Good':sc>=60?'So-so':'Poor'}`)].join('');
  const N=[];
  const light=(+sun(new Date(T)).set+30*60e3-T)/H;
  if(r.hours>light) N.push(['b',`About ${Math.round(r.hours)} h of drifting, more than the ${Math.max(0,light).toFixed(1)} h of legal fishing light left. Pick a closer take-out or start earlier.`]);
  if(r.hit) N.push(['w',`Release water catches you about ${fmtT(new Date(r.hit.t))}, ${(r.hit.km/1.609).toFixed(1)} mi below the dam. Your drift speeds up and the water stains.`]);
  if(!r.hit&&r.hiShare>=0.25) N.push(['b',`You’d be on release water for ${Math.round(r.hiShare*100)}% of the drift.`]);
  if(r.dark&&r.hours<=light) N.push(['w','The drift runs outside legal fishing hours (30 min before sunrise to 30 min after sunset).']);
  if(r.muddy) N.push(['w','Stained water (10+ FNU, not worth fishing) for part of the drift.']);
  if(r.ecHi) N.push(['w','E. coli estimate over 235 for part of the drift. Limit skin contact.']);
  if(to.id==='overlook') N.push(['w','The last stretch into Morgan Falls is slow reservoir water, so expect a longer drift than shown.']);
  if(!N.length) N.push(['g','Clean drift: no release water, clear water, inside legal hours.']);
  { const a=flowAt(from.km,T,ctx), b=flowAt(to.km,r.end,ctx);
    if(a&&b) N.push([r.hiShare>=0.25?'b':r.hit?'w':'g',`Flow about ${fmtQ(a.v,a.est)} cfs at ${from.name} when you put in, about ${fmtQ(b.v,b.est)} cfs at ${to.name} when you take out (${a.est||b.est?'projected':'measured'}).`]); }
  $('dNotes').innerHTML=N.map(([c,t])=>`<li><i class="dot ${c}"></i><span>${t}</span></li>`).join('');
  DRIFT_LAST={day,path:r.pts,ramps:[from.id,to.id]};
  renderMap(ctx,{svg:'dmap',read:'dRead',...DRIFT_LAST});
  const posted=SCHED&&SCHED.days[dayKey(day)];
  $('dFoot').textContent=`${dayKey(day)<dayKey(ctx.now)?'Past day: uses the actual dam releases.':posted?'Uses the Corps schedule posted for this day.':'The Corps hasn’t posted this day’s schedule, so this assumes no new release. '+recentStarts()} Clarity, E. coli and temperature come from the Medlock gauge.`;
}
function driftControls(){
  $('dFrom').innerHTML=rampOptions(LAUNCHES.filter(x=>nextRamp(x)));
  $('dFrom').value=nextRamp(launch())?launch().id:'medlock';
  const now=new Date(), t=new Date(Math.ceil(+now/(15*60e3))*15*60e3);
  $('dDay').value=dayKey(now); $('dDay').min=dayKey(new Date(histStart())); $('dDay').max=dayKey(horizon(launch()));
  $('dTime').value=String(t.getHours()).padStart(2,'0')+':'+String(t.getMinutes()).padStart(2,'0');
  for(const id of ['dFrom','dTo','dDay','dTime']) $(id).addEventListener('change',driftPage);
}
function route(){
  const drift=location.hash==='#drift';
  for(const el of document.querySelectorAll('main > section')) el.hidden = el.id==='driftPage' ? !drift : drift;
  $('tabPlan').setAttribute('aria-current',drift?'false':'page'); $('tabDrift').setAttribute('aria-current',drift?'page':'false');
  if(drift) driftPage();
}
// ---- Enlarged chart viewer ----
let ZOOM=null;
function openZoom(kind,rot){
  ZOOM={kind,rot:!!rot};
  const z=$('zoom'), body=$('zoomBody');
  z.classList.toggle('rot',ZOOM.rot); $('zoomRotate').textContent=ZOOM.rot?'⟳ Portrait':'⟳ Landscape';
  if(kind==='chart'){
    $('zoomTitle').textContent='Last 48 hours';
    body.innerHTML=`<div class="tripctl"><label>Boat ramp<select id="zRamp">${rampOptions(LAUNCHES)}</select></label></div><p class="foot" id="zChartSrc"></p><svg id="zchart" viewBox="0 0 640 230" width="100%" role="img" aria-label="Enlarged 48-hour chart" style="touch-action:pan-y;cursor:crosshair"></svg><div class="readout" id="zReadout" hidden></div>`+document.querySelector('#chart').closest('section').querySelector('.legend').outerHTML;
    $('zRamp').value=TRIP.launch;
    $('zRamp').addEventListener('change',()=>{ const t=$('tLaunch'); t.value=$('zRamp').value; t.dispatchEvent(new Event('change')); drawRampChart('zchart'); });
    drawChart(...CHARTS.chart.args,'zchart'); drawRampChart('zchart');
    for(const ev of ['pointermove','pointerdown']) $('zchart').addEventListener(ev,chartHover);
    $('zchart').addEventListener('pointerleave',chartLeave);
  } else {
    const drift=kind==='dmap';
    $('zoomTitle').textContent=drift?'Your drift':$('mapTitle').textContent;
    body.innerHTML=`${document.querySelector('#'+kind).closest('section').querySelector('.legend2').outerHTML}<svg id="zmap" class="rmap" width="100%" role="img" aria-label="Enlarged good-water map"></svg><div class="readout mapRead" id="zRead" hidden></div>`;
    const ctx=buildCtx(), o={svg:'zmap',read:'zRead',tall:!ZOOM.rot,...(kind==='rmap'?mapPick():{})};
    if(drift&&DRIFT_LAST) Object.assign(o,DRIFT_LAST);
    renderMap(ctx,o);
    $('zmap').addEventListener('pointermove',mapHover); $('zmap').addEventListener('pointerdown',mapHover);
  }
  z.hidden=false; document.body.classList.add('zoomed'); body.scrollTop=0; body.scrollLeft=0;
}
function closeZoom(){ $('zoom').hidden=true; $('zoom').classList.remove('rot'); document.body.classList.remove('zoomed'); ZOOM=null; }
document.addEventListener('click',e=>{const b=e.target.closest('[data-zoom]'); if(b) openZoom(b.dataset.zoom,false)});
$('zoomClose').addEventListener('click',closeZoom);
$('zoomRotate').addEventListener('click',()=>openZoom(ZOOM.kind,!ZOOM.rot));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&ZOOM) closeZoom()});
// If the phone itself is turned sideways, the viewer doesn't need to rotate too
try{matchMedia('(orientation: landscape)').addEventListener('change',e=>{ if(ZOOM&&ZOOM.rot&&e.matches) openZoom(ZOOM.kind,false); else if(ZOOM&&ZOOM.kind!=='chart') openZoom(ZOOM.kind,ZOOM.rot); })}catch(e){}
function chartLeave(ev){ const svg=ev&&ev.currentTarget&&ev.currentTarget.id?ev.currentTarget:$('chart'); const hv=svg.querySelector('.hover'); if(hv) hv.style.display='none'; const r=$(CHART_READ[svg.id]); if(r) r.hidden=true; }
$('chart').addEventListener('pointermove',chartHover);
$('chart').addEventListener('pointerdown',chartHover);
$('chart').addEventListener('pointerleave',chartLeave);
function drawChart(stage,dam,turb,ecoli,now,id='chart'){
  const W=640,Hh=230,L=36,Rr=46,Tp=12,B=26, w=W-L-Rr, h=Hh-Tp-B;
  const t0=+now-48*H, t1=+now+12*H;
  const x=t=>L+(t-t0)/(t1-t0)*w;
  const sv=stage.filter(p=>+p.t>=t0).map(p=>p.v);
  let sMin=sv.length?Math.floor(Math.min(...sv)-0.5):0, sMax=sv.length?Math.ceil(Math.max(...sv)+0.5):6;
  if(sMin>=0 && sMin<2) sMin=0; if(sMax-sMin<4) sMax=sMin+4;
  const sStep=sMax-sMin>12?4:sMax-sMin>6?2:1;
  const dMax=Math.max(10000,...dam.map(p=>p.v));
  const ys=v=>Tp+h-(v-sMin)/(sMax-sMin)*h, yd=v=>Tp+h-v/dMax*h;
  const path=(arr,y)=>arr.filter(p=>+p.t>=t0).map((p,i)=>(i?'L':'M')+x(+p.t).toFixed(1)+' '+y(p.v).toFixed(1)).join('');
  let g='';
  for(let v=Math.ceil(sMin/sStep)*sStep;v<=sMax;v+=sStep){g+=`<line x1="${L}" x2="${L+w}" y1="${ys(v)}" y2="${ys(v)}" stroke="var(--line)"/><text x="${L-6}" y="${ys(v)+4}" text-anchor="end">${v}</text>`}
  for(let v=0;v<=dMax;v+=5000){g+=`<text x="${L+w+6}" y="${yd(v)+4}">${v/1000}k</text>`}
  // day ticks
  const d=new Date(t0);d.setHours(0,0,0,0);
  for(let t=+d+86400e3;t<t1;t+=86400e3){g+=`<line x1="${x(t)}" x2="${x(t)}" y1="${Tp}" y2="${Tp+h}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${x(t)+3}" y="${Hh-8}">${new Date(t).toLocaleDateString([], {weekday:'short'})}</text>`}
  g+=`<line x1="${x(+now)}" x2="${x(+now)}" y1="${Tp}" y2="${Tp+h}" stroke="var(--river)" stroke-width="1.5"/><text x="${x(+now)-4}" y="${Tp+10}" text-anchor="end" style="fill:var(--river)">now</text>`;
  const tuMax=Math.max(20,...turb.map(p=>p.v)), yt=v=>Tp+h-v/tuMax*h*0.6;
  const sp=path(stage,ys), pts=stage.filter(p=>+p.t>=t0);
  if(sp) g+=`<path d="${sp}L${x(+last(pts).t)} ${Tp+h}L${x(+pts[0].t)} ${Tp+h}Z" fill="var(--river-soft)" opacity=".7"/>`;
  g+=`<path d="${path(dam,yd)}" fill="none" stroke="var(--dam)" stroke-width="2"/>`;
  g+=`<path d="${path(turb,yt)}" fill="none" stroke="var(--turb)" stroke-width="2.2" stroke-dasharray="5 3"/>`;
  // E. coli on its own scale (no axis); thin reference line at the 235 swimming limit
  const ecIn=ecoli.filter(p=>+p.t>=t0), ecMax=Math.max(500,...ecIn.map(p=>p.v)), ye=v=>Tp+h-v/ecMax*h*0.85;
  g+=`<line x1="${L}" x2="${L+w}" y1="${ye(235)}" y2="${ye(235)}" stroke="var(--ecoli)" stroke-width="1" opacity=".55"/><text x="${L+4}" y="${ye(235)-4}" style="fill:var(--ecoli)">E. coli 235</text>`;
  g+=`<path d="${path(ecoli,ye)}" fill="none" stroke="var(--ecoli)" stroke-width="2.2" stroke-dasharray="1.5 3" stroke-linecap="round"/>`;
  if(ecIn.length){const pk=ecIn.reduce((a,b)=>b.v>a.v?b:a); if(pk.v>=235) g+=`<text x="${x(+pk.t)}" y="${ye(pk.v)-5}" text-anchor="middle" style="fill:var(--ecoli);font-weight:600">${pk.v}</text>`}
  if(sp){g+=`<path d="${sp}" fill="none" stroke="var(--river)" stroke-width="2.2"/>`;
    const lp=last(pts); g+=`<circle cx="${x(+lp.t)}" cy="${ys(lp.v)}" r="4" fill="var(--river)"/>`}
  g+=`<text x="${L}" y="${Tp-2}">ft</text><text x="${L+w+6}" y="${Tp-2}">cfs</text>`;
  g+=`<g class="hover" style="display:none"><line class="hLine" y1="${Tp}" y2="${Tp+h}" stroke="var(--ink)" stroke-width="1" stroke-dasharray="3 3" opacity=".6"/><circle class="hDot" r="4" fill="var(--river)" stroke="var(--panel)" stroke-width="1.5"/></g>`;
  $(id).innerHTML=g;
  CHARTS[id]={stage,dam,turb,ecoli,t0,t1,L,w,W,ys,now,args:[stage,dam,turb,ecoli,now]};
}

function renderSeason(now){
  const [m,habit,tactic]=MONTHS[now.getMonth()];
  $('seasonTitle').textContent='Trout in '+m;
  $('season').innerHTML=`<p><b>Behavior.</b> ${habit}</p><p><b>What works.</b> ${tactic}</p>
  <p><b>Rules at Medlock.</b> Medlock Bridge ramp is the downstream end of the artificial-lures-only stretch, which runs from GA 20 to the ramp. Below the ramp, general trout rules apply. You need a Georgia fishing license and a trout license. The river is open all year.</p>`;
}

async function loadSchedule(){
  const get=f=>fetch('data/'+f,{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  [SCHED,MF,LOWS]=await Promise.all([get('schedule.json'),get('morganfalls.json'),get('baselines.json')]);
}
function winHTML(w){return `<span class="win ${w.cls}">${w.cls==='prime'?'★ ':''}${TRIP.boat==='wade'?'Wade':'Launch'} ${fmtH(w.start)}–${fmtH(w.end)}</span>`}
function stripHTML(slots,now){
  return `<div class="strip" aria-hidden="true">${slots.map(s=>`<i style="background:${s.dark?'var(--line)':heat(s.score)}" class="${now>=s.t&&now<s.t+SLOT?'s-now':''}" title="${fmtH(s.t)} launch: ${s.score??'–'}"></i>`).join('')}</div>
  <div class="strip rel" aria-hidden="true">${slots.map(s=>`<i class="${s.release?'s-high':''}"></i>`).join('')}</div>`;
}
// Turbidity over 8 FNU at the ramp ruins the fishing whatever caused it, so it leads the reasons.
// Name the likely cause (recent rain, release water, or both) without assuming it was the release.
function turbLead(ctx,T,st,pj){
  if(!st||st.turb==null||st.turb<=8) return null;
  const L=launch(), nm=SHORT[L.id]||L.name, tb=turbBand(st.turb);
  const storm=ctx.rain&&ctx.rain.length?ctx.rain[ctx.rain.length-1]:null;
  const rain=!!(storm&&storm.inch>=0.1&&+storm.start<=T&&T-+storm.start<4*86400e3), rel=!!(st.water&&st.water!=='low');
  const cause=rain&&rel?' Rain and release water are both staining it.':rain?' Likely rain stain.':rel?' Release water is stirring it up.':'';
  return ['b',`Turbidity about ${Math.round(st.turb)} FNU at ${nm}${pj?` (${pj})`:''}: ${tb.name.toLowerCase()}, ${tb.fish}.${cause}`];
}
function tripNotes(tr){
  const f=tr.flags||{}, out=[];
  if(f.wade){
    if(f.wadeRating==='not') out.push(['w',`${launch().name} isn’t known for wading. Try a popular wading spot like ${RIVER.wadeSuggest}.`]);
    if(f.startHigh) out.push(['b','Release water at the ramp. Not safe to wade.']);
    if(f.rise) out.push(['b',`Water starts rising at the ramp about ${fmtT(new Date(f.rise.t))}, ${f.rise.into.toFixed(1)} h into your session. Be out of the river before then.`]);
    if(f.afterDark) out.push(['w',`Legal fishing hours end at ${fmtT(new Date(f.close))}, so you get about ${fmtDur(f.fishH)} of your ${fmtDur(f.planH)} session.`]);
    if(f.muddy) out.push(['w','Stained water for part of the session.']);
    return out;
  }
  const jet=TRIP.boat==='jet';
  if(f.motorHigh) out.push(jet?['w','Running up through release water. Easy in a jet boat; watch for debris.']:['b',f.upstream?'Motoring up against release flow. Slower run and more fuel.':'Motoring back up to the dam against release flow. Slower run and more fuel.']);
  else if(f.motorRising) out.push(['w','Release water is building as you motor up.']);
  if(f.releaseHit) out.push(['w',`Release water reaches you about ${fmtT(new Date(f.releaseHit.t))}, ${f.releaseHit.into.toFixed(1)} h into the ${f.drift?'drift':'float'}. Expect rising, stained water${f.drift?' and a faster drift':''}.${jet?' In a jet boat you can run back up behind it to clearing water.':''}`]);
  if(!f.releaseHit && f.hiShare>=0.25) out.push(['b',`You’d be on release water for ${Math.round(f.hiShare*100)}% of the ${f.drift?'drift':'float'}: high, fast and stained. Tough fishing.`]);
  if(f.afterDark) out.push(['w',`Legal fishing hours end at ${fmtT(new Date(f.close))}, so you get about ${fmtDur(f.fishH)} of your ${fmtDur(f.planH)} float.`]);
  if(f.muddy&&!f.releaseHit) out.push(['w','Stained water for part of the float.']);
  return out;
}

function renderClosed(T,sunT,L,projected){
  $('score').style.borderColor='var(--bad)'; $('score').innerHTML='0<span>SCORE</span>';
  $('verdict').textContent='River closed';
  const t=new Date(T), next=+t<+sunT.rise-30*60e3?sunT.rise:sun(new Date(t.getFullYear(),t.getMonth(),t.getDate()+1)).rise;
  const opens=new Date(+next-30*60e3);
  $('verdictSub').textContent=`${projected?`${+t<Date.now()?'Looking back at':'Projected for'} ${t.toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'})} ${fmtT(t)} at ${L.name}. `:''}Fishing opens ${opens.toDateString()===t.toDateString()?'':opens.toLocaleDateString([], {weekday:'short'})+' '}at ${fmtT(opens)}.`;
  $('reasons').innerHTML=[['b',`Outside legal fishing hours: 30 min before sunrise (${fmtT(sunT.rise)}) to 30 min after sunset (${fmtT(sunT.set)}).`]].map(([c,x])=>`<li><i class="dot ${c}"></i><span>${x}</span></li>`).join('');
}
// When the last 5 posted days' releases started, newest first: shown for a day the Corps hasn't posted yet
function recentStarts(){
  const today=dayKey(new Date()), days=SCHED?Object.keys(SCHED.days).filter(d=>d<=today).sort().slice(-5):[], all=schedReleases();
  // A block that carries on from the night before is not a new start
  const st=all.filter(r=>days.includes(dayKey(r.on))&&!all.some(x=>+x.off===+r.on)).sort((a,b)=>b.on-a.on);
  return st.length?`Recent releases started ${st.map(r=>`${r.on.toLocaleDateString([], {weekday:'short'})} ${fmtH(+r.on)}`).join(', ')}.`:'';
}
// Live mode: list today's releases (measured at the dam, or from the Corps schedule)
function todayReleases(ctx){
  const now=+ctx.now, k=dayKey(new Date(now));
  const list=ctx.rel.filter(r=>dayKey(new Date(r.on))===k).sort((a,b)=>a.on-b.on);
  if(!list.length) return (SCHED&&SCHED.days[k])?'No release today.':`Today’s release schedule: ${lastChecked()}.`;
  const one=r=>{const on=+r.on, off=r.off?+r.off:null;
    if(!off){ // running now per the dam gauge: take the end time from the Corps schedule
      const po=projOff(on);
      return po?`${fmtT(new Date(on))} to about ${fmtT(po)} (${+po>now?'running now':'should be shutting off; dam gauge not updated yet'})`
              :`${fmtT(new Date(on))}, running now (end time not posted)`; }
    const st=off<=now?'ran':on<=now?'running now':'scheduled';
    return `${fmtT(new Date(on))} to ${fmtT(new Date(off))} (${st})`;};
  return `Today’s release${list.length>1?'s':''}: ${list.map(one).join(', ')}.`;
}
function setProjRel(t){ const e=$('projRel'); e.textContent=t||''; e.hidden=!t; $('releaseStatus').hidden=!!t; }
function projTimeline(ctx,T){
  const L=launch(), r=releaseFor(ctx,T), when=new Date(T), day=d=>d.toDateString()!==when.toDateString()?d.toLocaleDateString([], {weekday:'short'})+' · ':'';
  const rel=t=>{const d=(t-T)/H; return Math.abs(d)<0.1?'at launch':d<0?`${(-d).toFixed(1)} h before you launch`:`${d.toFixed(1)} h after you launch`};
  if(!r){ setProjRel(`${T<Date.now()?'Looking back at':'Projected for'} ${when.toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'})} ${fmtT(when)}: no release reaches ${L.name} around your trip.`); $('timeline').innerHTML=''; return null; }
  const on=new Date(r.on), off=relOff(r), p=relProf(L.km,r), P=tripPath(T);
  const src=r.src==='sched'?'Corps schedule':'dam gauge';
  setProjRel(`Release ${day(on)}${fmtT(on)} to ${fmtT(off)} (${((off-on)/H).toFixed(1)} h, ${src}).`);
  const lines=[[on,'Dam opens'],[off,'Dam shuts off']];
  if(P.turn!=null && Math.abs(P.turn-L.km)>1){ const pt=prof(P.turn), nm=(LAUNCHES.slice().sort((a,b)=>Math.abs(a.km-P.turn)-Math.abs(b.km-P.turn))[0]); lines.push([new Date(+on+pt.rise*H),`Water starts rising at your turnaround (near ${SHORT[nm.id]||nm.name})`]); }
  lines.push([new Date(+on+p.rise*H),`Water starts rising at ${SHORT[L.id]||L.name}`],[new Date(+on+p.peak*H),`${SHORT[L.id]||L.name} peak, about +${p.ft.toFixed(1)} ft`],[new Date(+off+p.wade*H),'Wadeable again'],[new Date(+off+p.settle*H),'Back to normal low water']);
  lines.push([when,TRIP.boat==='wade'?'You start wading':'You launch']); lines.sort((a,b)=>a[0]-b[0]);
  $('timeline').innerHTML=lines.map(([t,txt])=>+t===T?`<li class="now"><time>${fmtT(t)}</time><span><b>${txt}</b> <span class="foot">${day(t)}</span></span></li>`:`<li class="${t<when?'past':''}"><time>${fmtT(t)}</time><span>${txt} <span class="foot">${day(t)}${rel(+t)}</span></span></li>`).join('');
  return {r,on,off,rise:new Date(+on+p.rise*H),wade:new Date(+off+p.wade*H)};
}
// "Flow about 1,850 cfs at Medlock when you launch (projected), about 2,300 cfs at the take-out when you finish."
function flowLine(ctx,T,tr){
  const L=launch(), q=flowAt(L.km,T,ctx); if(!q) return null;
  const st=stateAt(L.km,T,ctx), dq=gaugeQ(SITES.dam,T,ctx);
  let t=`Flow about ${fmtQ(q.v,q.est)} cfs at ${SHORT[L.id]||L.name} when you ${TRIP.boat==='wade'?'start':'launch'} (${q.est?'estimated':'measured'})`;
  const to=tr&&tr.flags&&tr.flags.drift&&tr.fEnd?LAUNCHES.find(x=>x.name===tr.flags.to):null;
  const end=tr&&tr.fEnd, qe=end?flowAt(to?to.km:L.km,end,ctx):null;
  if(qe&&Math.abs(qe.v-q.v)>=Math.max(150,0.1*q.v)) t+=`, about ${fmtQ(qe.v,qe.est)} cfs ${to?`at ${SHORT[to.id]||to.name} when you take out`:`when you’re ${TRIP.boat==='wade'?'done':'back'}`}`;
  if(dq&&L.km>1) t+=`. Dam ${fmtQ(dq.v,dq.est)} cfs`;
  return [st?(st.water==='low'?'g':st.water==='high'?'b':'w'):'g',t+'.'];
}
function renderProjected(ctx,T){
  const L=launch(), sunT=sun(new Date(T)), past=T<Date.now(), PJ=past?'Looking back at':'Projected for', pj=past&&L.id==='medlock'?'measured':'estimated';
  projTiles(ctx,T,pj);
  if(closedAt(T,sunT)){ projTimeline(ctx,T); return renderClosed(T,sunT,L,true); }
  const tr=tripScore(T,ctx,sunT), f=fishQ(T,L.km,ctx,sunT), st=stateAt(L.km,T,ctx);
  const cond=f&&!f.dark?f.q:0;
  // The trip score already samples conditions across the whole outing, so it is the score
  const score=tr.score==null?cond:tr.score;
  const col=score>=80?'var(--good)':score>=60?'var(--warn)':'var(--bad)';
  $('score').style.borderColor=col; $('score').innerHTML=score+'<span>SCORE</span>';
  const verb=TRIP.boat==='wade'?'wade':'launch', when=`${new Date(T).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'})} ${fmtT(new Date(T))}`;
  $('verdict').textContent=tr.dark||(f&&f.dark)?'Outside fishing hours':score>=80?`Good time to ${verb}`:score>=60?(TRIP.boat==='wade'?'Fishable session':'Fishable trip'):`Poor time to ${verb}`;
  const end=tr.fEnd?(tr.flags&&tr.flags.drift?` You’d reach ${tr.flags.to} about ${fmtT(new Date(tr.fEnd))}.`:` You’d be ${TRIP.boat==='wade'?'done':'back'} about ${fmtT(new Date(tr.fEnd))}.`):'';
  $('verdictSub').textContent=`${PJ} ${when} at ${L.name}.${end}`;
  const notes=tr.score==null?[]:tripNotes(tr);
  if(tr.score!=null&&!notes.length&&(!st||st.water==='low')) notes.push(['g','No release water reaches you on this trip.']);
  const water={low:'Low, normal water at the ramp when you launch.',falling:'Water still dropping from a release when you launch; it improves as it settles and clears.',caution:'Release water starting to arrive at the ramp as you launch.',high:'Release water at the ramp when you launch: high and fast.'}[st&&st.water]||'';
  const R=[], pr=projTimeline(ctx,T);
  if(pr) R.push(['w',`${pr.r.src==='sched'?'Scheduled release':'Release'} ${fmtT(pr.on)}–${fmtT(pr.off)}${pr.on.toDateString()!==new Date(T).toDateString()?' '+pr.on.toLocaleDateString([], {weekday:'short'}):''}: water rises at ${SHORT[L.id]||L.name} about ${fmtT(pr.rise)}, wadeable again about ${fmtT(pr.wade)}.`]);
  if(water) R.push([st.water==='low'?'g':st.water==='high'?'b':'w',water]);
  { const fl=flowLine(ctx,T,tr); if(fl) R.push(fl); }
  const tl=turbLead(ctx,T,st,pj);
  if(st&&st.turb!=null&&!tl) R.push([turbBand(st.turb).c,`Turbidity about ${st.turb} FNU (${pj}): ${turbBand(st.turb).name.toLowerCase()}, ${turbBand(st.turb).fish}.`]);
  if(st&&st.ec!=null) R.push([st.ec<235?'g':'b',`E. coli estimate about ${st.ec}/100 mL (${pj}).`]);
  if(st&&st.tf!=null) R.push([st.tf>=45&&st.tf<=65?'g':'w',`Water about ${st.tf.toFixed(0)}°F.`]);
  R.push(['w',`Sunrise ${fmtT(sunT.rise)}, sunset ${fmtT(sunT.set)}.`]);
  $('reasons').innerHTML=[...(tl?[tl]:[]),...notes,...rainNotes(ctx,T),...R].map(([c,t])=>`<li><i class="dot ${c}"></i><span>${t}</span></li>`).join('');
}
// ---- Fish at: project the trip to a chosen time, only as far as release schedules are posted ----
let FISH_AT=null; // null = now
// Latest time we can project to: the end of the last day with a posted schedule.
// Below Morgan Falls Dam both the Corps (Buford) and Georgia Power (Morgan Falls) schedules are needed.
function horizon(L){
  const now=new Date(), endOf=k=>{const [y,m,d]=k.split('-').map(Number); return new Date(y,m-1,d,23,59)};
  const sk=SCHED?Object.keys(SCHED.days).sort():[]; let h=sk.length?endOf(sk[sk.length-1]):now;
  if(L&&L.pool==='lower'){ const mk=MF&&MF.schedule?Object.keys(MF.schedule).sort():[]; const mh=mk.length?endOf(mk[mk.length-1]):now; if(mh<h) h=mh; }
  return h<now?now:h;
}
// Fish at uses two dropdowns (iPhone's calendar ignores min/max): days we have data for are pickable,
// days whose release schedule isn't posted yet are listed but grayed out.
function earliestData(){
  const a=LAST&&LAST.S?(LAST.S[SITES.med+':00065']||[]):[]; return a.length?+a[0].t:histStart();
}
function syncWhen(){
  const now=Date.now(), h=+horizon(launch()), e=earliestData(), sel=$('tDayW'), tsel=$('tTimeW');
  if(FISH_AT && FISH_AT>h){ FISH_AT=null; showWhenMsg(`The release schedule is only posted through ${new Date(h).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'})}, so this switched back to now.`); }
  if(FISH_AT && FISH_AT<e) FISH_AT=null;
  const cur=new Date(FISH_AT||now), today=dayKey(new Date(now));
  // Days: earliest data .. horizon, then 3 not-yet-posted days, grayed out
  const opts=[]; let d=dayStart(e); const last=dayStart(h);
  for(;d<=last;d=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1)) opts.push([dayKey(d),d,false]);
  for(let i=0;i<3;i++){ opts.push([dayKey(d),d,true]); d=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1); }
  sel.innerHTML=opts.map(([k,dt,off])=>`<option value="${k}"${off?' disabled':''}${k===dayKey(cur)?' selected':''}>${k===today?'Today':dt.toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'})}${off?' (not posted)':''}</option>`).join('');
  // Times: 15-minute steps; on the first and last day, only times we have data or a schedule for
  const k=sel.value, [y,m,dd]=k.split('-').map(Number), base=+new Date(y,m-1,dd);
  const curM=FISH_AT?cur.getHours()*60+Math.floor(cur.getMinutes()/15)*15:null;
  let html=FISH_AT?'':'<option value="now" selected>Now</option>';
  for(let mins=0;mins<1440;mins+=15){ const t=base+mins*60e3; if(t<e||t>h) continue;
    html+=`<option value="${mins}"${mins===curM?' selected':''}>${fmtT(new Date(t))}</option>`; }
  tsel.innerHTML=html;
  const lastD=new Date(h).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'});
  $('whenNote').textContent=`Pick any time back to ${new Date(e).toLocaleDateString([], {month:'short',day:'numeric'})} to see past conditions, or ahead through ${lastD}. Later days unlock once the ${launch().pool==='lower'?'Corps and Georgia Power post their schedules':'Corps posts its schedule'}.`;
  $('tNow').setAttribute('aria-pressed',FISH_AT?'false':'true');
}
function showWhenMsg(t){ const m=$('whenMsg'); m.textContent=t; m.hidden=!t; }
function applyWhen(){
  const k=$('tDayW').value, v=$('tTimeW').value; showWhenMsg('');
  const [y,m,d]=k.split('-').map(Number);
  let mins;
  if(v==='now'||v===''){ // day changed while on "Now": keep the current time of day
    const n=new Date(); mins=n.getHours()*60+Math.floor(n.getMinutes()/15)*15; }
  else mins=+v;
  let t=+new Date(y,m-1,d)+mins*60e3;
  const now=Date.now(), h=+horizon(launch()), e=earliestData();
  if(t>h) t=h-((h-+new Date(y,m-1,d))%(15*60e3));
  if(t<e) t=e;
  FISH_AT = Math.abs(t-now)<=7.5*60e3 ? null : t;
  TILE_NOW=false;
  syncWhen(); if(LAST) renderWindows();
}
function whenControls(){
  for(const [id,v] of [['tilesNow',true],['tilesFc',false]]) $(id).addEventListener('click',()=>{ if(FISH_AT) TILE_NOW=v; else NOW_EST=!v; if(LAST) renderWindows(); });
  $('tDayW').addEventListener('change',applyWhen);
  $('tTimeW').addEventListener('change',applyWhen);
  $('tNow').addEventListener('click',()=>{ FISH_AT=null; showWhenMsg(''); syncWhen(); if(LAST) renderWindows(); });
}
function renderVerdict(ctx){
  if(FISH_AT) return renderProjected(ctx,FISH_AT);
  if(HOLD){
    const l=last(LAST.S[SITES.med+':00065']);
    $('score').style.borderColor=''; $('score').innerHTML='--<span>SCORE</span>';
    $('verdict').textContent='Getting the latest readings…'; $('verdictSub').textContent=l?`Newest so far: ${fmtDT(l.t)}.`:'';
    setProjRel(todayReleases(ctx)); $('releaseStatus').textContent='Checking the dam gauge…'; $('timeline').innerHTML='';
    $('reasons').innerHTML=''; $('tiles').innerHTML=''; $('tilesBar').hidden=true; return;
  }
  nowTiles(ctx);
  setProjRel(todayReleases(ctx));
  if(LIVE_TL){ $('releaseStatus').textContent=LIVE_TL.status; $('timeline').innerHTML=LIVE_TL.html; }
  const {now,condScore,R,phaseTxt}=LAST; const sunT=sun(now);
  if(closedAt(+now,sunT)) return renderClosed(+now,sunT,launch(),false);
  const tr=tripScore(+now,ctx,sunT);
  const score=tr.score==null?condScore:tr.score;
  const col=score>=80?'var(--good)':score>=60?'var(--warn)':'var(--bad)';
  $('score').style.borderColor=col; $('score').innerHTML=score+'<span>SCORE</span>';
  const verb=TRIP.boat==='wade'?'wade':'launch';
  $('verdict').textContent=tr.score==null?(score>=80?'Good to fish':score>=60?'Fishable':'Poor right now'):(score>=80?`Good time to ${verb}`:score>=60?(TRIP.boat==='wade'?'Fishable session':'Fishable trip'):`Poor time to ${verb}`);
  const back=!tr.fEnd?'':tr.flags&&tr.flags.wade?` Wade now and you’re done about ${fmtT(new Date(tr.fEnd))}.`:tr.flags&&tr.flags.drift?` Drift now and you reach ${tr.flags.to} about ${fmtT(new Date(tr.fEnd))} (${tr.flags.hours.toFixed(1)} h).`:` Launch now and you’re back about ${fmtT(new Date(tr.fEnd))}.`;
  const tl=turbLead(ctx,+now,stateAt(launch().km,+now,ctx),'');
  $('verdictSub').textContent=(tl?`Turbidity about ${tl[1].match(/about (\d+)/)[1]} FNU at ${SHORT[launch().id]||launch().name}: ${turbBand(+tl[1].match(/about (\d+)/)[1]).fish}.`:phaseTxt)+back;
  const notes=tr.score==null?[]:tripNotes(tr);
  if(tr.score!=null&&!notes.length&&tr.flags.wade) notes.push(['g',`Steady, safe water at the ramp for your whole ${fmtDur(TRIP.float)} session.`]);
  if(tr.score!=null&&!notes.length&&tr.flags.drift) notes.push(['g',`Clean drift to ${tr.flags.to}. No release water reaches you.`]);
  if(tr.score!=null&&!notes.length) notes.push(['g',launch().id==='dam'?`Clean ${fmtDur(TRIP.float)} float and an easy run back to the dam. No release water reaches you.`:`Clear run up and a clean ${fmtDur(TRIP.float)} float. No release water reaches you.`]);
  const fl=flowLine(ctx,+now,tr);
  $('reasons').innerHTML=[...(tl?[tl]:[]),...notes,...(fl?[fl]:[]),...rainNotes(ctx),...(tl?R.filter(([,t])=>!/ FNU\)/.test(t)):R)].map(([c,t])=>`<li><i class="dot ${c}"></i><span>${t}</span></li>`).join('');
}

function dayRow(d,ctx,{isToday,future,meta}){
  const {slots,wins}=dayWindows(d,ctx);
  const shown=isToday?wins.filter(w=>w.end>+ctx.now):wins;
  const best=slots.filter(s=>s.score!=null&&(!isToday||s.t+SLOT>+ctx.now)).sort((a,b)=>b.score-a.score)[0];
  const w=TRIP.boat==='wade'?'time to wade':'launch';
  const bestTxt=best&&best.score>=60?`<span class="win none">So-so: ${TRIP.boat==='wade'?'wade':'launch'} ${fmtH(best.t)} (score ${best.score})</span>`:`<span class="win none">No good ${w} ${isToday?'left today':'this day'}</span>`;
  return `<div class="day"><div class="d">${isToday?'Today':d.toLocaleDateString([], {weekday:'short'})}<small>${d.toLocaleDateString([], {month:'short',day:'numeric'})}</small></div><div>
    <div class="wins">${shown.map(winHTML).join('')||bestTxt}</div>
    ${stripHTML(slots,isToday?+ctx.now:-1)}
    <div class="meta">${meta}</div></div></div>`;
}


// ---- Rain notes: measured storms (scored) and forecast rain (noted only, never scored) ----
function rainNotes(ctx,T){
  const out=[], L=launch(), st=ctx.rain&&ctx.rain.length?ctx.rain[ctx.rain.length-1]:null, GS=ctx.gauges||[];
  if(st){
    const when=new Date(st.start), dl=when.toDateString()===new Date().toDateString()?'today':when.toLocaleDateString([], {weekday:'long'});
    const pool=L.km>=59?'lower':'upper';
    let txt=`${st.inch.toFixed(2)} in of rain ${dl} from ${fmtT(when)} (average of ${RAIN_SITES.length} USGS rain gauges).`;
    if(GS.some(g=>g.pool===pool)){
      const from=Math.max(+ctx.now,T||0), stain=t=>gaugeBlend(L.km,GS,g=>g.clean+g.at(t));
      const ser=[]; for(let t=from;t<=from+5*86400e3;t+=30*60e3){ const v=stain(t); if(v==null) break; ser.push([t,v]); }
      let pk=null,pkT=null,u10=null,u5=null;
      for(const [t,v] of ser) if(pk==null||v>pk){pk=v;pkT=t;}
      for(const [t,v] of ser) if(t>=pkT){ if(u10==null&&v<10) u10=t; if(u5==null&&v<=3){ u5=t; break; } }
      const nm=SHORT[L.id]||L.name, d=t=>fmtDT(new Date(Math.round(t/9e5)*9e5));
      if(pk!=null){
        if(pkT>from+H) txt+=` Rain stain at ${nm} should peak near ${Math.round(pk)} FNU about ${d(pkT)}`;
        else txt+=` Rain stain at ${nm} is about ${Math.round(pk)} FNU and fading`;
        txt+= u5&&u5<=from+30*60e3?'; it has cleared.' : `${u10&&pk>=10?`, under 10 FNU (worth fishing again) about ${d(u10)}`:''}${u5?`, 3 FNU or under (clear) about ${d(u5)}`:''}.`;
      }
      out.push([pk!=null&&pk>=10?'b':'w',txt]);
    } else out.push(['w',txt]);
  }
  const fc=FORECAST&&FORECAST.first;
  const dayT=t=>new Date(t).toLocaleDateString([], {weekday:'short'})+' '+fmtT(new Date(t)); // always name the day
  if(fc&&fc.t>+ctx.now) out.push(['w',`Rain in the forecast from ${dayT(fc.t)} (${fc.pop0}% chance)${fc.likely>fc.t?`, likely from ${dayT(fc.likely)}`:''}${fc.pop>fc.pop0?`, peaking at ${fc.pop}% ${dayT(fc.popT)}`:''}, per the National Weather Service. Scores don’t count stain from rain that hasn’t fallen yet; rain usually stains the river for 1 to 3 days.`]);
  return out;
}
// National Weather Service hourly forecast for the river (Medlock). Checked at most once an hour.
let FORECAST=null;
async function loadForecast(){
  try{ const c=JSON.parse(localStorage.getItem('nwsFc2')||'null'); if(c&&Date.now()-c.at<H){ FORECAST=c; return; } }catch(e){}
  try{
    let fc; try{ fc=JSON.parse(await feedGet('forecast',180)); }
    catch(e){ const pt=await (await fetch('https://api.weather.gov/points/'+RIVER.nwsPoint)).json(); fc=await (await fetch(pt.properties.forecastHourly)).json(); }
    const per=(fc.properties.periods||[]).filter(p=>+new Date(p.endTime)>Date.now() && +new Date(p.startTime)<Date.now()+72*H);
    const wet=per.filter(p=>(p.probabilityOfPrecipitation&&p.probabilityOfPrecipitation.value||0)>=40);
    const pp=p=>p.probabilityOfPrecipitation.value, lk=wet.find(p=>pp(p)>=60), top=wet.reduce((m,p)=>pp(p)>pp(m)?p:m,wet[0]);
    FORECAST={at:Date.now(),first:wet.length?{t:Math.max(Date.now(),+new Date(wet[0].startTime)),pop0:pp(wet[0]),likely:lk?+new Date(lk.startTime):0,pop:pp(top),popT:+new Date(top.startTime)}:null};
    try{localStorage.setItem('nwsFc2',JSON.stringify(FORECAST))}catch(e){}
  }catch(e){ console.warn('NWS forecast unavailable',e); }
}

function renderBest(ctx){
  const L=launch(), step=15*60e3, now=Date.now(), h=+horizon(L);
  const t0=Math.ceil(now/step)*step;
  let all0=[]; for(let t=t0;t<=h;t+=step){ const r=fullScore(t,ctx); if(r) all0.push(r); }
  // Trips cut short by legal hours still count (the note says how much time you get), as long as at least 1.5 h is
  // fishable. A full-length trip wins if it's within 5 points of the best shortened one.
  const all=all0.filter(r=>!(r.tr.flags&&r.tr.flags.afterDark)||(r.tr.flags.fishH??0)>=1.5);
  $('bestTitle').textContent=`Best time to ${TRIP.boat==='wade'?'wade':'launch'} from ${SHORT[L.id]||L.name}`;
  const hd=new Date(h).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'});
  if(!all.length){ $('best').innerHTML=`<p class="status">No legal fishing hours left before the posted schedule ends (${hd}). Check back once the Corps posts the next day.</p>`; return; }
  // Best slot overall (earliest on ties); its window is the run of neighboring slots within 5 points of it
  const pick=(list)=>{ const top=list.reduce((a,r)=>r.score>a.score?r:a,list[0]); const full=list.filter(r=>!(r.tr.flags&&r.tr.flags.afterDark));
    const fb=full.length?full.reduce((a,r)=>r.score>a.score?r:a,full[0]):null; return fb&&fb.score>=top.score-5?fb:top; };
  const windowOf=(b)=>{ let i=all.indexOf(b), j=i; while(i>0&&all[i].T-all[i-1].T<=step&&all[i-1].score>=b.score-5) i--; while(j<all.length-1&&all[j+1].T-all[j].T<=step&&all[j+1].score>=b.score-5) j++; return {start:all[i].T,end:all[j].T,best:b}; };
  const b=pick(all), top=windowOf(b), dayLbl=t=>{const d=new Date(t); return dayKey(d)===dayKey(new Date())?'Today':d.toLocaleDateString([], {weekday:'long'})};
  const col=x=>x>=80?'var(--good)':x>=60?'var(--warn)':'var(--bad)';
  const BAD=b.score<70, verb=TRIP.boat==='wade'?'wade':'launch';
  if(BAD) $('bestTitle').textContent=`No good time to ${verb} from ${SHORT[L.id]||L.name}`;
  const span=top.end>top.start?(BAD?`Least bad from ${fmtT(new Date(top.start))} to ${fmtT(new Date(top.end))}.`:`Good from ${fmtT(new Date(top.start))} to ${fmtT(new Date(top.end))}.`):'';
  // Other times: best slot of each other run, at least an hour from the pick
  const others=[]; { const rest=all.filter(r=>r.T<top.start-H||r.T>top.end+H); const used=new Set();
    for(const r of [...rest].sort((x,y)=>y.score-x.score||x.T-y.T)){ if(others.length>=3||r.score<70) break; if([...used].some(t=>Math.abs(t-r.T)<2*H)) continue; used.add(r.T); others.push({best:r}); } }
  // Why
  const why=[], st=b.st;
  const lvl={low:'Low, normal water at the ramp.',falling:'Water still dropping from a release at the ramp.',caution:'Release water arriving at the ramp.',high:'Release water at the ramp: high and fast.'}[st&&st.water];
  const tl=turbLead(ctx,b.T,st,'');
  if(tl) why.push(tl[1]);
  if(lvl) why.push(lvl);
  { const fl=flowLine(ctx,b.T,b.tr); if(fl) why.push(fl[1]); }
  if(st&&st.turb!=null&&!tl){ const tb=turbBand(st.turb); why.push(`Turbidity about ${st.turb} FNU: ${tb.name.toLowerCase()}, ${tb.fish}.`); }
  const notes=b.tr.score==null?[]:tripNotes(b.tr); for(const [,t] of notes.slice(0,2)) why.push(t);
  const relLine=(a,z)=>ctx.rel.filter(r=>+relOff(r)>a&&+r.on<z).sort((x,y)=>x.on-y.on)
    .map(r=>`${new Date(r.on).toLocaleDateString([], {weekday:'short'})} ${fmtT(new Date(r.on))}–${fmtT(relOff(r))} (${((relOff(r)-r.on)/H).toFixed(1)} h${r.src==='sched'?', scheduled':''})`);
  const before=relLine(b.T-24*H,b.T), after=relLine(b.T,b.T+24*H);
  why.push(`Releases in the 24 h before: ${before.length?before.join(', '):'none'}.`);
  why.push(`Releases in the 24 h after: ${after.length?after.join(', '):'none'}${b.T+24*H>h?`. The schedule is only posted through ${hd}`:''}.`);
  const alts=others;
  $('best').innerHTML=`<div class="bestTop"><span class="when">${dayLbl(b.T)} ${fmtT(new Date(b.T))}</span><span class="sc" style="background:${col(b.score)}">Score ${b.score}</span><button type="button" data-t="${b.T}">${BAD?'See this time':'Plan this time'}</button></div>
    ${BAD?`<p class="status">Nothing scores 70 or better through ${hd}. This is the least bad time, and conditions are poor:</p>`:''}
    ${span?`<p class="status">${span}</p>`:''}
    ${rainNotes(ctx,b.T).map(([c,t])=>`<p class="status"><i class="dot ${c}"></i> ${t}</p>`).join('')}
    <ul class="bestWhy">${why.map(t=>`<li>${t}</li>`).join('')}</ul>
    ${alts.length?`<p class="foot">Other good times</p><div class="bestAlt">${alts.map(w=>`<button type="button" data-t="${w.best.T}">${dayLbl(w.best.T)} ${fmtT(new Date(w.best.T))} · ${w.best.score}</button>`).join('')}</div>`:''}
    <p class="foot">Searched every 15 minutes from now through ${hd}, the end of the posted Corps schedule, for your ${TRIP.boat==='wade'?`${fmtDur(TRIP.float)} wading session`:`${fmtDur(TRIP.motor/60+TRIP.float)} trip (${TRIP.motor} min up, ${fmtDur(TRIP.float)} back)`}. Scores weigh water level, turbidity, temperature, every release before and after, and time of day (midday scores a little lower, most in summer).</p>`;
  $('best').querySelectorAll('button[data-t]').forEach(x=>x.addEventListener('click',()=>{ FISH_AT=+x.dataset.t; TILE_NOW=false; showWhenMsg(''); syncWhen(); renderWindows(); document.querySelector('.verdict').scrollIntoView({behavior:'smooth'}); }));
}
function renderWindows(){
  if(!LAST) return;
  const ctx=buildCtx(), {S,now,sched,ev}=ctx;
  syncWhen();
  renderVerdict(ctx);
  try{ renderBest(ctx); }catch(e){ console.error(e); $('best').innerHTML='<p class="status">Couldn’t work out the best time right now.</p>'; }
  const lastSched=sched.length?sched[sched.length-1].on:null;
  const days=[new Date(now)];
  if(lastSched){for(let d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);d<=lastSched;d.setDate(d.getDate()+1)) days.push(new Date(d))}
  const relTxt=list=>list.length?list.map(r=>`${fmtH(+r.on)}–${r.off?fmtH(+r.off):'now'}${r.mw?' ('+Math.round(r.mw)+' MW)':''}`).join(', '):'none';
  let html=`<div class="legend2"><span><i style="background:var(--good)"></i>Great launch</span><span><i style="background:var(--warn)"></i>Closing / so-so</span><span><i style="background:var(--bad)"></i>Poor</span><span><i style="background:var(--river)"></i>Release water at your ramp</span></div>`;
  for(const d of days){
    const schedDay=sched.filter(r=>dayKey(r.on)===dayKey(d));
    html+=dayRow(d,ctx,{isToday:dayKey(d)===dayKey(now),meta:`Dam schedule: <b>${SCHED&&SCHED.days[dayKey(d)]?relTxt(schedDay):lastChecked()}</b>`});
  }
  const tom=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
  if(!SCHED||!SCHED.days[dayKey(tom)]) html+=`<div class="day"><div class="d">${tom.toLocaleDateString([], {weekday:'short'})}<small>${tom.toLocaleDateString([], {month:'short',day:'numeric'})}</small></div><div class="meta">The Corps hasn’t posted this schedule yet. ${recentStarts()}</div></div>`;
  $('ahead').innerHTML=html;
  renderMap(ctx,mapPick());
  route();
  $('schedNote').innerHTML=(SCHED?`Corps schedule checked ${new Date(SCHED.updated).toLocaleString([], {weekday:'short',hour:'numeric',minute:'2-digit'})}. `:'<span class="err">Couldn’t load the Corps schedule file.</span> Using live dam readings only; check the recording at '+RIVER.phones.corpsRecording+'. ')+
    `Each bar block is a launch time from ${launch().name} scored for your whole trip: ${tripDesc()}. Future hours assume today’s clarity, E. coli, and temperature hold. The Corps can change releases without notice.`;

  // Log: newest first
  const rows=[];
  for(let i=1;i<=FULL_DAYS;i++){
    const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()-i), k=dayKey(d), t0=+d, t1=t0+86400e3;
    const inDay=a=>(S[SITES.med+':'+a]||[]).filter(p=>+p.t>=t0&&+p.t<t1).map(p=>p.v);
    const tu=inDay('63680'), ec=inDay('99407'), rain=inDay('00045').reduce((a,b)=>a+b,0);
    if(!tu.length&&!inDay('00065').length) continue;
    const ecMax=ec.length?Math.max(...ec):null;
    rows.push(dayRow(d,ctx,{isToday:false,meta:`Dam: <b>${relTxt(ev.filter(e=>dayKey(e.on)===k))}</b> · Turbidity max <b>${tu.length?Math.max(...tu):'–'}</b> FNU · E. coli max <b class="${ecMax>=235?'flag bad':''}">${ecMax??'–'}</b>${rain>0.1?` · Rain <b>${rain.toFixed(2)}"</b>`:''}`}));
  }
  $('log').innerHTML=rows.join('');
  $('logNote').textContent=(launch().id==='medlock'
    ? 'Launch scores for Medlock Bridge from what the Medlock gauge actually recorded.'
    : `Launch scores for ${launch().name} from the actual dam release times, timed to this ramp, plus clarity, E. coli and temperature measured at Medlock.`)
    +` Uses your current trip settings. Dam times are when outflow at the dam passed 2,000 cfs.`;
}

function tripDesc(){
  const L=launch(), to=takeout(L), mph=TRIP.boat==='jet'?20:2.7, P0=tripPath(Date.now());
  if(TRIP.boat==='wade') return `wading at ${L.name} for ${fmtDur(TRIP.float)}; release water at the ramp counts as unsafe`;
  if(TRIP.boat==='drift'||TRIP.motor===0) return `drift down to ${to.name}, no motor (about ${((to.km-L.km)/1.609).toFixed(1)} mi; drift time depends on the flow you get)`;
  if(L.id==='dam') return `${fmtDur(TRIP.float)} float down, ${TRIP.motor} min motor back at about ${mph} mph`;
  { const mi=(L.km-P0.turn)/1.609, near=LAUNCHES.filter(x=>x.pool===L.pool).reduce((a,b)=>Math.abs(b.km-P0.turn)<Math.abs(a.km-P0.turn)?b:a);
    return `${TRIP.motor} min up (about ${mi.toFixed(1)} mi${Math.abs(near.km-P0.turn)<1?` to ${SHORT[near.id]||near.name}`:''} at about ${mph} mph over ground, slower against release water), ${fmtDur(TRIP.float)} float back`; }
}
const RAMP_LABEL={trailer:'Trailer ramp',hand:'Hand-carry only',check:'Unconfirmed'};
const WADE_LABEL={common:'Popular wading',limited:'Limited wading',not:'Not known for wading'};
const AFFC=RIVER.wadeInfoUrl;
function wadeLine(L){
  const lab=L.wade?WADE_LABEL[L.wade]:'No wading info';
  return `<span><span class="badge wade-${L.wade||'none'}">${lab}</span>${L.wadeNote} <a href="${AFFC}" target="_blank" rel="noopener">More</a></span>`;
}
function rampLine(L){return `<span><span class="badge ${L.ramp}">${RAMP_LABEL[L.ramp]}</span><b>${L.name}.</b> ${L.note}</span>`}
function rampInfoHTML(list,boat,day){
  const out=boat==='wade'?list.map(L=>wadeLine(L)):list.map(rampLine);
  const trailered=boat==='prop'||boat==='jet'||boat==='drift';
  for(const L of list) if(trailered&&L.ramp==='hand') out.push(`<span class="warn">${L.name} is hand-carry only, so a ${boat==='drift'?'drift boat on a trailer':'motor boat'} can’t launch or take out there.</span>`);
  if(list.some(L=>L.pool==='lower')){
    const dh=inDH(day||new Date());
    if(MF&&MF.current){ const c=MF.current, sch=Object.entries(MF.schedule||{}).filter(([d])=>d>=dayKey(new Date())).map(([d,h])=>Object.entries(h).map(([hm,u])=>`${new Date(d+'T'+hm).toLocaleDateString([], {weekday:'short'})} ${fmtH(+new Date(d+'T'+hm))}: ${u} unit${u===1?'':'s'}`).join(', ')).join('; ');
      out.push(`<span><span class="badge hand">Morgan Falls Dam</span>Releasing <b>${c.flow.toLocaleString()} cfs</b> (${c.units} unit${c.units===1?'':'s'}) as of ${fmtT(new Date(c.time))}.${sch?` Georgia Power schedule: ${sch}.`:''}</span>`); }
    out.push(`<span><span class="badge check">Delayed harvest</span>${DH.label}: ${dh?'<b>in season now</b>. Catch and release only, artificial lures with a single hook.':'out of season; general trout rules apply.'} Check GA DNR rules before fishing.</span>`);
  }
  return out.join('');
}
function rampOptions(list){return list.map(x=>`<option value="${x.id}">${x.name}</option>`).join('')}
function tripControls(){
  $('tLaunch').innerHTML=rampOptions(LAUNCHES);
  const ids=['tBoat','tLaunch','tMotor','tTake','tFloat'];
  const fillTake=()=>{ const L=launch(); $('tTake').innerHTML=LAUNCHES.filter(x=>x.km>L.km&&x.pool===L.pool).map(x=>`<option value="${x.id}">${x.name}</option>`).join(''); $('tTake').value=takeout(L).id; };
  const sync=()=>{
    const b=TRIP.boat, oneWay=b==='drift'||(b!=='wade'&&TRIP.motor===0);
    $('motorLbl').hidden=b==='drift'||b==='wade';
    $('takeLbl').hidden=!oneWay;
    $('floatLbl').hidden=oneWay;
    $('floatLbl').firstChild.textContent=b==='wade'?'Wade for':'Float back';
    fillTake();
    $('rampInfo').innerHTML=rampInfoHTML(TRIP.boat!=='wade'&&(TRIP.boat==='drift'||TRIP.motor===0)&&nextRamp(launch())?[launch(),takeout(launch())]:[launch()],TRIP.boat,new Date());
  };
  // Sensible starting points; everything stays adjustable after
  const defaults=(boat,launchId)=>{
    if(boat==='wade') return {motor:0,float:TRIP_HOURS};
    if(boat==='drift') return {motor:0,float:0};
    if(boat==='jet') return {motor:20,float:floatFor(20)};
    const Lx=LAUNCHES.find(x=>x.id===launchId);
    return (launchId==='medlock'||!nextRamp(Lx))?{motor:45,float:floatFor(45)}:{motor:0,float:0};
  };
  if(!TRIP.boat) TRIP.boat='prop';
  $('tBoat').value=TRIP.boat; $('tLaunch').value=TRIP.launch; $('tMotor').value=TRIP.motor; $('tFloat').value=TRIP.float; sync();
  for(const id of ids) $(id).addEventListener('change',ev=>{
    const boat=$('tBoat').value, launchId=$('tLaunch').value;
    let motor=+$('tMotor').value, float=+$('tFloat').value, take=$('tTake').value;
    if(ev.target.id==='tBoat'||ev.target.id==='tLaunch'){ ({motor,float}=defaults(boat,launchId)); take=null; }
    else if(ev.target.id==='tMotor'){ float=floatFor(motor); }
    $('tMotor').value=motor; $('tFloat').value=float;
    TRIP={boat,motor,float,launch:launchId,take,v:2}; sync(); TRIP.take=$('tTake').value;
    try{localStorage.setItem('medlockTrip',JSON.stringify(TRIP))}catch(e){}
    if(LAST) render(LAST.S); else renderWindows();
    if(ZOOM&&ZOOM.kind==='chart'&&$('zRamp')){ $('zRamp').value=TRIP.launch; drawRampChart('zchart'); }
  });
}
tripControls();
whenControls();
driftControls();
route();
window.addEventListener('hashchange',()=>{route();window.scrollTo(0,0)});
$('refresh').addEventListener('click',()=>{loadSchedule().then(()=>LAST?render(LAST.S):renderWindows());load(true)});
loadSchedule().then(()=>LAST?render(LAST.S):renderWindows());
loadForecast().then(()=>{ if(LAST) renderWindows(); });
document.addEventListener('visibilitychange',()=>{if(!document.hidden) load()});
setInterval(()=>{if(!document.hidden){ load(); loadForecast().then(()=>{ if(LAST) renderWindows(); }); }},10*60e3);
load();

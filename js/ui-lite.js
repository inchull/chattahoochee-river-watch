// Hooch Watch lite page: rendering and controls. Expects RIVER (rivers/<slug>.json) and BASE (path to the site root).
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ZL=RIVER.tzLabel||'';
const ST_KEY='hw:'+RIVER.slug;
let ST={access:null,mode:'wade'}, FISH=null, CTX=null, LOADED=null, GAUGES={};
try{ Object.assign(ST,JSON.parse(localStorage.getItem(ST_KEY)||'{}')); }catch(e){}
const save=()=>{ try{ localStorage.setItem(ST_KEY,JSON.stringify(ST)); }catch(e){} };
const ACC=RIVER.access;
const access=()=>ACC.find(a=>a.id===ST.access)||ACC[0];
const opName=()=>[...new Set(RIVER.dams.map(d=>d.operator))].join(' / ');
const li=(c,t)=>`<li><i class="dot ${c}"></i><span>${t}</span></li>`;
const hrs=h=>{ const m=Math.round(h*60); return m<60?`${m} min`:`${Math.floor(m/60)} h${m%60?' '+(m%60)+' min':''}`; };
const WATER={low:'Low, normal water',falling:'Dropping after a release',raised:'Raised by a West Fork release',rising:'Release water arriving',high:'Release water: high and fast',unknown:'Unknown: no schedule for this time'};
const scoreCol=s=>s==null?'var(--line)':s>=80?'var(--good)':s>=60?'var(--warn)':'var(--bad)';
const heatL=sc=>sc==null?'var(--line)':sc>=60?`color-mix(in srgb,var(--good) ${Math.round((sc-60)/40*100)}%,var(--warn))`:`color-mix(in srgb,var(--warn) ${Math.round(sc/60*100)}%,var(--bad))`;
// "Last checked 12:31 PM" (weekday added when the last check wasn't today), as on the Chattahoochee page
const lastCheckedL=u=>'Last checked '+(rDayKey(u)===rDayKey(Date.now())?'':rWd(u)+' ')+rT(u)+(ZL?' '+ZL:'');
const relDesc=e=>{
  const dam=RIVER.dams.find(d=>d.id===e.dam)||RIVER.dams[0];
  if(e.fork==='both') return 'both forks';
  const who=RIVER.dams.length>1?dam.name.split(' (')[0]+' ':'';
  if(dam.valueKind==='generators'&&e.value) return `${who}${e.value>=2?'2 or more generators':'1 generator'}`;
  if(e.src==='observed'&&e.peakCfs) return `${who}about ${Math.round(e.peakCfs).toLocaleString()} cfs`;
  return who+'release';
};

// ---- Banners: missing or stale schedules, operator messages ----
function renderBanners(){
  const out=[];
  for(const x of LOADED){ const d=x.dam, link=`<a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener">${esc(d.operator)}’s page</a>`;
    if(x.error) out.push(`<div class="banner bad"><b>Couldn’t load the ${esc(d.name)} schedule</b> (${esc(x.error)}). Release times are unknown, so this page can’t say when water rises. Check ${link} or call <span class="mono">${esc(d.phone)}</span>.</div>`);
    else { const u=Date.parse(x.data.updated);
      if(Date.now()-u>STALE_H*HR) out.push(`<div class="banner warn"><b>${esc(d.name)} schedule: ${lastCheckedL(u)}.</b> It may be out of date. Check ${link} or call <span class="mono">${esc(d.phone)}</span> before you go.</div>`);
      if(x.data.message) out.push(`<div class="banner info"><b>${esc(d.operator)} notice for ${esc(d.name)}:</b> ${esc(x.data.message)}</div>`); } }
  if(GAUGES&&GAUGES.error) out.push(`<div class="banner warn">Couldn’t reach USGS (${esc(GAUGES.error)}); gauge readings are missing.</div>`);
  $('banners').innerHTML=out.join(''); $('banners').hidden=!out.length;
}

// ---- Controls ----
function controls(){
  $('acc').innerHTML=ACC.map(a=>`<option value="${a.id}">${esc(a.name)} · mile ${a.mile}</option>`).join('');
  $('acc').value=access().id;
  $('acc').addEventListener('change',()=>{ ST.access=$('acc').value; save(); render(); });
  for(const m of ['wade','boat']) $('m-'+m).addEventListener('click',()=>{ ST.mode=m; save(); render(); });
  $('day').addEventListener('change',()=>{ pickWhen(); });
  $('time').addEventListener('change',()=>{ pickWhen(); });
  $('nowBtn').addEventListener('click',()=>{ FISH=null; WHEN_MSG=''; render(); });
  $('refresh').addEventListener('click',()=>loadAll());
  $('accList').addEventListener('click',e=>{ const r=e.target.closest('tr[data-id]'); if(r&&!e.target.closest('a')){ ST.access=r.dataset.id; save(); $('acc').value=ST.access; render(); window.scrollTo({top:0,behavior:'smooth'}); } });
  $('rmap').addEventListener('click',e=>{ mapPick(e); });
  $('rmap').addEventListener('keydown',e=>{ if((e.key==='Enter'||e.key===' ')&&mapPick(e)) e.preventDefault(); });
  $('rmap').addEventListener('pointerdown',mapHover); $('rmap').addEventListener('pointermove',e=>{ if(e.pointerType==='mouse') mapHover(e); });
  let rz=null; window.addEventListener('resize',()=>{ clearTimeout(rz); rz=setTimeout(()=>{ if(CTX) renderMap(access()); },150); });
  $('best').addEventListener('click',e=>{ const b=e.target.closest('button[data-t]'); if(b){ FISH=+b.dataset.t; render(); document.querySelector('.verdict').scrollIntoView({behavior:'smooth'}); } });
}
let WHEN_MSG='';
function pickWhen(){
  const k=$('day').value, v=$('time').value; WHEN_MSG='';
  if(v==='now'){ FISH=null; const n=tzParts(Date.now()); if(k!==rDayKey(Date.now())) FISH=rTime(k,n.h*60+(n.mi>=30?30:0)); }
  else FISH=rTime(k,+v);
  // A day picked with "Now" can land past the posted schedule: keep the day, use its last posted time
  const kn=CTX&&accessKnown(CTX,access());
  if(FISH&&kn&&FISH>=kn.end){ const last=Math.floor((kn.end-1-rTime(k))/(30*60e3))*30; FISH=rTime(k,Math.max(0,last));
    WHEN_MSG=`${opName()} has only posted the schedule through ${rT(kn.end-1)} that day, so this shows ${rT(FISH)}. `; }
  if(FISH&&Math.abs(FISH-Date.now())<15*60e3) FISH=null;
  render();
}
// How far back Fish at goes: a week, or the start of the stored schedule if that is later
const BACK_DAYS=7;
function syncWhen(a){
  const now=Date.now(), k=accessKnown(CTX,a), today=rDayKey(now);
  const last=k?rDayKey(Math.max(now,k.end-1)):today;
  const first=k?rDayKey(Math.min(now,Math.max(k.start,now-BACK_DAYS*24*HR))):today;
  if(FISH&&k&&(FISH>=k.end||FISH<k.start||rDayKey(FISH)<first)) FISH=null;
  // A day is pickable once the posted schedule reaches fishing hours (30 min before sunrise); otherwise it's
  // listed grayed out so it's clear the schedule isn't posted yet, instead of a pick that snaps back to Today
  const open=d=>d<=today||(k&&k.end>+sunOn(d).rise-30*60e3);
  const cur=FISH||now, days=[]; let d=first; for(;d<=last&&open(d);d=addDays(d,1)) days.push(d);
  $('day').innerHTML=days.map(d=>`<option value="${d}"${d===rDayKey(cur)?' selected':''}>${d===today?'Today':rDate(rTime(d,12*60))}</option>`).join('')
    +(k?`<option value="${d}" disabled>${rDate(rTime(d,12*60))} · not posted yet</option>`:'');
  const dk=$('day').value; let html=FISH?'':'<option value="now" selected>Now</option>';
  for(let m=0;m<1440;m+=30){ const t=rTime(dk,m); if(k&&(t>=k.end||t<k.start-0)) continue;
    const sel=FISH&&tzParts(FISH).h*60+tzParts(FISH).mi===m&&rDayKey(FISH)===dk; html+=`<option value="${m}"${sel?' selected':''}>${rT(t)}</option>`; }
  $('time').innerHTML=html;
  $('nowBtn').setAttribute('aria-pressed',FISH?'false':'true');
  $('whenNote').textContent=WHEN_MSG+(k?`Times are ${RIVER.tzLabel==='ET'?'Eastern':RIVER.tz} time. Pick any time back to ${rDate(Math.max(k.start,rTime(first)))} to see past conditions. ${opName()} has posted releases through ${rDate(k.end-1)} ${rT(k.end-1)}; later days unlock when it posts more.`:`No schedule loaded, so only the gauges are shown.`);
}

// ---- Verdict for the chosen access point and time ----
function renderVerdict(a){
  const T=FISH||CTX.now, mode=ST.mode, key=rDayKey(T), s=sunOn(key);
  const r=sessionScore(CTX,a,T,mode), w=waterAt(CTX,a,T), R=[];
  const sc=$('score'), when=FISH?`${T<Date.now()?'Looking back at':'Projected for'} ${rDate(T)} ${rT(T)} ${ZL}`:'Now';
  const zs=zonesAt(a,key);
  for(const z of zs) if(z.kind==='closed'&&z.active) R.push(['b',`<b>${esc(z.name)}.</b> ${esc(z.text)} This spot is at the edge of or inside that reach; fish only outside it.`]);
  if(r.unknown||w.water==='unknown'){
    sc.style.borderColor='var(--line)'; sc.innerHTML='--<span>SCORE</span>';
    $('verdict').textContent=CTX.known?'Schedule not posted yet':'Release schedule unavailable';
    $('verdictSub').textContent=`${when} at ${a.name}. ${CTX.known?`${opName()} hasn’t published releases that far ahead.`:`Without the dam schedule this page can’t tell when the water rises. Call ${RIVER.dams.map(d=>d.phone).join(' or ')}.`}`;
  } else if(r.dark){
    sc.style.borderColor='var(--line)'; sc.innerHTML='--<span>SCORE</span>';
    $('verdict').textContent='Dark';
    $('verdictSub').textContent=`${when} at ${a.name}. Sunrise ${rT(s.rise)}, sunset ${rT(s.set)}.`;
  } else {
    sc.style.borderColor=scoreCol(r.score); sc.innerHTML=r.score+'<span>SCORE</span>';
    const verb=mode==='wade'?'wade':'fish from a boat';
    $('verdict').textContent=r.score>=80?`Good time to ${verb}`:r.score>=60?'Fishable':`Poor time to ${verb}`;
    $('verdictSub').textContent=`${when} at ${a.name} (mile ${a.mile}). ${WATER[w.water]} here.`;
  }
  if(w.water!=='unknown'){
    const c=w.water==='low'?'g':(w.water==='high'||w.water==='rising')?'b':'w';
    if(w.w){ const x=w.w, e=x.e, est=RIVER.travel.confidence==='operator'?'':'(local estimate) ';
      if(w.water==='rising') R.push(['b',`Release water is about to arrive: ${relDesc(e)} from ${rDT(e.on)}. Expect it here about ${rT(x.arrive)} ${est}and it can come sooner. Get out of the river.`]);
      else if(w.water==='high'||w.water==='raised') R.push([c,`${relDesc(e)} ${rDT(e.on)}–${e.openEnd?'end not posted':rDayKey(e.off)===rDayKey(e.on)?rT(e.off):rDT(e.off)}. Back down here about ${e.openEnd?'(unknown)':rDT(x.down)} ${est}`.trim()+(w.water==='raised'?' West Fork water alone often stays wadeable with care.':'')]);
      else R.push([c,`Water still dropping from the ${rDT(e.on)} release; it should settle about ${rDT(x.settled)}.`]); }
    else R.push(['g','Low, normal water: no release water here at this time.']);
    if(mode==='wade'&&r.rise&&w.water!=='rising'&&w.water!=='high') R.push(['b',`Water starts rising here about ${rT(r.rise)}, inside your first ${SESSION_H} h. Be out before then.`]);
    // Next release to reach this spot after T
    const nx=CTX.events.map(e=>relWindows(a,e)).filter(x=>x.riseFrom>T).sort((p,q)=>p.riseFrom-q.riseFrom)[0];
    if(nx) R.push(['w',`Next release: ${relDesc(nx.e)} from ${rDT(nx.e.on)}; water here about ${rDT(nx.arrive)} (watch from ${rT(nx.riseFrom)}).`]);
    else if(CTX.known) R.push(['g',`No more releases reach here through ${rDate(accessKnown(CTX,a).end-1)} ${rT(accessKnown(CTX,a).end-1)}, as far as ${opName()} has posted.`]);
  }
  const tf=sensor(CTX,a,'00010',T), tu=sensor(CTX,a,'63680',T), at=x=>x.past?` at ${rT(x.t)}`:'';
  if(T<CTX.now&&!tf&&!tu&&(RIVER.gauges||[]).some(g=>g.params.includes('00010')||g.params.includes('63680'))&&(sensor(CTX,a,'00010')||sensor(CTX,a,'63680')))
    R.push(['w','No gauge reading is kept for that time (the page holds the last 2 days), so this score uses the water level and time of day only.']);
  if(tf){ const f=tf.v*9/5+32; R.push([f>68?'b':f>65||f<45?'w':'g',`Water ${f.toFixed(0)}°F at the ${esc(tf.g.name)} gauge${at(tf)}${f>68?': too warm for trout':f>65?': getting warm':f<45?': cold, fish slow and deep':', in the trout range'}.`]); }
  if(tu){ const b=turbBandL(tu.v); R.push([b.c,`Turbidity ${tu.v} FNU at ${esc(tu.g.name)}${at(tu)}: ${b.name.toLowerCase()}${RIVER.turbBands.provisional?' (provisional bands)':''}.`]); }
  for(const z of zs) if(z.kind!=='closed'&&z.active) R.push(['w',`<b>${esc(z.name)}.</b> ${esc(z.text)}`]);
  R.push(['w',`Sunrise ${rT(s.rise)}, sunset ${rT(s.set)}.`]);
  $('reasons').innerHTML=R.map(([c,t])=>li(c,t)).join('');
  $('m-wade').setAttribute('aria-pressed',String(mode==='wade')); $('m-boat').setAttribute('aria-pressed',String(mode==='boat'));
}

// ---- Tiles: dam and gauges ----
function renderTiles(a){
  const tile=(k,v,u,cls,s)=>`<div class="tile"><div class="k">${k}</div><div class="v">${v}<small> ${u}</small></div><div class="s"><i class="dot ${cls}"></i>${s}</div></div>`;
  const T=[], now=CTX.now;
  for(const p of CTX.per){ const d=p.dam;
    const on=CTX.events.find(e=>(e.dam===d.id||(e.parts||[]).some(x=>x.dam===d.id))&&e.on<=now&&e.off>now);
    const lo=p.observed&&p.observed.length?p.observed[p.observed.length-1]:null;
    const nm=d.name.split(' (')[0];
    if(lo&&now-lo.e<4*HR) T.push(tile(nm,Math.round(lo.cfs).toLocaleString(),'cfs',on?'b':'g',`At ${rH(lo.e)} · ${on?'scheduled on now':'off now'}`));
    else T.push(tile(nm,p.horizon==null?'?':on?'On':'Off','',p.horizon==null?'w':on?'b':'g',p.horizon==null?'No schedule':on?'Releasing now':'Not releasing'));
  }
  const nm={'00060':['Flow','cfs'],'00065':['Stage','ft'],'00010':['Water temp','°F'],'63680':['Turbidity','FNU']};
  // Flow, temperature and turbidity per gauge; stage only where a gauge has no flow
  for(const g of RIVER.gauges||[]) for(const p of g.params){ const arr=CTX.gauges[g.site+':'+p]; if(!arr||!arr.length) continue; const l=arr[arr.length-1];
    if(p==='00065'&&(CTX.gauges[g.site+':00060']||[]).length) continue;
    let v=l.v, cls='g', s=`${rH(l.t)}`;
    if(p==='00010'){ v=v*9/5+32; cls=v>68?'b':v>65||v<45?'w':'g'; v=v.toFixed(0); }
    else if(p==='63680'){ const b=turbBandL(l.v); cls=b.c; s=b.name+' · '+s; }
    else if(p==='00060') v=Math.round(v).toLocaleString(); else v=(+v).toFixed(2);
    T.push(tile(`${esc(g.name)} ${nm[p][0].toLowerCase()}`,v,nm[p][1],cls,s)); }
  $('tiles').innerHTML=T.join('');
}

// ---- Release timeline at the chosen access point ----
function renderTimeline(a){
  const now=CTX.now, T=FISH||now, items=[];
  const W=CTX.events.map(e=>relWindows(a,e)).filter(x=>x.settled>T-12*HR&&x.e.on<T+36*HR);
  for(const x of W){ const e=x.e, est=RIVER.travel.confidence==='operator'?'':' (estimate)';
    const dn=RIVER.dams.length>1?(e.fork==='both'?'Both forks':(RIVER.dams.find(d=>d.id===e.dam)||{name:'Dam'}).name.split(' (')[0]):'Dam';
    const det=e.fork==='both'?'':relDesc(e).replace(/^\S+ Fork /,''); items.push([e.on,`${dn} starts releasing${det&&det!=='release'?' ('+det+')':''}${e.src==='observed'?' (measured)':''}`]);
    items.push([x.riseFrom,`Watch for rising water at ${esc(a.name)}`]);
    items.push([x.arrive,`<b>Release water at ${esc(a.name)}</b>${est}`]);
    if(!e.openEnd){ items.push([e.off,`${dn} stops`]); items.push([x.down,`Back down at ${esc(a.name)}${est}`]); items.push([x.settled,'Settled, normal low water']); } }
  items.sort((p,q)=>p[0]-q[0]);
  $('tlTitle').textContent=`Releases at ${a.name}`;
  $('timeline').innerHTML=items.length?items.map(([t,txt])=>`<li class="${t<now?'past':Math.abs(t-now)<1.5*HR?'now':''}"><time>${rT(t)}</time><span>${txt} <span class="foot">${rDayKey(t)!==rDayKey(now)?rWd(t):''}</span></span></li>`).join(''):`<li><time>–</time><span>${CTX.known?'No releases in the 12 hours before or 36 hours after this time.':'No schedule loaded.'}</span></li>`;
  $('tlNote').textContent=a.note||'';
}

// ---- River map: water state by river mile (dam at top) and time of day, for one day ----
const MAPFILL={high:'var(--river)',rising:'color-mix(in srgb,var(--river) 45%,var(--panel))',falling:'color-mix(in srgb,var(--river) 45%,var(--panel))',
  raised:'color-mix(in srgb,var(--river) 72%,var(--panel))',uncertain:'url(#mUnc)',unknown:'url(#mUnk)'};
const MAPSAY={...WATER,uncertain:'Release water may be here: sources disagree on timing',unknown:'Not posted yet: no schedule for this time'};
const shortName=a=>a.short||a.name.replace(/\s*\([^)]*\)/g,'').split(/ \/ |, /)[0].trim();
let MAPL=null, _mc=null;
const zoneOn=(z,key)=>zonesAt({mile:(z.fromMile+z.toMile)/2},key).some(x=>x.name===z.name&&x.fromMile===z.fromMile&&x.toMile===z.toMile&&x.active);
function textW(s,font){ _mc=_mc||document.createElement('canvas').getContext('2d'); _mc.font=font; return _mc.measureText(s).width; }
// The day the map shows: the Fish at day, or tomorrow once today's light is gone
function mapDayKey(){
  const now=CTX.now; if(FISH) return rDayKey(FISH);
  let k=rDayKey(now); const kn=CTX.known; if(now>+sunOn(k).set+30*60e3&&kn&&rTime(addDays(k,1))<kn.end) k=addDays(k,1); return k;
}
function renderMap(a){
  const svg=$('rmap'), now=CTX.now, key=mapDayKey(), sunT=sunOn(key), today=rDayKey(now);
  const isToday=key===today, mode=ST.mode;
  const W=Math.round(Math.max(300,Math.min(680,svg.parentElement.clientWidth||640)));
  const FONT='11px Inter, system-ui, sans-serif', FONTB='600 11px Inter, system-ui, sans-serif';
  const lo=+sunT.rise-30*60e3, hi=+sunT.set+30*60e3, step=STEP15, t0=Math.floor(lo/step)*step, cols=Math.ceil((hi-t0)/step), t1=t0+cols*step;
  const lit=t=>Math.max(lo,Math.min(hi-60e3,t)); // score the part-lit first and last columns as fishing light
  const forks=(RIVER.map||{}).forks||[], conf=(RIVER.map||{}).confluence||'Confluence';
  // Left label column: wide enough for the longest short name, at most 40% of the width
  const labs=ACC.map(x=>({x,s:shortName(x)})), maxL=Math.round(W*0.4);
  const L=Math.min(maxL,Math.ceil(Math.max(...labs.map(l=>textW(l.s,FONTB)),...forks.map(f=>textW(f.name,FONTB)),textW(conf,FONTB)))+14);
  const fit=s=>{ if(textW(s,FONTB)<=L-12) return s; while(s.length>3&&textW(s+'…',FONTB)>L-12) s=s.slice(0,-1); return s.trimEnd()+'…'; };
  const R=6, T=20, B=22, w=W-L-R, X=t=>L+(t-t0)/(t1-t0)*w, cw=w/cols;
  // Bands: one per fork above the confluence (Tuckasegee), then the main stem from the dam (or confluence) down
  const bandH=40, gapF=10, gapM=forks.length?24:0, hMain=Math.max(300,Math.min(440,Math.round(W*1.05)));
  const m1=Math.max(...ACC.map(x=>x.mile)), bands=[]; let y=T;
  for(const f of forks){ const rows=5, fctx=forkCtx(CTX,f.fork); bands.push({kind:'fork',f,y,h:bandH,rows,pt:r=>forkPoint(f.fork,(r+0.5)/rows),ctx:fctx}); y+=bandH+gapF; }
  if(forks.length) y+=gapM-gapF;
  const rowsM=Math.max(24,Math.round(hMain/7)), main={kind:'main',y,h:hMain,rows:rowsM,pt:r=>pointAtMile((r+0.5)/rowsM*m1),ctx:CTX}; bands.push(main);
  const Ym=mi=>main.y+mi/m1*main.h, Hh=main.y+main.h+B;
  let g=`<defs><pattern id="mUnc" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="color-mix(in srgb,var(--river) 22%,var(--panel))"/><rect width="2.2" height="6" fill="var(--river)" opacity=".75"/></pattern>`+
    `<pattern id="mUnk" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--line)"/><rect width="1.4" height="6" fill="var(--muted)" opacity=".45"/></pattern></defs>`;
  const cells=[], seen=new Set();
  for(const b of bands){ const rh=b.h/b.rows; g+=`<g data-band="${b.kind==='fork'?b.f.fork:'main'}">`;
    for(let r=0;r<b.rows;r++){ const pt=b.pt(r), ry=b.y+r*rh, row=[]; let run=null;
      for(let c=0;c<cols;c++){ const t=t0+(c+0.5)*step, st=mapWater(b.ctx,pt,t);
        let fill=MAPFILL[st], q=null; if(st==='low'){ let ps=pointScore(b.ctx,pt,t,mode); if(ps.dark){ ps=pointScore(b.ctx,pt,lit(t),mode); if(ps.w.water!=='low') ps={q:QBASE[mode].low}; } q=ps.q; fill=heatL(q); }
        row.push({st,q}); seen.add(st);
        if(run&&run.fill===fill) run.n++; else { if(run) g+=mrect(run); run={c,n:1,fill,st,y:ry,h:rh}; } }
      if(run) g+=mrect(run); cells.push({b,r,y:ry,h:rh,pt,row}); }
    g+='</g>'; }
  function mrect(u){ return `<rect x="${(L+u.c*cw).toFixed(1)}" y="${u.y.toFixed(1)}" width="${(u.n*cw+0.4).toFixed(1)}" height="${(u.h+0.4).toFixed(1)}" fill="${u.fill}" data-s="${u.st}"/>`; }
  // Fork bands: name at the top-left, "→ confluence" underneath; a bar for the confluence above the main stem
  for(const b of bands.filter(b=>b.kind==='fork')){
    g+=`<text x="${L-7}" y="${b.y+11}" text-anchor="end" class="ramp">${esc(b.f.name)}</text><text x="${L-7}" y="${b.y+24}" text-anchor="end">from ${esc(b.f.from)}</text>`;
    }
  // Top of the main stem: the dam, or the confluence on a two-fork river
  const topName=forks.length?conf:(RIVER.dams[0].name);
  let heads=`<text x="${L}" y="${main.y-6}" class="ramp maphead">▼ ${esc(topName)}${forks.length?' (mile 0)':''}</text>`;
  if(forks.length) heads+=`<text x="${L}" y="${T-7}" class="ramp maphead">▼ Forks above the confluence</text>`;
  // Zones in force that day: a strip on the right edge
  for(const z of (RIVER.zones||[])){ if(!zoneOn(z,key)) continue;
    const y1=Ym(z.fromMile), y2=Math.max(Ym(z.toMile),y1+3); g+=`<rect x="${L+w-5}" y="${y1.toFixed(1)}" width="5" height="${(y2-y1).toFixed(1)}" fill="${z.kind==='closed'?'var(--bad)':'#f2c14e'}"/>`; }
  // Access points: a line across at their mile and a label on the left, spread apart where they crowd
  const ys=ACC.map(x=>Ym(x.mile)), ly=ys.map(v=>v+4), minGap=12.5;
  for(let i=1;i<ly.length;i++) ly[i]=Math.max(ly[i],ly[i-1]+minGap);
  for(let i=ly.length-1;i>=0;i--){ const cap=i===ly.length-1?Hh-B+2:ly[i+1]-minGap; if(ly[i]>cap) ly[i]=cap; }
  ACC.forEach((x,i)=>{ const on=x.id===a.id, yy=ys[i];
    g+=`<line x1="${L-3}" x2="${L+w}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="var(--ink)" stroke-width="${on?1.6:0.6}" opacity="${on?0.9:0.35}"/>`;
    if(Math.abs(ly[i]-4-yy)>1.5) g+=`<path d="M${L-5} ${(ly[i]-4).toFixed(1)}L${L-3} ${yy.toFixed(1)}" stroke="var(--muted)" stroke-width=".8" fill="none"/>`;
    g+=`<g class="maplab" data-id="${x.id}" role="button" tabindex="0" aria-label="Pick ${esc(x.name)}"><rect x="0" y="${(ly[i]-11).toFixed(1)}" width="${L-4}" height="${minGap}" fill="transparent"/><text x="${L-7}" y="${ly[i].toFixed(1)}" text-anchor="end" class="${on?'ramp':''}">${esc(fit(labs[i].s))}</text></g>`; });
  // Hours across the bottom (river's zone), labels every 2 h on narrow maps
  const every=w/((t1-t0)/HR)<34?2:1;
  for(let h=0;h<=24;h++){ const t=rTime(key,h*60); if(t<=t0||t>=t1) continue; const x=X(t);
    g+=`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${main.y+main.h}" y2="${main.y+main.h+4}" stroke="var(--muted)"/>`;
    if(h%every===0) g+=`<text x="${x.toFixed(1)}" y="${Hh-6}" text-anchor="middle">${rH(t)}</text>`; }
  if(isToday&&now>t0&&now<t1){ const x=X(now).toFixed(1);
    g+=`<line class="mapNow" data-t="${rT(now)}" x1="${x}" x2="${x}" y1="${T}" y2="${main.y+main.h}" stroke="var(--ink)" stroke-width="1.5"/><text x="${+x+3}" y="${main.y+main.h-4}" style="fill:var(--ink);font-weight:600;paint-order:stroke;stroke:var(--panel);stroke-width:3px">now</text>`; }
  g+=heads;
  g+=`<rect class="mapSel" width="${cw}" height="1" fill="none" stroke="var(--ink)" stroke-width="1.5" style="display:none"/>`;
  svg.setAttribute('viewBox',`0 0 ${W} ${Hh}`); svg.setAttribute('height',Hh); svg.setAttribute('data-day',key); svg.innerHTML=g;
  MAPL={cells,cols,t0,step,L,w,W,Hh,cw,key};
  // Title, caption, legend
  const dayTxt=isToday?'today':key===addDays(today,1)?'tomorrow':rDate(rTime(key,720));
  $('mapTitle').textContent=`Release water on the river ${dayTxt}`;
  const est=RIVER.travel.confidence==='operator'?`Timing is an estimate from ${opName()}’s published arrival table, interpolated by mile between its points, not measured.`:'Timing is a local estimate from published fly-shop and club tables, interpolated by mile between access points, not measured. Water can arrive sooner.';
  $('mapCap').innerHTML=`Each row is a spot on the river, dam at the top; each column is 15 minutes, ${esc(rDate(rTime(key,720)))}, ${rT(lo)} to ${rT(hi)} ${ZL} (30 minutes either side of sunrise and sunset). ${est}${forks.length?' Above the confluence each fork carries only its own dam’s water.':''} Tap a name to pick that access point; tap the map for details.`;
  const sw=(f,t,cls='')=>`<span><i class="${cls}" style="${f?'background:'+f:''}"></i>${t}</span>`;
  const leg=[sw('var(--good)','Low water, good'),sw('var(--warn)','So-so'),sw('var(--bad)','Poor'),sw('var(--river)','Release water: high'),sw(MAPFILL.rising,'Rising or falling')];
  if(seen.has('raised')||RIVER.dams.some(d=>d.raisedOnly)) leg.push(sw(MAPFILL.raised,'Raised (West Fork only)'));
  if(hasLate) leg.push(sw('','Maybe release water: sources disagree','m-unc'));
  leg.push(sw('','Not posted yet','m-unk'));
  for(const z of (RIVER.zones||[])) if(zoneOn(z,key)&&!leg.some(l=>l.includes('>'+esc(z.name)+'<'))) leg.push(sw(z.kind==='closed'?'var(--bad)':'#f2c14e',esc(z.name),'m-zone'));
  $('mapLegend').innerHTML=leg.join('');
  const rg=RIVER.travel.range;
  $('mapNote').innerHTML=rg?`<b>Why the striped band:</b> sources disagree on travel time here. It runs from the earliest published arrival (${rg.early.map(s=>`<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join(', ')}) to the latest (<a href="${esc(rg.late.url)}" target="_blank" rel="noopener">${esc(rg.late.name)}</a>), and the same on the way down. Plan for the earliest.`:'';
  $('mapNote').hidden=!rg; $('mapRead').hidden=true;
}
function mapHover(ev){
  const M=MAPL; if(!M) return; const svg=$('rmap'), box=svg.getBoundingClientRect();
  if(ev.target.closest&&ev.target.closest('.maplab')) return;
  const vx=(ev.clientX-box.left)/box.width*M.W, vy=(ev.clientY-box.top)/box.height*M.Hh;
  if(vx<M.L||vx>M.L+M.w) return;
  const cell=M.cells.find(c=>vy>=c.y&&vy<c.y+c.h); if(!cell) return;
  const c=Math.min(M.cols-1,Math.floor((vx-M.L)/M.cw)), v=cell.row[c], t=M.t0+c*M.step;
  const sel=svg.querySelector('.mapSel'); sel.setAttribute('x',M.L+c*M.cw); sel.setAttribute('y',cell.y); sel.setAttribute('height',cell.h); sel.style.display='';
  let where;
  if(cell.b.kind==='fork') where=`${esc(cell.b.f.name)}, above the confluence`;
  else { const m=cell.pt.mile, near=ACC.reduce((p,q)=>Math.abs(q.mile-m)<Math.abs(p.mile-m)?q:p), d=Math.abs(near.mile-m);
    where=d<0.3?`at ${esc(near.name)}`:`mile ${m.toFixed(1)}, ${d.toFixed(1)} mi ${m>near.mile?'below':'above'} ${esc(near.name)}`; }
  $('mapRead').innerHTML=`<div class="t">${rT(t)}–${rT(t+M.step)} ${ZL}, ${where}</div><div>${MAPSAY[v.st]||v.st}${v.q!=null?` · ${ST.mode==='wade'?'wading':'boat'} score <b>${v.q}</b>`:''}</div>`;
  $('mapRead').hidden=false;
}
function mapPick(ev){ const g=ev.target.closest&&ev.target.closest('.maplab'); if(!g) return false;
  ST.access=g.dataset.id; save(); $('acc').value=ST.access; render(); return true; }

// ---- Best times, per posted day ----
// Every release running at any point on day d, including ones that started earlier or run past midnight
function dayReleases(d){
  const d0=rTime(d), d1=rTime(addDays(d,1));
  return CTX.events.filter(e=>e.on<d1&&e.off>d0).sort((p,q)=>p.on-q.on).map(e=>{
    const early=e.on<=d0, late=e.off>=d1, openHere=e.openEnd&&!late;
    const span=early&&late?'all day':openHere?`${early?'midnight':rH(e.on)}–end not posted`:early?`until ${rH(e.off)}`:late?`from ${rH(e.on)}`:`${rH(e.on)}–${rH(e.off)}`;
    return span+(RIVER.dams.length>1?' '+(e.fork==='both'?'both':e.fork==='west'?'West':'East'):''); });
}
function renderBest(a){
  const k=accessKnown(CTX,a); const now=CTX.now, mode=ST.mode;
  if(!k){ $('best').innerHTML='<p class="status">No schedule loaded, so no best times.</p>'; return; }
  let days=[]; for(let d=rDayKey(now);rTime(d)<k.end;d=addDays(d,1)) days.push(d);
  let best=null; const rows=[];
  for(const d of days){ const {slots,wins}=dayWindowsL(CTX,a,d,mode), today=d===rDayKey(now);
    for(const s of slots) if(s.score!=null&&s.t+30*60e3>now&&(!best||s.score>best.score)) best=s;
    const shown=today?wins.filter(w=>w.end>now):wins;
    const posted=today||k.end>+sunOn(d).rise-30*60e3, dayRel=posted?dayReleases(d):[];
    rows.push(`<div class="day"><div class="d">${today?'Today':rWd(rTime(d,12*60))}<small>${rDate(rTime(d,12*60)).replace(/^\w+, /,'')}</small></div><div>
      <div class="wins">${shown.map(w=>`<span class="win ${w.cls}">${w.cls==='prime'?'★ ':''}${mode==='wade'?'Wade':'Fish'} ${rH(w.start)}–${rH(w.end)}</span>`).join('')||`<span class="win none">${posted?`No good ${mode==='wade'?'wading':'fishing'} time ${today?'left today':'this day'}`:'Schedule not posted yet'}</span>`}</div>
      <div class="strip" aria-hidden="true">${slots.map(s=>`<i style="background:${s.dark||s.unknown?'var(--line)':heatL(s.score)}" class="${now>=s.t&&now<s.t+30*60e3?'s-now':''}"></i>`).join('')}</div>
      <div class="strip rel" aria-hidden="true">${slots.map(s=>`<i class="${s.release?'s-high':''}"></i>`).join('')}</div>
      <div class="meta">Releases (dam): <b>${!posted?'not posted yet':dayRel.length?dayRel.join(', '):'none'}</b></div></div></div>`); }
  const top=best?`<div class="bestTop"><span class="when">${rDayKey(best.t)===rDayKey(now)?'Today':rWd(best.t)} ${rT(best.t)}</span><span class="sc" style="background:${scoreCol(best.score)}">Score ${best.score}</span><button type="button" data-t="${best.t}">See this time</button></div>`:'<p class="status">No daylight hours left before the posted schedule ends.</p>';
  $('bestTitle').textContent=`Best time to ${mode==='wade'?'wade':'fish'} at ${a.name}`;
  $('best').innerHTML=top+`<div class="legend2"><span><i style="background:var(--good)"></i>Good</span><span><i style="background:var(--warn)"></i>So-so</span><span><i style="background:var(--bad)"></i>Poor</span><span><i style="background:var(--river)"></i>Release water here</span></div>`+rows.join('')+
    `<p class="foot">Each bar is a day in half-hour steps, scored for a ${SESSION_H} h session starting then: water level here${(RIVER.gauges||[]).some(g=>g.params.includes('00010'))?', water temperature':''}${(RIVER.gauges||[]).some(g=>g.params.includes('63680'))?', turbidity':''} and time of day. Grey is dark or not yet posted.</p>`;
}

// ---- Posted dam schedule ----
function renderSchedule(){
  const now=CTX.now, out=[];
  for(const p of CTX.per){ const d=p.dam;
    if(p.horizon==null){ out.push(`<p class="status">${esc(d.name)}: <span class="err">no schedule</span>.</p>`); continue; }
    const blocks=(LOADED.find(x=>x.dam===d).data.blocks||[]).map(b=>({s:isoMs(b.start),e:isoMs(b.end),v:b.value,raw:b.raw})).filter(b=>b.e>now-12*HR);
    const days=[...new Set(blocks.map(b=>rDayKey(b.s)))];
    out.push(`<h3 class="sub">${esc(d.name)}</h3>`+days.map(k=>{ const on=blocks.filter(b=>rDayKey(b.s)===k&&b.v>=(d.releaseThreshold??1));
      return `<div class="day"><div class="d">${k===rDayKey(now)?'Today':rWd(rTime(k,720))}<small>${rDate(rTime(k,720)).replace(/^\w+, /,'')}</small></div><div><ul class="blocks">${on.length?on.map(b=>`<li>${rH(b.s)}–${rH(b.e)}${d.valueKind==='generators'?' · '+esc(b.raw)+' gen':''}</li>`).join(''):`<li class="off">No ${d.valueKind==='generators'?'generation':'release'} scheduled</li>`}</ul></div></div>`; }).join('')+
      `<p class="foot">${lastCheckedL(Date.parse(LOADED.find(x=>x.dam===d).data.updated))} · posted through ${rDT(p.horizon-1)} ${ZL} · <a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener">${esc(d.operator)} source</a> · <span class="mono">${esc(d.phone)}</span></p>`); }
  $('sched').innerHTML=out.join('');
}

// ---- Chart: dam discharge (measured) and gauge flow, 48 h back to 24 h ahead, release blocks shaded ----
function renderChart(){
  const now=CTX.now, W=640, H=220, L=44, Rr=12, Tp=12, B=24, w=W-L-Rr, h=H-Tp-B, t0=now-48*HR, t1=now+24*HR, x=t=>L+(t-t0)/(t1-t0)*w;
  const lines=[];
  for(const p of CTX.per) if(p.observed&&p.observed.length) lines.push({pts:p.observed.map(o=>({t:o.e,v:o.cfs})),col:'var(--dam)',lab:`${p.dam.name} discharge (TVA, hourly)`});
  for(const g of RIVER.gauges||[]){ const a=CTX.gauges[g.site+':00060']; if(a&&a.length) lines.push({pts:a,col:lines.length?'var(--river)':'var(--river)',lab:`${g.name} flow (USGS)`,dash:lines.filter(l=>l.col==='var(--river)').length?'4 3':''}); }
  const vals=lines.flatMap(l=>l.pts.filter(p=>p.t>=t0).map(p=>p.v)), vMax=Math.max(500,...vals)*1.1, y=v=>Tp+h-v/vMax*h;
  let g='';
  for(const e of CTX.events){ const a=Math.max(e.on,t0), b=Math.min(e.off,t1); if(b>a) g+=`<rect x="${x(a).toFixed(1)}" y="${Tp}" width="${(x(b)-x(a)).toFixed(1)}" height="${h}" fill="var(--river-soft)"/>`; }
  const step=vMax>8000?2000:vMax>4000?1000:vMax>1500?500:250;
  for(let v=0;v<=vMax;v+=step) g+=`<line x1="${L}" x2="${L+w}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${v>=1000?(v/1000)+'k':v}</text>`;
  for(let k=rDayKey(t0);rTime(k)<t1;k=addDays(k,1)){ const t=rTime(k); if(t>t0) g+=`<line x1="${x(t)}" x2="${x(t)}" y1="${Tp}" y2="${Tp+h}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${x(t)+3}" y="${H-8}">${rWd(t+HR)}</text>`; }
  g+=`<line x1="${x(now)}" x2="${x(now)}" y1="${Tp}" y2="${Tp+h}" stroke="var(--ink)" stroke-width="1.2"/><text x="${x(now)-4}" y="${Tp+10}" text-anchor="end" style="fill:var(--ink)">now</text>`;
  for(const l of lines){ const d=l.pts.filter(p=>p.t>=t0&&p.t<=t1).map((p,i)=>(i?'L':'M')+x(p.t).toFixed(1)+' '+y(p.v).toFixed(1)).join(''); if(d) g+=`<path d="${d}" fill="none" stroke="${l.col}" stroke-width="2"${l.dash?` stroke-dasharray="${l.dash}"`:''}/>`; }
  g+=`<text x="${L}" y="${Tp-2}">cfs</text>`;
  $('chart').innerHTML=g;
  $('chartLegend').innerHTML=lines.map(l=>`<span><i style="background:${l.col}"></i>${esc(l.lab)}</span>`).join('')+`<span><i style="background:var(--river-soft)"></i>Release at the dam (shaded)</span>`;
  $('chartPanel').hidden=false;
}

// ---- Access points ----
function renderAccess(a){
  const key=rDayKey(FISH||CTX.now), conf=RIVER.travel.confidence;
  const arrTxt=x=>{ const v=x.arrive; if(typeof v==='number') return v<0.1?'right away':'+'+hrs(v); return ['west','east','both'].filter(k=>v[k]!=null).map(k=>`${k==='both'?'both':k==='west'?'W':'E'} +${hrs(v[k])}`).join('<br>'); };
  const TYPE={ramp:'Ramp',wade:'Wade',both:'Ramp + wade'};
  $('accList').innerHTML=`<thead><tr><th>Access</th><th>Mile</th><th>Water arrives</th></tr></thead><tbody>`+ACC.map(x=>{
    const zs=zonesAt(x,key).filter(z=>z.active).map(z=>`<span class="badge ${z.kind==='closed'?'closed':'special'}">${esc(z.name)}</span>`).join('');
    return `<tr data-id="${x.id}" class="${x.id===a.id?'sel':''}"><td><b>${esc(x.name)}</b><br><span class="badge ${x.wade==='common'?'wade-common':x.wade==='limited'?'wade-limited':'wade-not'}">${TYPE[x.type]||x.type}</span>${zs} <a href="https://www.openstreetmap.org/?mlat=${x.lat}&mlon=${x.lon}#map=16/${x.lat}/${x.lon}" target="_blank" rel="noopener">map</a>${x.verified===false?' <span class="approx">location approximate</span>':''}</td><td class="num">${x.mile}</td><td class="num">${arrTxt(x)}</td></tr>`; }).join('')+'</tbody>';
  $('accNote').innerHTML=`Arrival is hours after the release starts at the dam${RIVER.dams.length>1?' (W = West Fork only, E = East Fork only)':''}. ${esc(RIVER.travel.summary)} Sources: ${RIVER.travel.sources.map(s=>`<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join(', ')}.${conf==='operator'?'':' <span class="badge est">Local estimate</span>'}`;
}

function renderFoot(){
  const d=RIVER.dams;
  $('foot').innerHTML=`<b>Regulations.</b> ${esc(RIVER.regs.summary)} <a href="${esc(RIVER.regs.url)}" target="_blank" rel="noopener">${esc(RIVER.regs.agency)} rules</a>.<br>`+
    (RIVER.notes||[]).map(esc).join(' ')+`<br>Release schedules: ${d.map(x=>`<a href="${esc(x.sourceUrl)}" target="_blank" rel="noopener">${esc(x.operator)} (${esc(x.name)})</a>, phone <span class="mono">${esc(x.phone)}</span>`).filter((v,i,s)=>s.indexOf(v)===i).join('; ')}. `+
    ((RIVER.gauges||[]).length?`Gauges: ${(RIVER.gauges||[]).map(g=>`<a href="https://waterdata.usgs.gov/monitoring-location/${g.site}/" target="_blank" rel="noopener">USGS ${g.site} ${esc(g.name)}</a>`).join(', ')}. `:'No USGS gauge on this water. ')+
    `Operators can change releases without notice. Check before you go.<br><span id="updated">Updated ${rDT(CTX.now)} ${ZL}</span>`;
}

function render(){
  if(!LOADED) return;
  CTX=buildRiverCtx(RIVER,LOADED,GAUGES,Date.now());
  const a=access();
  renderBanners(); syncWhen(a); renderVerdict(a); renderTiles(a); renderTimeline(a); renderMap(a); renderBest(a); renderSchedule(); renderChart(); renderAccess(a); renderFoot();
}
// The schedule files are small and local: show them first, then add the USGS gauges when they answer
let lastLoad=0;
async function loadAll(){
  lastLoad=Date.now();
  const g=loadGauges(RIVER);
  LOADED=await Promise.all(RIVER.dams.map(d=>loadDam(d,BASE))); render();
  if((RIVER.gauges||[]).length){ GAUGES=await g; render(); }
}
controls();
loadAll();
document.addEventListener('visibilitychange',()=>{ if(!document.hidden&&Date.now()-lastLoad>2*60e3) loadAll(); });
setInterval(()=>{ if(!document.hidden) loadAll(); },10*60e3);

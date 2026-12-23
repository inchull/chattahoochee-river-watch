// Hooch Watch 'full' model (Chattahoochee): release timing, turbidity, flow routing and trip scoring.
// Every river-specific number comes from window.RIVER (rivers/<slug>.json), loaded before this script.
const LAT=RIVER.lat, LON=RIVER.lon;
// Turbidity bands for trout fishing (FNU): one definition used by scores, tiles, notes and the map
const TURB_BANDS=RIVER.turbBands.map(b=>({...b,max:b.max==null?Infinity:b.max}));
const turbBand=v=>TURB_BANDS.find(b=>v<b.max);
const SITES=RIVER.sites;
// USGS rain gauges along the reach (basin average): Medlock, Suwanee Cr, Crooked Cr, Big Cr, Morgan Falls, Powers Ferry
const RAIN_SITES=RIVER.rainSites;
const H=3600e3;
// Timing measured from 41 releases (medians)
const T=RIVER.timing;
const RELEASE_ON=RIVER.releaseOn, RELEASE_OFF=RIVER.releaseOff;
function analyzeRelease(dam){
  // Walk dam outflow to find most recent on/off transitions
  let on=null, off=null, inRel=false, events=[];
  for(const {t,v} of dam){
    if(!inRel && v>RELEASE_ON){inRel=true;on=t;off=null}
    else if(inRel && v<RELEASE_OFF){inRel=false;off=t;events.push({on,off})}
  }
  if(inRel) events.push({on,off:null});
  return events;
}
// USGS gauges with water level along the river (river km below the dam)
const GAUGES=RIVER.gauges;
const nearestGauge=L=>GAUGES.filter(g=>g.pool===L.pool).reduce((a,b)=>Math.abs(b.km-L.km)<Math.abs(a.km-L.km)?b:a);
function simulateDrift(from,to,T,ctx){
  const sunT=sun(new Date(T)), step=5*60e3, pts=[]; let km=from.km, t=T, sum=0, n=0, hi=0, prev=null, hit=null, dark=false, muddy=false, ecHi=false;
  while(km<to.km && t<T+96*H){
    const r=fishQ(t,km,ctx,sun(new Date(t))), s=r&&r.s;
    pts.push({t,km});
    if(r){ if(r.dark) dark=true; else { sum+=r.q; n++; } } // hours outside legal fishing time don't lower the score
    if(s){ const isHi=s.water==='high'||s.water==='caution'; if(isHi) hi++; if(isHi&&prev===false&&!hit) hit={t,km}; prev=isHi;
      if(s.turb!=null&&s.turb>=10) muddy=true; if(s.ec!=null&&s.ec>=235) ecHi=true; }
    km+=driftKmh(km,s?s.water:null)*step/H; t+=step;
  }
  pts.push({t,km:Math.min(km,to.km)});
  return {pts,end:t,hours:(t-T)/H,score:n?Math.round(sum/n):null,hiShare:n?hi/n:0,hit,dark,muddy,ecHi,done:km>=to.km};
}
const MONTHS=RIVER.months;
// ---------- Fishing windows ----------
let LAST=null, SCHED=null, MF=null, DRIFT_LAST=null, LIVE_TL=null;
const SLOT=30*60e3;
// Release effect at Medlock (measured, 36 clean releases): too high to wade from on+5h until off+12h; settled by off+15h
const M=RIVER.relEffect;
// Morgan Falls turbine units in effect at time t (Eastern), from Georgia Power's tentative schedule; null if unknown
function mfUnits(t){
  if(!MF||!MF.schedule) return null; let best=null;
  for(const [day,hrs] of Object.entries(MF.schedule)) for(const [hm,u] of Object.entries(hrs)){
    const [y,m,d]=day.split('-').map(Number), [hh,mm]=hm.split(':').map(Number), ts=+new Date(y,m-1,d,hh,mm);
    if(ts<=t && (!best||ts>best.ts)) best={ts,u};
  }
  return best && t-best.ts<36*H ? best.u : null;
}
// Projected shutoff for a release the dam gauge shows as still running: the matching Corps schedule block's
// length, counted from the measured start (the gauge lags the schedule's hour marks), never earlier than the block's end.
function projOff(on){
  const x=schedReleases().find(x=>+x.on<=+on+2*H && +x.off>+on-H); if(!x) return null;
  return new Date(Math.max(+x.off, +on+(x.off-x.on)));
}
// End of a release: measured, else projected from the Corps schedule, else a typical 2.5 h
const relOff=r=>r.off?new Date(r.off):(projOff(r.on)||new Date(+r.on+2.5*H));
function schedReleases(){
  // Contiguous hours at >= 20 MW are a release (minimum flow runs 4-7 MW)
  const out=[]; if(!SCHED) return out;
  for(const [day,hrs] of Object.entries(SCHED.days)){
    const [y,m,d]=day.split('-').map(Number); let cur=null;
    for(const {hour,mw} of [...hrs].sort((a,b)=>a.hour-b.hour)){
      const t=new Date(y,m-1,d,hour);
      if(mw>=M.mwRelease){ if(cur&&+cur.off===+t){cur.off=new Date(+t+H);cur.mw=Math.max(cur.mw,mw)} else {cur={on:t,off:new Date(+t+H),mw,src:'sched'};out.push(cur)} }
    }
  }
  return out;
}

// ---- Release timing along the river ----
// Measured medians from ~45 releases (Sept–Nov 2026) at four USGS gauges, by river km below the dam.
// rise: h after dam opens until water starts rising; peak: h after dam opens; wade: h after dam shuts off until
// stage is within 0.8 ft of base; settle: h after shut-off until within 0.3 ft; ft: typical rise in feet.
const PROFILE=RIVER.profile;
// ---- Release size: how release length changes the rise, the recession and the stain ----
// Measured at Medlock from 300 dry releases (Nov 2023 to Nov 2026, USGS 15-min data). Times are hours after the dam
// shuts off. wade: within 0.8 ft of the pre-release level; settle: within 0.3 ft; fnu: added turbidity at its peak;
// clear: turbidity back within 1 FNU of the pre-release level. PROFILE above matches a typical 2-3 h release.
// fnu/clear are for Dec-Aug; fnuF/clearF for fall (Sep-Nov).
// Fall (Sep-Nov) releases stain about twice as much and clear 3-6 h later, so fall gets its own fnu/clear.
const REL_FIT=RIVER.relFit;
// Outside fall: winter releases stain least. Two turbines stain about 1.6x one.
const TURB_SEASON=RIVER.turbSeason;
const RSZ=new WeakMap();
function relSize(r){
  if(RSZ.has(r)) return RSZ.get(r);
  const on=+r.on, off=+relOff(r), d=Math.max(0.5,(off-on)/H), F=REL_FIT;
  let a=F[0], b=F[0], f=0;
  if(d>=F[F.length-1].d){a=b=F[F.length-1]} else if(d>F[0].d){ const i=F.findIndex(x=>x.d>=d); a=F[i-1]; b=F[i]; f=(d-a.d)/(b.d-a.d); }
  const L=k=>a[k]+(b[k]-a[k])*f;
  // Turbines: Corps megawatts if scheduled, else the dam gauge's peak flow (one unit is about 5,000 cfs / 60 MW)
  let two=null;
  if(r.mw) two=r.mw>=90;
  else if(typeof LAST!=='undefined'&&LAST){ const dam=(LAST.S[SITES.dam+':00060']||[]).filter(x=>+x.t>=on&&+x.t<=off+0.5*H); if(dam.length) two=Math.max(...dam.map(x=>x.v))>=7000; }
  const mo=new Date(on).getMonth(), fall=[8,9,10].includes(mo);
  const o={d, ft:L('ft'), wadeK:L('wade')/11.8*(fall?1.07:1), settleK:L('settle')/15.0*(fall?1.07:1),
    fnu:(fall?L('fnuF'):L('fnu')*TURB_SEASON[mo])*(two===true?1.6:two===false?0.9:1), clear:fall?L('clearF'):L('clear'), two};
  RSZ.set(r,o); return o;
}
// Release timing at km for release r, scaled by its size
function relProf(km,r){
  const p=prof(km); if(!r||km>=59) return p;
  const z=relSize(r); p.wade*=z.wadeK; p.settle*=z.settleK; p.ft*=z.ft/2.1; return p;
}
// Turbidity a release adds at km and time t (FNU). Stain arrives about an hour after the rise, peaks with the
// stage, then fades until it's back within 1 FNU.
function relTurb(r,km,t,water){
  const z=relSize(r), p=relProf(km,r), on=+r.on, off=+relOff(r), A=z.fnu;
  const t0=on+(p.rise+1)*H, tp=Math.max(on+p.peak*H,t0+0.5*H), tc=Math.max(off+z.clear*(prof(km).settle/15)*H,tp+H);
  let a=0;
  if(t>t0&&t<=tp) a=A*(t-t0)/(tp-t0); else if(t>tp&&t<tc) a=A*(tc-t)/(tc-tp);
  return a;
}
function prof(km){
  const P=PROFILE; if(km<=P[0].km) return {...P[0]}; if(km>=P[P.length-1].km) return {...P[P.length-1]};
  const i=P.findIndex(p=>p.km>=km), a=P[i-1], b=P[i], f=(km-a.km)/(b.km-a.km), o={km};
  for(const k of ['rise','peak','wade','settle','ft']) o[k]=a[k]+(b[k]-a[k])*f;
  return o;
}
// River km below the dam. Ramp spacing follows the published NPS river-trip section lengths
// (npplan.com river trips by section); the dam comes from the USGS NHDPlus flowline.
// The Buford Dam ramp and the Bowmans Island ramp are the same ramp.
// ramp: 'trailer' = boat ramp for trailered boats; 'hand' = canoe/kayak, carry in; 'check' = status unconfirmed.
// pool: Morgan Falls Dam splits the river; you can't drift or motor between 'upper' and 'lower'.
const LAUNCHES=RIVER.launches;
const SHORT=RIVER.short;
// Delayed harvest: Sope Creek to US 41, Nov 1 - May 14
const DH=RIVER.delayedHarvest;
const inDH=d=>{const m=d.getMonth(), day=d.getDate(); return m>=10 || m<=3 || (m===4&&day<=14)};
const END_KM=LAUNCHES[LAUNCHES.length-1].km;
// Drift-only trips (no motor) end at the next ramp downstream
const nextRamp=L=>{const n=LAUNCHES[LAUNCHES.indexOf(L)+1]; return n&&n.pool===L.pool?n:null};
const poolOf=L=>LAUNCHES.filter(x=>x.pool===L.pool);
// Drift speed, km/h. Checked against how fast the release front itself travels between gauges
// (about 3.9 km/h Medlock to Roswell, 5.3 km/h McGinnis to Medlock); the water under a boat moves
// roughly 1/1.5 as fast as that front. Low water about 1 mph, release water about 1.8 mph.
const DRIFT_KMH=RIVER.driftKmh;
// The current isn't the same everywhere, so drift speed is scaled by stretch:
//  - dam to McGinnis Ferry: steeper, shoaly; releases cross it at 6-8 km/h. Calibrated to an
//    actual fishing drift, dam to McGinnis in about 6 h; set slightly slower (about 6.5 h) to err long.
//  - McGinnis to Island Ford: the slow middle river (the base speeds above).
//  - Island Ford to Morgan Falls Dam: Bull Sluice Lake backs up the water, so slower still.
//  - below Morgan Falls Dam: brisker, Class I shoals (published: dam to Paces Mill about 2.5-3 h paddling).
function driftKmh(km,water){
  const D=RIVER.driftStretch, i=D.breaks.findIndex(b=>km<b), f=D.factors[i<0?D.factors.length-1:i];
  return DRIFT_KMH[water||'low']*f;
}
const MED_KM=RIVER.refGaugeKm;
// Net upstream speed over ground, against the current. A small prop boat (6 hp) gets about halfway from Medlock
// to Abbotts in 45 min in normal water (about 2.7 mph), slower against release water. Jet boats run about 20 mph.
const MOTOR_KMH=RIVER.motorKmh;
const motorKmh=(water)=>{const m=MOTOR_KMH[TRIP.boat==='jet'?'jet':'prop']; return m[water]||m.low;};
let CUR_CTX=null;
const launch=()=>LAUNCHES.find(l=>l.id===TRIP.launch)||LAUNCHES.find(l=>l.id==='medlock');

// ---- Rain stain (measured rain only) ----
// From 149 storms, Nov 2023 - Nov 2026 (research/rain): stain added above clean water, hours from the start of
// the rain to the peak, and half-life after the peak, at each river turbidity gauge, by basin rain in inches.
const RAIN_IN=RIVER.rainIn;
const TURB_GAUGES=RIVER.turbGauges;
function rainInterp(arr,inch){
  if(inch<=RAIN_IN[0]) return arr[0]*Math.max(0.3,inch/RAIN_IN[0]);
  for(let i=1;i<RAIN_IN.length;i++) if(inch<=RAIN_IN[i]){ const f=(inch-RAIN_IN[i-1])/(RAIN_IN[i]-RAIN_IN[i-1]); return arr[i-1]+(arr[i]-arr[i-1])*f; }
  return arr[arr.length-1];
}
// Basin-average rain by hour, grouped into storms split by 12 dry hours. Storms of 0.2 in or more in the last 4 days.
function rainEvents(S,now){
  const t0=+now-5*86400e3, hrs=new Map();
  for(const site of RAIN_SITES){ const per=new Map();
    for(const p of (S[site+':00045']||[])) if(+p.t>t0){ const h=Math.floor(+p.t/H); per.set(h,(per.get(h)||0)+p.v); }
    for(const [h,v] of per){ const o=hrs.get(h)||{s:0,n:0}; o.s+=v; o.n++; hrs.set(h,o); } }
  const keys=[...hrs.keys()].sort((a,b)=>a-b); if(!keys.length) return [];
  const ev=[]; let cur=null, dry=0;
  for(let h=keys[0];h<=keys[keys.length-1];h++){ const o=hrs.get(h), r=o?o.s/o.n:0;
    if(r>=0.01){ if(!cur) cur={start:h*H,end:h*H+H,inch:0}; cur.end=h*H+H; cur.inch+=r; dry=0; }
    else if(cur && ++dry>=12){ ev.push(cur); cur=null; dry=0; } }
  if(cur) ev.push(cur);
  return ev.filter(e=>e.inch>=0.2 && e.end>+now-96*H).map(e=>({...e,inch:Math.round(e.inch*100)/100}));
}
// Each gauge: clean-water level (15th percentile of 14 days), and the stain it measures now beyond clean water and
// beyond what the release model explains. With rain in the last 4 days that leftover is rain stain: it rises to
// the storm's typical peak (if the peak hasn't passed) and then fades at the rain half-life. Without rain it is
// leftover release stain and fades with a 4 h half-life (Medlock, release-only nights Dec 2026: 2-4 h).
// Clean-water level: the river clears overnight between releases, so use the low end of the daily lows
// (20th percentile of the last 14 days' minimums). A plain percentile of all readings counts stained
// release afternoons and storm days and reads about 1 FNU high.
// scripts/snapshot_usgs.py works this out daily from 14 days (data/baselines.json) so phones only load 5 days of
// readings; the function below covers for that file with whatever is loaded.
let LOWS=null;
const lowOf=(kind,site)=>LOWS&&LOWS.at<=Date.now()&&LOWS.at>Date.now()-5*86400e3?LOWS[kind]?.[site]??null:null;
function cleanTurb(pts,fallback){
  const lo=new Map(), n=new Map();
  for(const p of pts){ const k=dayKey(new Date(p.t)); lo.set(k,Math.min(lo.get(k)??Infinity,p.v)); n.set(k,(n.get(k)||0)+1); }
  const mins=[...lo].filter(([k])=>n.get(k)>=24).map(([,v])=>v);
  return mins.length>=3?pct(mins,0.2):pts.length?pct(pts.map(p=>p.v),0.15):fallback;
}
function gaugeStates(S,rel,now,rain){
  const out=[];
  for(const g of TURB_GAUGES){
    const a=S[g.site+':63680']||[], last=a[a.length-1]; if(!last||+now-+last.t>3*H) continue;
    const wk=a.filter(p=>+p.t>+now-14*86400e3), clean=lowOf('clean',g.site)??cleanTurb(wk,last.v);
    let modeled=0; if(g.pool==='upper') for(const r of rel) if(+last.t>+r.on && +last.t<+relOff(r)+30*H) modeled+=relTurb(r,g.km,+last.t,'');
    const resid=Math.max(0,last.v-clean-modeled), T0=+last.t;
    const st=rain.length?rain[rain.length-1]:null;
    let at;
    if(st){
      const big=rain.reduce((m,e)=>Math.max(m,e.inch),0), hl=rainInterp(g.hl,big)*H;
      const peakT=st.start+rainInterp(g.lag,st.inch)*H, A=Math.max(resid,rainInterp(g.add,st.inch));
      at=t=> T0<peakT ? (t<peakT ? resid+(A-resid)*(t-T0)/(peakT-T0) : A*Math.pow(0.5,(t-peakT)/hl))
                      : resid*Math.pow(0.5,(t-T0)/hl);
    } else at=t=>resid*Math.pow(0.5,(t-T0)/(4*H));
    out.push({...g,clean,resid,v:last.v,T0,at:t=>t<=T0?resid:at(t)});
  }
  return out;
}
// Blend the two gauges in the same pool that bracket river km `km`
function gaugeBlend(km,gs,f){
  const pool=km>=59?'lower':'upper', g=gs.filter(x=>x.pool===pool); if(!g.length) return null;
  if(g.length===1) return f(g[0]);
  const [a,b]=g; if(km<=a.km) return f(a); if(km>=b.km) return f(b);
  const w=(km-a.km)/(b.km-a.km), fa=f(a), fb=f(b);
  return fa==null?fb:fb==null?fa:fa*(1-w)+fb*w;
}
// Measured turbidity at km for a past time: blend the bracketing gauges (the downstream one read at tq, when the
// water passing km reaches it)
function measuredTurb(km,t,tq,S){
  const pool=km>=59?'lower':'upper', g=TURB_GAUGES.filter(x=>x.pool===pool);
  const [a,b]=g, va=valAt(S[a.site+':63680']||[],Math.min(t,Date.now())), vb=valAt(S[b.site+':63680']||[],tq);
  if(km>=b.km||va==null) return vb; if(km<=a.km||vb==null) return va;
  const w=(km-a.km)/(b.km-a.km); return Math.round((va*(1-w)+vb*w)*10)/10;
}

function stateAt(km,t,ctx){
  // Water at river km `km` at time t: {water, turb, ec, tf}
  const {S,base,now,rel}=ctx, p=prof(km); let water='low', fallF=null;
  const st=S[SITES.med+':00065']||[], lower=km>=59, atl=S[SITES.atl+':00065']||[];
  if(Math.abs(km-MED_KM)<0.5 && t<=+now){
    const v=valAt(st,t); if(v==null) return null;
    water = v<=base+0.3?'low': v<=base+0.8?'falling':'high'; if(water==='falling') fallF=(base+0.8-v)/0.5;
  } else if(lower && t<=+now && ctx.baseAtl!=null){
    // Below Morgan Falls Dam: use what the Atlanta gauge actually measured (Morgan Falls re-times releases)
    const v=valAt(atl,t+(PROFILE[PROFILE.length-1].rise-p.rise)*H) ?? valAt(atl,t); if(v==null) return null;
    water = v<=ctx.baseAtl+0.25?'low': v<=ctx.baseAtl+0.5?'falling':'high';
  } else if(lower && t>+now && mfUnits(t-(km-59.1)*0.18*H)!=null){
    // Below Morgan Falls, future hours follow Georgia Power's turbine schedule (about 0.18 h per km to travel down)
    const u=mfUnits(t-(km-59.1)*0.18*H); water=u>=2?'high':u===1?'falling':'low';
  } else {
    for(const r of rel){
      const on=+r.on, off=+relOff(r), q=relProf(km,r);
      if(t>=on+(q.rise+0.5)*H && t<off+Math.max(q.wade,0.25)*H){water='high';break}
      if(t>=on+q.rise*H && t<on+(q.rise+0.5)*H) water='caution';
      else if(water==='low' && t>=off+q.wade*H && t<off+q.settle*H){ water='falling'; fallF=(t-off-q.wade*H)/((q.settle-q.wade)*H); }
    }
  }
  // Clarity, E. coli and temperature are only measured at Medlock. Upstream, the same water reaches
  // Medlock later, so read Medlock at t + (Medlock lag - local lag).
  // Below Morgan Falls, clarity, E. coli and temperature come from the Atlanta gauge instead.
  const gauge=lower?SITES.atl:SITES.med, ref=lower?PROFILE[PROFILE.length-1]:PROFILE[3];
  const tq=Math.min(+now, t+(ref.rise-p.rise)*H);
  const pick=k=>{const a=S[gauge+':'+k]||[];return tq<+now?valAt(a,tq):(a.length?a[a.length-1].v:null)};
  const tc=pick('00010');
  let turb=pick('63680'), ec=pick('99407');
  const GS=ctx.gauges&&ctx.gauges.length?ctx.gauges:null;
  if(GS && t<=+now){ const m=measuredTurb(km,t,tq,S); if(m!=null) turb=m; }
  // Forecast hours: release water scours the bed. Measured at Medlock, turbidity rises from about 3 to 9-15 FNU
  // and the E. coli estimate (derived from turbidity) rises about 60%. Past hours use what was actually measured.
  // Future low-water hours: use the river's typical clear-water reading from the last 2 days
  // (25th percentile), not whatever a passing release is doing right now.
  if(tq>=+now && t>+now && (water==='low'||!lower)){
    const base=k=>{const a=(S[gauge+':'+k]||[]).filter(p=>+p.t>+now-48*H).map(p=>p.v); return a.length?pct(a,0.25):null};
    const bt=base('63680'), be=base('99407'); if(bt!=null) turb=bt; if(be!=null) ec=be;
    const cl=GS?gaugeBlend(km,GS,g=>g.clean):null; if(cl!=null) turb=cl;
  }
  // Above Morgan Falls: add each release's modeled stain (size, turbines, season) on top of the clear-water level
  if(tq>=+now && t>+now && !lower){
    let add=0; for(const r of rel) if(t>+r.on && t<+relOff(r)+30*H) add+=relTurb(r,km,t,water);
    // The leftover stain measured at Medlock is release water moving downstream: upstream spots cleared that much
    // earlier, downstream spots get it later. Shift its age by the difference in settle time from Medlock.
    const rs=GS?gaugeBlend(km,GS,g=>g.at(t)):null;
    if(rs!=null) add+=rs;
    else if(ctx.turbResid){ const age=t-(ctx.residT||+now)+(prof(MED_KM).settle-prof(km).settle)*H;
      add+=age<0?ctx.turbResid:ctx.turbResid*Math.pow(0.5,age/(4*H)); }
    if(turb!=null) turb=Math.round((turb+add)*10)/10;
    if(ec!=null) ec=Math.round(ec*(1+0.075*add));
  }
  if(tq>=+now && t>+now && lower && GS){
    // Below Morgan Falls: leftover stain at Powers Ferry / Atlanta (rain or otherwise) fades the same way
    const rs=gaugeBlend(km,GS,g=>g.at(t)), cl=gaugeBlend(km,GS,g=>g.clean);
    if(rs!=null&&cl!=null){ turb=Math.round((cl+rs)*10)/10; if(ec!=null&&water==='low') ec=Math.round(ec*(1+0.075*rs)); }
  }
  if(tq>=+now && t>+now && water!=='low' && lower){
    // Below Morgan Falls (Georgia Power turbine schedule): high water stains most, partly raised water less
    const hi=water==='high';
    if(turb!=null) turb=Math.round((turb+(hi?8:4))*10)/10;
    if(ec!=null) ec=Math.round(ec*(hi?1.6:1.3));
  }
  return {water,turb,ec,tf:tc==null?null:tc*9/5+32,fallF};
}
// Backward-compatible wrapper: conditions at the selected launch point
function slotState(t,ctx){return stateAt(launch().km,t,ctx)}

// ---- Flow (cfs) at any river km and time ----
// Above Morgan Falls, flow is measured at four USGS gauges. Between readings and into the future, each gauge
// follows the dam: k[h] is the share of a change in dam outflow that reaches the gauge h hours later. Fitted
// from hourly data Nov 2025 to Nov 2026 (dry hours only). A release flattens a lot on the way down: a 2.5 h,
// +4,700 cfs release adds only about +1,300 cfs at Medlock. Backtested 6 to 24 h ahead, projections
// were within 5-13% (median) of what the gauges then measured.
// Projections start from each gauge's latest reading, so tributary flow and leftover rain water carry forward.
const Q_GAUGES=RIVER.qGauges;
// Corps megawatts to dam outflow, fitted from Nov 2026 schedule vs dam gauge (42 MW = 4,370 cfs, 61 MW = 5,750 cfs)
const mwCfs=mw=>RIVER.mwCfs.a+RIVER.mwCfs.b*mw;
const fmtQ=(v,est)=>v==null?'–':(est?Math.round(v/10)*10:Math.round(v)).toLocaleString();
function qSetup(ctx){
  if(ctx.q) return ctx.q;
  const S=ctx.S, now=+ctx.now, damA=S[SITES.dam+':00060']||[];
  const low=damA.filter(p=>+p.t>now-48*H&&p.v<RELEASE_OFF).map(p=>p.v);
  const Q={cache:new Map(), damBase:low.length?pct(low,0.5):640, damA, damLast:last(damA), gauges:{}};
  ctx.q=Q;
  for(const g of Q_GAUGES){
    const a=S[g.site+':00060']||[], l=last(a); const o={g,a,last:l};
    if(l&&g.k){ const r0=qRouted(g,+l.t,ctx); o.anchor=r0==null?null:l.v-r0; o.floor=Math.min(...a.filter(p=>+p.t>now-7*86400e3).map(p=>p.v))*0.9; }
    Q.gauges[g.site]=o;
  }
  // Morgan Falls: flow per turbine unit from the latest reading and the schedule in effect then
  const mf=Q.gauges[SITES.mfd];
  if(mf.last){ const u=mfUnits(+mf.last.t); mf.perUnit=u>0?mf.last.v/u:null;
    mf.floor=Math.min(...mf.a.filter(p=>+p.t>now-48*H).map(p=>p.v)); }
  // Tributaries between Morgan Falls and Atlanta: median gap over 2 days (Atlanta lags about 3 h)
  const at=Q.gauges[SITES.atl];
  if(at.last&&mf.last){ const gaps=at.a.filter(p=>+p.t>now-48*H).map(p=>{const m=valAt(mf.a,+p.t-3*H); return m==null?null:p.v-m}).filter(x=>x!=null);
    at.gain=gaps.length?Math.max(0,pct(gaps,0.5)):0; }
  return Q;
}
// Dam outflow at t: measured, else the release (Corps megawatts, or the current measured flow) or the dam's low flow
function damQ(t,ctx){
  const Q=ctx.q, l=Q.damLast;
  if(l&&t<=+l.t){ const v=valAt(Q.damA,t,2*H); if(v!=null) return v; }
  for(const r of ctx.rel){ if(t>=+r.on&&t<+relOff(r)){
    if(r.mw) return mwCfs(r.mw);
    if(l&&+l.t>=+r.on&&l.v>=RELEASE_ON) return l.v;
    return mwCfs(60); } }
  return Q.damBase;
}
function qRouted(g,t,ctx){ let s=0; for(let h=0;h<g.k.length;h++) if(g.k[h]) s+=g.k[h]*damQ(t-h*H,ctx); return s; }
// Flow at a gauge at t: {v, est}
function gaugeQ(site,t,ctx){
  const Q=qSetup(ctx), key=site+'|'+Math.round(t/(15*60e3)); if(Q.cache.has(key)) return Q.cache.get(key);
  const o=Q.gauges[site], g=o.g; let out=null;
  if(o.last&&t<=+o.last.t){ const v=valAt(o.a,t,2*H); if(v!=null) out={v,est:false}; }
  if(!out&&o.last){
    if(g.k){ if(o.anchor!=null) out={v:Math.max(o.floor||0,o.anchor+qRouted(g,t,ctx)),est:true}; }
    else if(site===SITES.mfd){ const u=mfUnits(t); out={v:u!=null&&o.perUnit?Math.max(o.floor,u*o.perUnit):o.last.v,est:true}; }
    else if(site===SITES.atl){ const m=gaugeQ(SITES.mfd,t-3*H,ctx); out=m?{v:m.v+(o.gain||0),est:true}:{v:o.last.v,est:true}; }
  }
  Q.cache.set(key,out); return out;
}
// Flow at river km at t, blended from the gauges on either side in the same pool: {v, est}
function flowAt(km,t,ctx){
  if(!ctx||!ctx.S) return null;
  const pool=km>=59?'lower':'upper', G=Q_GAUGES.filter(g=>g.pool===pool);
  if(km<=G[0].km) return gaugeQ(G[0].site,t,ctx);
  const lastG=G[G.length-1];
  if(km>=lastG.km){ // below Roswell (above Morgan Falls) or below Atlanta: same water, a little later
    return gaugeQ(lastG.site,t-Math.max(0,prof(km).rise-prof(lastG.km).rise)*H,ctx); }
  const i=G.findIndex(g=>g.km>=km), a=G[i-1], b=G[i], f=(km-a.km)/(b.km-a.km);
  const qa=gaugeQ(a.site,t,ctx), qb=gaugeQ(b.site,t,ctx);
  if(!qa||!qb) return qa||qb;
  return {v:qa.v+(qb.v-qa.v)*f, est:qa.est||qb.est||(f>0.05&&f<0.95)};
}

// ---- Trip model ----
// Most trips run about 4 hours in all: motor time up plus the float back
const TRIP_HOURS=4, floatFor=m=>m>0?Math.round((TRIP_HOURS-m/60)*100)/100:0;
const TRIP_DEFAULT={boat:'prop',motor:45,float:3.25,launch:'medlock',take:null,v:2};
let TRIP={...TRIP_DEFAULT};
try{const s=JSON.parse(localStorage.getItem('medlockTrip')||'{}'); delete s.lead;
  // v2: trips default to 4 h in all; move older saved trips that used the old 4 h float default
  if(s.boat&&!s.v){ if(s.motor>0&&s.float===4) s.float=floatFor(s.motor); if(s.boat==='wade'&&s.float===3) s.float=4; s.v=2; }
  // Bowmans Island is the Buford Dam ramp
  if(s.launch==='bowmans') s.launch='dam'; if(s.take==='bowmans') s.take='dam';
  Object.assign(TRIP,s)}catch(e){}
// From any ramp but the dam: motor upstream, turn around, float back to the ramp.
// From the dam you can't go upstream, so float down first, then motor back up.
function tripPath(T,ctx=CUR_CTX){
  const L=launch(), mot=TRIP.motor*60e3, fl=TRIP.float*H;
  const reach=TRIP.motor/60*motorKmh('low');
  if(L.id==='dam'){
    const pool=poolOf(L), far=Math.min(L.km+reach, pool[pool.length-1].km);
    return {floatFirst:true, fStart:T, fEnd:T+fl, mStart:T+fl, end:T+fl+mot,
      floatKm:f=>L.km+(far-L.km)*f, motorKm:f=>far-(far-L.km)*f, turn:far};
  }
  // Motor upstream step by step: slower where release water is running
  let turn=L.km; const top=poolOf(L)[0].km, st5=5*60e3;
  for(let t=T;t<T+mot&&turn>top;t+=st5){ const sx=ctx?stateAt(turn,t,ctx):null; turn-=motorKmh(sx&&sx.water)*st5/H; }
  turn=Math.max(top,turn);
  return {floatFirst:false, mStart:T, fStart:T+mot, fEnd:T+mot+fl, end:T+mot+fl,
    motorKm:f=>L.km-(L.km-turn)*f, floatKm:f=>turn+(L.km-turn)*f, turn};
}
// Midday dip: mornings and evenings fish best. Over the middle half of daylight (centered on solar noon) the score
// eases down to its low at noon: -20 at the June solstice, -10 at the December solstice, smoothly in between.
function middayDip(t,sunT){
  const noon=(+sunT.rise+ +sunT.set)/2, half=(+sunT.set-+sunT.rise)/2, x=Math.abs(t-noon)/half; if(x>=0.75) return 0;
  const d=new Date(t), doy=(d-new Date(d.getFullYear(),0,1))/864e5, max=15+5*Math.cos(2*Math.PI*(doy-172)/365.25);
  return max*Math.pow(Math.cos(Math.PI/2*x/0.75),2);
}
function fishQ(t,km,ctx,sunT){
  if(t<+sunT.rise-30*60e3||t>+sunT.set+30*60e3) return {q:0,dark:true};
  const s=stateAt(km,t,ctx); if(!s) return null;
  let q = s.water==='low'?60 : s.water==='falling'?Math.round(30+30*Math.min(1,Math.max(0,s.fallF??0.5))) : s.water==='caution'?40 : 15;
  // Turbidity (Nate, 2026-11-24): 3 FNU or under is clear (+15). Fishing degrades steadily from 3 to 10 FNU, and
  // 10+ isn't worth going out for: a flat peak penalty (-25), so even ideal water otherwise scores 50 at most.
  const tq=s.turb==null?null:(s.turb<=3?15:s.turb>=10?-25:15-40*(s.turb-3)/7);
  if(tq!=null) q+=tq;
  if(s.tf!=null) q+= s.tf>68?-40: s.tf>65?-10: s.tf<45?-10:5;
  if(s.ec!=null && s.ec>=235) q-=10;
    // Ideal conditions (low, clear at 3 FNU or under, 45-65°F, E. coli under 235) add up to 80; scale so they score 100
    return {q:Math.round(Math.max(0,Math.min(100,q*1.25-middayDip(t,sunT)))),s};
}
// Takeout for one-way drifts: the chosen ramp if it is downstream of the launch, else the next one
// Default take-out: the next ramp downstream in the same pool that this boat can use
function takeout(L){
  const t=LAUNCHES.find(x=>x.id===TRIP.take); if(t&&t.km>L.km&&t.pool===L.pool) return t;
  const trailered=TRIP.boat==='prop'||TRIP.boat==='jet'||TRIP.boat==='drift';
  const downs=LAUNCHES.filter(x=>x.km>L.km&&x.pool===L.pool);
  return (trailered&&downs.find(x=>x.ramp==='trailer'))||downs[0]||L;
}
// Wading: stay at the ramp for TRIP.float hours. Release water at the ramp is unsafe, so it scores zero.
function wadeScore(T,ctx,sunT){
  const L=launch(), dur=(TRIP.float||3)*H, step=15*60e3; let sum=0,n=0,prev=null;
  const flags={wade:true,afterDark:false,rise:null,startHigh:false,muddy:false};
  for(let t=T;t<T+dur;t+=step){
    const r=fishQ(t,L.km,ctx,sunT); if(!r) continue;
    if(r.dark){ flags.afterDark=true; continue; } // outside legal hours: shortens the session, doesn't lower the score
    let q=r.q;
    if(r.s){ const hi=r.s.water==='high'||r.s.water==='caution';
      if(hi){ q=0; if(prev===null) flags.startHigh=true; else if(prev===false&&!flags.rise) flags.rise={t,into:(t-T)/H}; }
      prev=hi; if(r.s.turb!=null&&r.s.turb>=10) flags.muddy=true; }
    sum+=q;n++;
  }
  if(!n) return {score:null};
  // Steer toward water people actually wade: not known for wading -20, limited -8
  const pen=L.wade==='not'?20:L.wade==='limited'?8:0; flags.wadeRating=L.wade;
  flags.fishH=n*step/H; flags.planH=dur/H; flags.close=+sunT.set+30*60e3;
  return {score:Math.max(0,Math.round(sum/n-pen*1.25)),flags,fEnd:T+dur};
}
function driftScore(T,ctx,sunT){
  const L=launch(), to=takeout(L), step=15*60e3;
  let km=L.km, t=T, sum=0, n=0, prev=null;
  const flags={releaseHit:null,afterDark:false,muddy:false,drift:true,to:to.name};
  while(km<to.km && t<T+96*H){
    const r=fishQ(t,km,ctx,sunT);
    if(r){
      if(r.dark) flags.afterDark=true;
      else { if(r.s){ const hi=r.s.water==='high'||r.s.water==='caution'; if(hi) flags.hiN=(flags.hiN||0)+1;
        if(hi && prev===false && !flags.releaseHit) flags.releaseHit={t,into:(t-T)/H};
        prev=hi; if(r.s.turb!=null&&r.s.turb>=10) flags.muddy=true; }
      sum+=r.q;n++; }
    }
    km+=driftKmh(km,r&&r.s?r.s.water:null)*step/H; t+=step;
  }
  if(!n) return {score:null};
  flags.hours=(t-T)/H; flags.hiShare=(flags.hiN||0)/n; flags.fishH=n*step/H; flags.planH=flags.hours; flags.close=+sunT.set+30*60e3;
  return {score:Math.max(0,Math.round(sum/n-(flags.releaseHit?12.5:0))),flags,fEnd:t};
}
function tripScore(T,ctx,sunT){
  if(T<+sunT.rise-30*60e3||T>+sunT.set+30*60e3) return {score:null,dark:true};
  if(TRIP.boat==='wade') return wadeScore(T,ctx,sunT);
  if((TRIP.boat==='drift'||TRIP.motor===0) && nextRamp(launch())) return driftScore(T,ctx,sunT);
  if(!nextRamp(launch()) && (TRIP.boat==='drift'||TRIP.motor===0)) return {score:null};
  const P=tripPath(T), mot=TRIP.motor*60e3, fl=TRIP.float*H, step=15*60e3;
  let pen=0, flags={motorHigh:false,motorRising:false,releaseHit:null,afterDark:false,muddy:false,upstream:!P.floatFirst};
  for(let t=P.mStart;t<P.mStart+mot;t+=step){
    const s=stateAt(P.motorKm((t-P.mStart)/mot),t,ctx); if(!s) continue;
    if(s.water==='high') flags.motorHigh=true; else if(s.water==='caution') flags.motorRising=true;
  }
  // Motoring upstream against release water is the hard case; motoring back to the dam in it is slower too
  // A jet boat runs release water easily; for a prop boat it is slow and costly
  if(TRIP.boat==='jet'){ if(flags.motorHigh) pen+=4; else if(flags.motorRising) pen+=2; }
  else if(flags.motorHigh) pen+=P.floatFirst?10:15; else if(flags.motorRising) pen+=8;
  // Score the whole outing: the motor run (and the launch spot) as well as the float
  let sum=0,n=0,prev=null;
  for(let t=P.mStart;t<P.mStart+mot;t+=step){
    const r=fishQ(t,P.motorKm((t-P.mStart)/mot),ctx,sunT); if(!r||r.dark) continue;
    if(r.s&&r.s.turb!=null&&r.s.turb>=10) flags.muddy=true;
    sum+=r.q;n++;
  }
  const nMot=n;
  for(let t=P.fStart;t<P.fEnd;t+=step){
    const r=fishQ(t,P.floatKm((t-P.fStart)/fl),ctx,sunT); if(!r) continue;
    if(r.dark){ flags.afterDark=true; continue; }
    if(r.s){ const hi=r.s.water==='high'||r.s.water==='caution'; if(hi) flags.hiN=(flags.hiN||0)+1;
      if(hi && prev===false && !flags.releaseHit) flags.releaseHit={t,into:(t-P.fStart)/H};
      prev=hi; if(r.s.turb!=null&&r.s.turb>=10) flags.muddy=true; }
    sum+=r.q;n++;
  }
  if(P.end>+sunT.set+30*60e3) flags.afterDark=true;
  if(!n) return {score:null};
  flags.hiShare=(flags.hiN||0)/Math.max(1,n-nMot); flags.fishH=(n-nMot)*step/H; flags.planH=TRIP.float; flags.close=+sunT.set+30*60e3; flags.turnKm=P.turn;
  if(flags.releaseHit) pen+=10;
  return {score:Math.max(0,Math.round(sum/n-pen*1.25)),flags,fEnd:P.end};
}
// Colors: 60 = so-so (amber), 100 = ideal (green), 0 = poor (red)
const heat=sc=>sc==null?'var(--line)':sc>=60?`color-mix(in srgb,var(--good) ${Math.round((sc-60)/40*100)}%,var(--warn))`:`color-mix(in srgb,var(--warn) ${Math.round(sc/60*100)}%,var(--bad))`;
function dayWindows(day,ctx){
  const d0=new Date(day.getFullYear(),day.getMonth(),day.getDate()); const sunT=sun(d0);
  const slots=[];
  for(let i=0;i<48;i++){
    const t=+d0+i*SLOT, tr=tripScore(t,ctx,sunT);
    const atRamp=slotState(t+SLOT/2,ctx);
    slots.push({t,score:tr.score,dark:!!tr.dark,flags:tr.flags,fEnd:tr.fEnd,release:atRamp&&(atRamp.water==='high'||atRamp.water==='caution')});
  }
  const wins=[];let cur=null;
  for(const s of slots){
    const cls=s.score==null?null:s.score>=90?'prime':s.score>=80?'good':null;
    if(cls){ if(cur&&cur.cls===cls){cur.end=s.t+SLOT;cur.best=Math.max(cur.best,s.score)} else {cur={cls,start:s.t,end:s.t+SLOT,best:s.score};wins.push(cur)} }
    else cur=null;
  }
  return {slots,wins,sunT};
}
// River is closed to fishing outside 30 min before sunrise to 30 min after sunset
const closedAt=(T,sunT)=>T<+sunT.rise-30*60e3||T>+sunT.set+30*60e3;
// The release that shapes a trip launched at T: the latest one whose water is still at the ramp
// (or upstream turnaround) at launch, else the next one that reaches it before the trip ends.
function releaseFor(ctx,T){
  const L=launch(), P=tripPath(T), kms=[L.km,P.turn??L.km], end=P.end||T+(TRIP.float||3)*H;
  const rel=[...ctx.rel].sort((a,b)=>a.on-b.on);
  const near=Math.min(...kms.map(k=>prof(k).rise));
  let cur=null, next=null;
  for(const r of rel){ const off=+relOff(r), far=Math.max(...kms.map(k=>relProf(k,r).settle));
    if(+r.on+near*H<=T && off+far*H>T) cur=r;
    else if(+r.on+near*H>T && !next) next=r; }
  return cur||(next&&+next.on+near*H<end+6*H?next:null)||next;
}
function buildCtx(){
  const {S,ev,base,baseAtl,now}=LAST;
  const sched=schedReleases();
  const rel=[...ev.map(e=>({...e,src:'gauge'})), ...sched.filter(s=>!ev.some(e=>Math.abs(e.on-s.on)<2*H))];
  const c={S,base,baseAtl,now,rel,sched,ev,turbResid:0}; CUR_CTX=c;
  try{ c.rain=rainEvents(S,now); c.gauges=gaugeStates(S,rel,now,c.rain); }catch(e){ console.error(e); c.rain=[]; c.gauges=[]; }
  // Anchor projections to what Medlock measures now: any stain beyond what the release model explains
  // (e.g. a slow-clearing fall release) carries forward and fades with an 8 h half-life, erring muddy.
  try{
    const tu=S[SITES.med+':63680']||[], last=tu[tu.length-1];
    if(last && +now-+last.t<3*H){
      const a=tu.filter(p=>+p.t>+now-48*H).map(p=>p.v), clear=a.length?pct(a,0.25):last.v;
      let modeled=0; for(const r of rel) if(+last.t>+r.on && +last.t<+relOff(r)+30*H) modeled+=relTurb(r,MED_KM,+last.t,'');
      c.turbResid=Math.max(0,last.v-clear-modeled); c.residT=+last.t;
    }
  }catch(e){}
  return c;
}
// ---- Best time to fish: search every 15 min from now to the end of the posted schedule ----
// Same score as the main card: conditions sampled across the whole trip. Water level,
// turbidity, and every release in the 24 h before and after (measured, or from the Corps schedule) are in it.
function fullScore(T,ctx){
  const sunT=sun(new Date(T)); if(closedAt(T,sunT)) return null;
  const tr=tripScore(T,ctx,sunT), f=fishQ(T,launch().km,ctx,sunT), cond=f&&!f.dark?f.q:0;
  return {T, score:tr.score==null?cond:tr.score, tr, st:f&&f.s};
}

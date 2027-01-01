// Test harness, injected before any page script by tests/serve.py (never loaded by the real site).
// Freezes the clock, serves every network request from saved fixtures, and seeds localStorage.
// Query parameters: fx=<fixture dir under tests/fixtures>, now=<epoch ms, default from map.json>,
// trip=<JSON for the medlockTrip localStorage key>, miss=<comma-separated repo paths to answer 404>, ls=<JSON of extra localStorage keys>.
(function(){
  const q=new URLSearchParams(location.search), fx=q.get('fx')||'chatt';
  const sync=u=>{const x=new XMLHttpRequest(); x.open('GET',u,false); x.send(); return x;};
  const mapX=sync('/tests/fixtures/'+fx+'/map.json'); const MAP=JSON.parse(mapX.responseText);
  const NOW=q.get('now')?+q.get('now'):MAP.now;
  const RealDate=Date;
  class FrozenDate extends RealDate{ constructor(...a){ if(a.length) super(...a); else super(NOW); } static now(){ return NOW; } }
  window.Date=FrozenDate;
  try{ localStorage.clear(); if(q.get('trip')) localStorage.setItem('medlockTrip',q.get('trip'));
    for(const [k,v] of Object.entries(JSON.parse(q.get('ls')||'{}'))) localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v)); }catch(e){}
  // Record page errors on <html data-errors> so a DOM dump shows them
  const errs=[]; const note=m=>{ errs.push(String(m).slice(0,300)); document.documentElement.setAttribute('data-errors',JSON.stringify(errs)); };
  // Web fonts from fonts.googleapis.com are outside the test and may fail offline: ignored
  window.addEventListener('error',e=>{ const u=e.target&&(e.target.src||e.target.href);
    if(!e.message&&u&&!String(u).startsWith(location.origin)) return;
    note('error: '+(e.message||(e.target&&(e.target.tagName+' '+u)))); },true);
  window.addEventListener('unhandledrejection',e=>note('rejection: '+(e.reason&&e.reason.message||e.reason)));
  const ce=console.error.bind(console); console.error=(...a)=>{ note('console.error: '+a.join(' ')); ce(...a); };
  window.__fixtureMisses=[]; const MISS=(q.get('miss')||'').split(',').filter(Boolean);
  const real=window.fetch.bind(window);
  // USGS requests carry a start time, so they are answered by gauge and parameter from the saved responses:
  // CSV for the newer service, JSON for the older one. usgs=old makes the newer service fail (backup path).
  function usgs(url,force){
    const u=new URL(url), neu=u.hostname==='api.waterdata.usgs.gov', g=k=>(u.searchParams.get(k)||'').split(',');
    if(neu&&!force&&q.get('usgs')==='old') return new Response('down',{status:503});
    const sites=g(neu?'monitoring_location_id':'sites').map(x=>x.replace('USGS-','')), ps=g(neu?'parameter_code':'parameterCd');
    const from=RealDate.parse(neu?u.searchParams.get('time').split('/')[0]:u.searchParams.get('startDT')), seen=new Set(), out=[];
    for(const f of new Set(Object.entries(MAP.files).filter(([k])=>k.includes('waterservices')).map(e=>e[1])))
      for(const t of JSON.parse(sync('/tests/fixtures/'+fx+'/'+f).responseText).value.timeSeries){
        const s=t.sourceInfo.siteCode[0].value, p=t.variable.variableCode[0].value;
        if(!sites.includes(s)||!ps.includes(p)||seen.has(s+p)) continue; seen.add(s+p);
        out.push({...t,values:t.values.map(b=>({...b,value:b.value.filter(v=>RealDate.parse(v.dateTime)>=from)}))}); }
    if(!neu) return new Response(JSON.stringify({value:{timeSeries:out}}));
    return new Response('x,y,monitoring_location_id,parameter_code,time,value\n'+out.flatMap(t=>t.values.flatMap(b=>b.value.map(v=>
      `,,USGS-${t.sourceInfo.siteCode[0].value},${t.variable.variableCode[0].value},${new RealDate(v.dateTime).toISOString().replace('T',' ').replace('.000Z','+00:00')},${v.value}`))).join('\n'));
  }
  // Saved copies, built from the same fixtures. feed=off: not set up; feed=down: unreachable.
  window.FEED_BASE=q.get('feed')==='off'?'':'https://feed.test/v1/';
  function feed(name){
    const nws=Object.entries(MAP.files).find(([k])=>k.includes('forecast/hourly')), h={'chatt-recent':12,'chatt-history':144,'rivers-recent':48}[name];
    if(q.get('feed')==='down'||(!h&&!nws)) return new Response('down',{status:503});
    const H={headers:{'X-Fetched-At':String(NOW-60e3)}};
    if(!h) return new Response(sync('/tests/fixtures/'+fx+'/'+nws[1]).responseText,H);
    const ss=new Set(), ps=new Set();
    for(const k of Object.keys(MAP.files)) if(k.includes('waterservices')){ const p=new URL(k).searchParams; p.get('sites').split(',').forEach(x=>ss.add(x)); p.get('parameterCd').split(',').forEach(x=>ps.add(x)); }
    const r=usgs(`https://api.waterdata.usgs.gov/?monitoring_location_id=${[...ss]}&parameter_code=${[...ps]}&time=${new RealDate(NOW-h*3600e3).toISOString()}/..`,true);
    return r.text().then(t=>new Response(t,H));
  }
  window.fetch=function(input){
    const url=typeof input==='string'?input:input.url;
    if(url.startsWith('https://feed.test/v1/')) return Promise.resolve().then(()=>feed(url.split('/v1/')[1]));
    if(/^https:\/\/(api\.waterdata|waterservices)\.usgs\.gov\//.test(url)) return Promise.resolve().then(()=>usgs(url));
    // Page-relative paths ("data/schedule.json", "../data/dams/x.json") are matched by their repo path.
    const abs=new URL(url,location.href), rel=abs.origin===location.origin?abs.pathname.replace(/^\/__h\//,'').replace(/^\//,''):null;
    const file=MAP.files[url]||(rel&&MAP.files[rel]);
    let x;
    if(rel&&MISS.includes(rel)) return Promise.resolve(new Response('not found',{status:404}));
    if(file) x=sync('/tests/fixtures/'+fx+'/'+file);
    else if(rel!==null) x=sync('/'+rel);
    else { window.__fixtureMisses.push(url); console.error('fixture miss',url); return Promise.reject(new TypeError('offline (fixture miss)')); }
    if(x.status===0) return Promise.reject(new TypeError('offline'));
    return Promise.resolve(new Response(x.responseText,{status:x.status,headers:{'content-type':'application/json'}}));
  };
})();

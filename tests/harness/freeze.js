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
  window.fetch=function(input){
    const url=typeof input==='string'?input:input.url;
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

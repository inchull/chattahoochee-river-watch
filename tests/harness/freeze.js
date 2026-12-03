// Test harness, injected before any page script by tests/serve.py (never loaded by the real site).
// Freezes the clock, serves every network request from saved fixtures, and seeds localStorage.
// Query parameters: fx=<fixture dir under tests/fixtures>, now=<epoch ms, default from map.json>,
// trip=<JSON for the medlockTrip localStorage key>.
(function(){
  const q=new URLSearchParams(location.search), fx=q.get('fx')||'chatt';
  const sync=u=>{const x=new XMLHttpRequest(); x.open('GET',u,false); x.send(); return x;};
  const mapX=sync('/tests/fixtures/'+fx+'/map.json'); const MAP=JSON.parse(mapX.responseText);
  const NOW=q.get('now')?+q.get('now'):MAP.now;
  const RealDate=Date;
  class FrozenDate extends RealDate{ constructor(...a){ if(a.length) super(...a); else super(NOW); } static now(){ return NOW; } }
  window.Date=FrozenDate;
  try{ localStorage.clear(); if(q.get('trip')) localStorage.setItem('medlockTrip',q.get('trip')); }catch(e){}
  window.__fixtureMisses=[];
  const real=window.fetch.bind(window);
  window.fetch=function(input){
    const url=typeof input==='string'?input:input.url;
    // Page-relative paths ("data/schedule.json", "../data/dams/x.json") are matched by their repo path.
    const abs=new URL(url,location.href), rel=abs.origin===location.origin?abs.pathname.replace(/^\/__h\//,'').replace(/^\//,''):null;
    const file=MAP.files[url]||(rel&&MAP.files[rel]);
    let x;
    if(file) x=sync('/tests/fixtures/'+fx+'/'+file);
    else if(rel!==null) x=sync('/'+rel);
    else { window.__fixtureMisses.push(url); console.error('fixture miss',url); return Promise.reject(new TypeError('offline (fixture miss)')); }
    if(x.status===0) return Promise.reject(new TypeError('offline'));
    return Promise.resolve(new Response(x.responseText,{status:x.status,headers:{'content-type':'application/json'}}));
  };
})();

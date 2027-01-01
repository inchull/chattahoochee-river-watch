// Collects gauge readings and the forecast for every visitor, so phones read one saved copy instead of calling
// USGS and the Weather Service themselves. Runs every 10 minutes; also starts the GitHub job that reads the dam
// operators' schedules (secret GITHUB_TOKEN: fine-grained, this repo only, Actions read/write).
// Answers are stored exactly as received and parsed in the browser (js/core.js): the free plan allows 10 ms of
// computing per run. A failed pull leaves the last good copy in place; the page checks its age.
import chatt from '../../rivers/chattahoochee.json';
import toccoa from '../../rivers/toccoa.json';
import tuck from '../../rivers/tuckasegee.json';
import watauga from '../../rivers/watauga.json';
import holston from '../../rivers/south-holston.json';

const MIN = 60e3, UA = 'river-conditions-site', REPO = 'inchull/chattahoochee-river-watch';
const s = chatt.sites, uniq = a => [...new Set(a)];
const CHATT = uniq([s.dam, s.med, s.atl, s.buf, s.pow, s.settles, s.ros, s.mfd, ...chatt.rainSites]);
const LITE = [toccoa, tuck, watauga, holston].flatMap(r => r.gauges || []);

async function get(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(45e3) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
async function usgs(sites, params, hours, mustHave) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
  const t = await get('https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items?f=csv&skipGeometry=true' +
    `&properties=monitoring_location_id,parameter_code,time,value&limit=50000&monitoring_location_id=${sites.map(x => 'USGS-' + x).join(',')}` +
    `&parameter_code=${params.join(',')}&time=${since}/..`);
  if (!t.slice(0, 200).includes('monitoring_location_id') || !t.includes('USGS-' + mustHave)) throw new Error('unexpected USGS answer');
  return t;
}
async function forecast() {
  const pt = JSON.parse(await get('https://api.weather.gov/points/' + chatt.nwsPoint));
  const t = await get(pt.properties.forecastHourly);
  if (!t.includes('probabilityOfPrecipitation')) throw new Error('unexpected forecast answer');
  return t;
}
const CP = ['00060', '00065', '63680', '99407', '00010', '00045'];
// every: minutes between pulls
// text/plain, not text/csv: Cloudflare only compresses the former
const FEEDS = {
  'chatt-recent': { every: 10, type: 'text/plain', pull: () => usgs(CHATT, CP, 12, s.med) },
  'chatt-history': { every: 60, type: 'text/plain', pull: () => usgs(CHATT, CP, 6 * 24, s.med) },
  'rivers-recent': { every: 10, type: 'text/plain', pull: () => usgs(uniq(LITE.map(g => g.site)), uniq(LITE.flatMap(g => g.params)), 48, LITE[0].site) },
  'forecast': { every: 60, type: 'application/json', pull: forecast },
};
async function ages(env) {
  return Object.fromEntries((await env.FEEDS.list()).keys.map(k => [k.name, k.metadata?.at || 0]));
}
async function startScrapers(env) {
  if (!env.GITHUB_TOKEN) { console.warn('no GITHUB_TOKEN: schedules rely on GitHub’s own timer'); return; }
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/schedule.yml/dispatches`, {
    method: 'POST', body: '{"ref":"main"}', signal: AbortSignal.timeout(20e3),
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': UA },
  });
  if (!r.ok) throw new Error(`GitHub refused to start the schedule job: HTTP ${r.status}`);
}

export default {
  async scheduled(event, env) {
    const at = await ages(env), now = Date.now();
    const jobs = Object.entries(FEEDS).filter(([n, f]) => now - (at[n] || 0) > (f.every - 2) * MIN)
      .map(async ([n, f]) => { const t = Date.now(); await env.FEEDS.put(n, await f.pull(), { metadata: { at: t } }); return n; });
    if (new Date(event.scheduledTime).getUTCMinutes() % 30 < 10) jobs.push(startScrapers(env));
    for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') console.error(r.reason?.message || r.reason);
  },
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Fetched-At' };
    const name = new URL(req.url).pathname.replace(/^\/v1\//, '');
    if (req.method !== 'GET') return new Response('GET only', { status: 405, headers: cors });
    const f = Object.hasOwn(FEEDS, name) ? FEEDS[name] : null;
    if (!f) return new Response('not found', { status: 404, headers: cors });
    const { value, metadata } = await env.FEEDS.getWithMetadata(name, { type: 'stream', cacheTtl: 60 });
    if (!value) return new Response('not collected yet', { status: 503, headers: cors });
    return new Response(value, { headers: { ...cors, 'Content-Type': f.type + '; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'X-Fetched-At': String(metadata?.at || 0) } });
  },
};

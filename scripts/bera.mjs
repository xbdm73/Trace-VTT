// Récupère les bulletins d'avalanche (BERA) de Météo-France via le serveur public de l'EAWS
// (static.avalanche.report) et écrit bera.json pour l'app Traces. Lancé par .github/workflows/bera.yml.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const OUT = 'bera.json';
const LVL = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };
const ASP = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

const ymd = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d); // AAAA-MM-JJ, heure de Paris
const plain = s => String(s || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, '’').replace(/&quot;/g, '"')
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

function findAspects(o){            // cherche un tableau d'orientations n'importe où dans l'objet
  if (!o || typeof o !== 'object') return null;
  if (Array.isArray(o.aspects)) return o.aspects;
  for (const v of Object.values(o)){ const r = findAspects(v); if (r) return r; }
  return null;
}

function compact(b){
  const reg = (b.regions || []).map(r => r.regionID).find(id => /^FR-\d+$/.test(id));
  if (!reg) return null;
  const ratings = (b.dangerRatings || []).map(r => ({
    v: LVL[r.mainValue] || 0,
    lo: r.elevation?.lowerBound ?? null,
    hi: r.elevation?.upperBound ?? null,
    p: r.validTimePeriod || 'all_day'
  })).filter(r => r.v);
  const mf = b.customData?.MeteoFrance;
  const asp = findAspects(mf?.avalancheProneLocation) || findAspects(mf);
  return {
    id: +reg.slice(3),
    pub: b.publicationTime || '',
    start: b.validTime?.startTime || '',
    end: b.validTime?.endTime || '',
    ratings,
    aspects: asp ? ASP.map(a => asp.includes(a)) : null,
    text: plain(b.highlights) || plain(b.avalancheActivity?.highlights),
    activity: plain(b.avalancheActivity?.comment).slice(0, 2500),
    snowpack: plain(b.snowpackStructure?.comment).slice(0, 1500)
  };
}

async function day(date){
  const url = `https://static.avalanche.report/eaws_bulletins/${date}/${date}-FR.json`;
  const r = await fetch(url, { headers: { 'user-agent': 'Traces (github.com/xbdm73/trace-vtt)' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${url} : HTTP ${r.status}`);
  const j = await r.json();
  const list = (j.bulletins || []).map(compact).filter(Boolean);
  return list.length ? list : null;
}

const now = new Date();
const dates = [ymd(new Date(now - 86400000)), ymd(now), ymd(new Date(+now + 86400000))];
let old = null;
try { if (existsSync(OUT)) old = JSON.parse(readFileSync(OUT, 'utf8')); } catch (e) {}

const days = {};
let errors = 0;
for (const d of dates){
  try { const l = await day(d); if (l) days[d] = l; else if (old?.days?.[d]) days[d] = old.days[d]; }
  catch (e) { errors++; console.error(e.message); if (old?.days?.[d]) days[d] = old.days[d]; }
}
if (!Object.keys(days).length && errors){ console.error('Aucun bulletin récupéré'); process.exit(errors ? 1 : 0); }

const body = { source: 'Météo-France, via EAWS (avalanche.report)', days };
// N'écrit le fichier que si les bulletins ont changé (évite un commit toutes les 30 minutes)
if (old && JSON.stringify({ source: old.source, days: old.days }) === JSON.stringify(body)){ console.log('Pas de changement'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updated: now.toISOString(), ...body }));
console.log('bera.json mis à jour :', Object.entries(days).map(([d, l]) => `${d} (${l.length} massifs)`).join(', '));

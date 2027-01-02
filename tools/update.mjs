#!/usr/bin/env node
/* Baut data/content.json aus data/manual.json + frei abrufbaren Feeds.
 * Keine Abhängigkeiten (Node >= 18). Aufruf: node tools/update.mjs [--offline]
 * Läuft zweimal täglich per GitHub Action (.github/workflows/update.yml). */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/* Reihenfolge für Titel-Wahl: neutrale Quelle zuerst. Anzeige-Reihenfolge der Tabs steht in app.js. */
const TITLE_PRIORITY = ['Mitte', 'Fachlich', 'International', 'Links', 'Rechts'];
const STOP = new Set(['nicht', 'wegen', 'nach', 'über', 'ihre', 'seine', 'sagt', 'neue', 'neuer', 'neues', 'about', 'after', 'their', 'there', 'which', 'would', 'could', 'where', 'while', 'with', 'from', 'this', 'that', 'have', 'will']);

/* ---------- Datum ---------- */
export function berlinDate(d = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

/* ---------- Feed-Parser (RSS 2.0 und Atom) ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
export function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([a-zA-Z]+);/g, (m, n) => (n in ENT ? ENT[n] : m));
}
export function plain(s) {
  /* Erst Entities auflösen (CDATA/escaped HTML), dann Tags entfernen, dann nochmals Entities. */
  return decode(decode(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? m[1] : '';
}
export function parseFeed(xml) {
  const out = [];
  const re = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const b = m[2];
    let link = plain(tag(b, 'link'));
    if (!link) {
      const h = b.match(/<link[^>]*?href=["']([^"']+)["'][^>]*>/i);
      link = h ? decode(h[1]) : '';
    }
    const dateRaw = plain(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));
    const t = Date.parse(dateRaw);
    out.push({
      title: plain(tag(b, 'title')),
      link,
      summary: plain(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content')),
      published: Number.isNaN(t) ? null : new Date(t).toISOString()
    });
  }
  /* Social-Posts (Bluesky/Mastodon) haben oft keinen Titel: Anfang des Textes nehmen. */
  for (const i of out) if (!i.title && i.summary) i.title = clip(i.summary, 90);
  return out.filter((i) => i.title && /^https?:\/\//i.test(i.link));
}
export function clip(s, max = 300) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + ' …';
}

/* ---------- Filter ---------- */
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }
export function isBlocked(item, cfg) {
  const host = hostOf(item.link);
  if (cfg.blockedDomains.some((d) => host === d || host.endsWith('.' + d))) return 'domain';
  const url = item.link.toLowerCase();
  if (cfg.blockedUrlPatterns.some((p) => url.includes(p))) return 'paywall';
  if ((cfg.blockedUrlRegex || []).some((r) => new RegExp(r, 'i').test(url))) return 'paywall';
  const text = (item.title + ' ' + item.summary).toLowerCase();
  if (cfg.blockedTopics.some((w) => new RegExp('(^|[^\\p{L}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u').test(text))) return 'thema';
  return null;
}

/* ---------- Clustering: gleiche Meldung aus verschiedenen Quellen ---------- */
const STOP_MORE = 'dass,sind,wird,werden,wurde,haben,seine,ihre,ihrer,einen,einer,eines,auch,noch,schon,nach,gegen,über,unter,zwischen,mehr,sehr,heute,gestern,morgen,sagt,sagte,says,said,after,about,against,today,their,there,which,would,could,where,while,with,from,this,that,have,been,will,into,more,than,they,what,when,over,just,neue,neuer,neues,neuen,jahr,jahre,years,year,video,liveblog,podcast,kommentar,analyse'.split(',');
for (const w of STOP_MORE) STOP.add(w);
/* Gleiche Begriffe in Deutsch und Englisch auf eine Form bringen (sonst nie ein Treffer zwischen BBC und Tagesschau). */
const TRANS = {
  russia: 'russland', russian: 'russland', russische: 'russland', russischen: 'russland', germany: 'deutschland', german: 'deutsch', ukrainian: 'ukraine', israeli: 'israel',
  iranian: 'iran', chinese: 'china', american: 'usa', america: 'usa', amerika: 'usa', president: 'präsident', government: 'regierung', election: 'wahl', elections: 'wahl',
  wahlen: 'wahl', attack: 'angriff', attacks: 'angriff', angriffe: 'angriff', strike: 'angriff', strikes: 'angriff', war: 'krieg', ceasefire: 'waffenruhe', court: 'gericht',
  police: 'polizei', minister: 'minister', tariffs: 'zölle', tariff: 'zölle', economy: 'wirtschaft', budget: 'haushalt', killed: 'tote', dead: 'tote', deaths: 'tote',
  chancellor: 'kanzler', parliament: 'parlament', migration: 'migration', refugees: 'flüchtlinge', climate: 'klima', nuclear: 'atom', energy: 'energie', bank: 'bank'
};
const SHORT_OK = new Set(['usa', 'eu', 'uk', 'un', 'nato', 'iran', 'gaza', 'kiew', 'afd', 'cdu', 'spd', 'g20', 'g7']);
export function tokens(s) {
  const set = new Set();
  for (let w of s.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!w || /^\d+$/.test(w)) continue;
    if (w.length < 4 && !SHORT_OK.has(w)) continue;
    w = TRANS[w] || w;
    if (STOP.has(w)) continue;
    set.add(w.slice(0, 5));
  }
  return set;
}
const textOf = (it) => it.title + ' ' + (it.summary || '').slice(0, 240);
export function cluster(items, { threshold = 3.5 } = {}) {
  const toks = items.map((it) => tokens(textOf(it)));
  const df = new Map();
  toks.forEach((t) => t.forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
  const N = Math.max(items.length, 60); /* kleine Stapel nicht überbewerten */
  const weight = (w) => Math.log(1 + N / (df.get(w) || 1));
  const sim = (a, b) => {
    let shared = 0, sum = 0;
    for (const w of a) if (b.has(w)) { shared++; sum += weight(w); }
    return shared >= 2 ? sum : 0;
  };
  const groups = [];
  items.forEach((it, i) => {
    if (it.kind === 'background') { groups.push({ area: it.area, members: [it], toks: [toks[i]] }); return; } /* Hintergrund nie bündeln */
    let best = null, bestSim = threshold;
    for (const g of groups) {
      if (g.area !== it.area || g.members[0].kind === 'background') continue;
      const s = Math.max(...g.toks.map((t) => sim(toks[i], t)));
      if (s >= bestSim) { best = g; bestSim = s; }
    }
    if (best) { best.members.push(it); best.toks.push(toks[i]); }
    else groups.push({ area: it.area, members: [it], toks: [toks[i]] });
  });
  /* Je Perspektive bleibt der erste Beitrag, weitere sind Doppelmeldungen (kein zweites Thema). */
  for (const g of groups) {
    const seenP = new Set();
    g.dups = [];
    g.members = g.members.filter((m) => {
      if (seenP.has(m.perspective)) { g.dups.push(m.link); return false; }
      seenP.add(m.perspective);
      return true;
    });
  }
  return groups;
}

/* ---------- Zusammenbau ---------- */
const shortId = (s) => createHash('sha1').update(s).digest('hex').slice(0, 10);

export function buildTopics(fetched, existing, cfg, today) {
  const known = new Set();
  existing.forEach((t) => {
    (t.perspectives || []).forEach((p) => known.add(p.url));
    (t.also || []).forEach((u) => known.add(u));
  });

  const fresh = [];
  const perArea = {};
  /* Tageslimit zählt Themen (nicht Artikel). Schon heute übernommene Feed-Themen zählen mit (zwei Läufe pro Tag). */
  const keyOf = (x) => (x.kind === 'background' ? 'bg:' + x.bg : x.area);
  for (const t of existing) if (t.date === today && String(t.id).startsWith('f-')) perArea[keyOf(t)] = (perArea[keyOf(t)] || 0) + 1;
  const maxDay = (key) => (key.startsWith('bg:') ? 1 : cfg.maxPerAreaPerDay ?? Infinity);
  const seen = new Set();
  for (const it of fetched) {
    if (known.has(it.link) || seen.has(it.link)) continue; /* ein Artikel nur in einem Bereich */
    if (isBlocked(it, cfg)) continue;
    if (it.published && daysBetween(it.published.slice(0, 10), today) > (it.maxAge ?? cfg.maxItemAgeDays)) continue;
    seen.add(it.link);
    fresh.push(it);
  }

  /* Auswahl pro Bereich: zuerst Themen, die im Bereich noch fehlende Perspektiven abdecken (weniger ausgegraute Tabs),
     dann Themen mit mehr Perspektiven, dann die Reihenfolge der (abwechselnden) Quellen. */
  const covered = {};
  for (const t of existing) {
    if (t.date !== today || !String(t.id).startsWith('f-')) continue;
    const s = (covered[keyOf(t)] ??= new Set());
    (t.perspectives || []).forEach((p) => s.add(p.p));
  }
  const byKey = {};
  /* Über das Limit hinaus geladene Beiträge dienen nur als Zusatz-Perspektive zu einem Thema, nie als eigenes Thema. */
  cluster(fresh).filter((g) => g.members.some((m) => !m.extra)).forEach((g, i) => (byKey[keyOf(g.members[0])] ??= []).push({ g, i }));
  const groups = [];
  for (const [key, cands] of Object.entries(byKey)) {
    const cov = (covered[key] ??= new Set());
    while (cands.length && (perArea[key] || 0) < maxDay(key)) {
      const score = (c) => new Set(c.g.members.map((m) => m.perspective).filter((p) => !cov.has(p))).size;
      cands.sort((a, b) => score(b) - score(a) || b.g.members.length - a.g.members.length || a.i - b.i);
      const best = cands.shift();
      best.g.members.forEach((m) => cov.add(m.perspective));
      perArea[key] = (perArea[key] || 0) + 1;
      groups.push(best.g);
    }
  }

  return groups.map((g) => {
    const members = g.members.slice().sort((a, b) => TITLE_PRIORITY.indexOf(a.perspective) - TITLE_PRIORITY.indexOf(b.perspective));
    return {
      id: 'f-' + shortId(g.area + members[0].link),
      date: today,
      area: g.area,
      kind: members[0].kind === 'background' ? 'background' : 'topic',
      ...(members[0].kind === 'background' ? { bg: members[0].bg } : {}),
      ...(members[0].sub ? { sub: members[0].sub } : {}),
      title: members[0].title,
      ...(g.dups && g.dups.length ? { also: g.dups } : {}),
      perspectives: members.map((m) => ({
        p: m.perspective, source: m.source, url: m.link, text: clip(m.summary || m.title), published: m.published
      }))
    }; /* sub optional */
  });
}

/* Quellen abwechselnd mischen, damit keine einzelne Quelle das Tageslimit allein füllt. */
export function interleave(lists) {
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/* Abdeckung: wie viele Themen haben einen Beitrag je Perspektive (für das Log). */
export function coverage(topics, today) {
  const P = ['Links', 'Mitte', 'Rechts', 'Fachlich', 'International'];
  const rows = {};
  let cards = 0, filled = 0;
  for (const t of topics) {
    if (t.date !== today || t.kind === 'background') continue;
    const r = (rows[t.area] ??= { n: 0, p: Object.fromEntries(P.map((x) => [x, 0])) });
    r.n++;
    const have = new Set((t.perspectives || []).map((p) => (p.p === 'Konservativ' ? 'Rechts' : p.p)));
    have.forEach((x) => { if (x in r.p) r.p[x]++; });
    cards++; filled += have.size;
  }
  return { rows, avg: cards ? filled / cards : 0, cards };
}

export function merge({ manual, previous, fresh, today, archiveDays }) {
  const byId = new Map();
  /* Reihenfolge: bisherige Feed-Themen, neue Feed-Themen, dann Handpflege (gewinnt bei gleicher id). */
  for (const t of [...previous, ...fresh, ...manual]) byId.set(t.id, t);
  return [...byId.values()]
    .filter((t) => !t.seed) /* Platzhalter nie im Betrieb */
    .filter((t) => t.date && daysBetween(t.date, today) >= 0 && daysBetween(t.date, today) < archiveDays)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/* ---------- Netzwerk ---------- */
async function fetchFeed(f) {
  /* f.alt: weitere Adressen, falls die erste nicht antwortet. */
  let lastErr;
  for (const url of [f.url, ...(f.alt || [])]) {
    try {
      const items = await fetchOne(url);
      if (url !== f.url) console.log(`  (${f.id}: Ersatz-URL ${url})`);
      return items;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
async function fetchOne(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'briefing-pwa/1.0 (personal feed reader)', accept: 'application/rss+xml, application/atom+xml, text/xml, */*' },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return parseFeed(await res.text());
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(path.join(ROOT, file), 'utf8')); } catch { return fallback; }
}

async function main() {
  const offline = process.argv.includes('--offline');
  const cfg = await readJson('data/sources.json', null);
  if (!cfg) throw new Error('data/sources.json fehlt');
  const manual = (await readJson('data/manual.json', { topics: [] })).topics || [];
  const previous = ((await readJson('data/content.json', { topics: [] })).topics || [])
    .map((t) => (t.area === 'kulturwiss' ? { ...t, area: 'kultur' } : t)) /* alte Bereichs-ID */
    .map((t) => ({ ...t, perspectives: (t.perspectives || []).map((p) => (p.p === 'Konservativ' ? { ...p, p: 'Rechts' } : p)) }));
  const today = berlinDate();

  const perFeed = [];
  if (!offline) {
    for (const f of cfg.feeds) {
      if (f.enabled === false) continue;
      if (f.free !== true) { console.log(`- ${f.id}: übersprungen (nicht frei)`); continue; }
      try {
        const include = f.include ? new RegExp(f.include, 'iu') : null;
        const exclude = f.exclude ? new RegExp(f.exclude, 'iu') : null;
        const items = (await fetchFeed(f))
          .filter((i) => !include || include.test(i.title + ' ' + i.summary))
          .filter((i) => !exclude || !exclude.test(i.title))
          .filter((i) => !f.requireLink || /https?:\/\//.test(i.summary))
          .slice(0, cfg.poolPerFeed || 12)
          .map((i, n) => ({ ...i, extra: n >= (f.limit || 4), area: f.area, sub: f.sub, kind: f.kind, bg: f.bg, maxAge: f.maxAgeDays, perspective: f.perspective, source: f.name }));
        console.log(`- ${f.id}: ${items.length} Einträge`);
        perFeed.push(items);
      } catch (e) {
        console.log(`- ${f.id}: FEHLER ${e.message}${f.verify ? ' (URL ungeprüft)' : ''}`);
      }
    }
  }

  const fresh = buildTopics(interleave(perFeed), previous, cfg, today);
  const topics = merge({ manual, previous, fresh, today, archiveDays: cfg.archiveDays || 5 });
  const out = { generated: new Date().toISOString(), today, topics };
  await writeFile(path.join(ROOT, 'data/content.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(`content.json: ${topics.length} Themen (${fresh.length} neu aus Feeds)`);
  const multi = fresh.filter((t) => t.perspectives.length > 1);
  console.log(`Mehrquellen-Themen neu: ${multi.length}`);
  for (const t of multi) console.log(`  - ${t.area}: ${t.perspectives.map((p) => p.p + ':' + p.source).join(' + ')} | ${t.title.slice(0, 60)}`);
  const cov = coverage(topics, today);
  console.log(`Abdeckung heute (Themen je Bereich, davon mit Beitrag je Perspektive); Ø belegte Tabs pro Karte: ${cov.avg.toFixed(1)} von 5`);
  for (const [area, r] of Object.entries(cov.rows)) {
    console.log(`  ${area.padEnd(10)} ${String(r.n).padStart(2)} Themen | ` + Object.entries(r.p).map(([k, v]) => `${k} ${v}`).join(' | '));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

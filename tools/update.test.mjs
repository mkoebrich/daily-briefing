import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage, interleave, parseFeed, plain, clip, isBlocked, cluster, buildTopics, merge, daysBetween } from './update.mjs';

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[Haushaltssperre in Sachsen-Anhalt &amp; Folgen]]></title><link>https://example.org/a</link>
<description><![CDATA[<p>Die Regierung nimmt <b>Ausnahmen</b> an.</p>]]></description><pubDate>Mon, 14 Dec 2026 10:00:00 +0100</pubDate></item>
<item><title>Wetter: Sturm am Wochenende</title><link>https://example.org/w</link><description>Sturm</description></item>
</channel></rss>`;
const ATOM = `<feed><entry><title>Haushaltssperre Sachsen-Anhalt Regierung</title><link href="https://example.com/b"/><summary>Kurz</summary><updated>2026-12-14T09:00:00Z</updated></entry></feed>`;

const cfg = {
  blockedDomains: ['jungefreiheit.de', 'tichyseinblick.de'],
  blockedUrlPatterns: ['/plus/'],
  blockedTopics: ['wetter', 'klima', 'sport', 'lotto'],
  maxItemAgeDays: 3, maxNewPerArea: 6
};

test('RSS: CDATA, Entities, HTML werden bereinigt', () => {
  const [a] = parseFeed(RSS);
  assert.equal(a.title, 'Haushaltssperre in Sachsen-Anhalt & Folgen');
  assert.equal(a.summary, 'Die Regierung nimmt Ausnahmen an.');
  assert.equal(a.link, 'https://example.org/a');
});
test('Atom wird gelesen', () => {
  const [a] = parseFeed(ATOM);
  assert.equal(a.link, 'https://example.com/b');
  assert.ok(a.published);
});
test('Social-Post ohne Titel bekommt Textanfang als Titel', () => {
  const x = '<rss><channel><item><link>https://bsky.app/profile/a/post/1</link><description>Kurzer Post über Berlin.</description></item></channel></rss>';
  assert.equal(parseFeed(x)[0].title, 'Kurzer Post über Berlin.');
});
test('plain/clip', () => {
  assert.equal(plain('a&nbsp;&amp;&nbsp;&#228;'), 'a & ä');
  assert.ok(clip('Wort '.repeat(100), 50).length <= 55);
});
test('Blockliste: Domains, Paywall, Themen', () => {
  const mk = (link, title = 'Titel') => ({ link, title, summary: '' });
  assert.equal(isBlocked(mk('https://www.jungefreiheit.de/x'), cfg), 'domain');
  assert.equal(isBlocked(mk('https://tichyseinblick.de/x'), cfg), 'domain');
  assert.equal(isBlocked(mk('https://a.de/plus/x'), cfg), 'paywall');
  assert.equal(isBlocked(mk('https://a.de/x', 'Wetter morgen'), cfg), 'thema');
  assert.equal(isBlocked(mk('https://a.de/x', 'Klimagipfel'), cfg), 'thema');
  assert.equal(isBlocked(mk('https://a.de/x', 'Sportplatz gesperrt'), cfg), 'thema');
  assert.equal(isBlocked(mk('https://a.de/x', 'Lottogewinn'), cfg), 'thema');
  assert.equal(isBlocked(mk('https://a.de/x', 'Haushalt'), cfg), null);
});
test('Paywall-Regex (Welt plus) und Altersgrenze pro Feed', () => {
  const c2 = { ...cfg, blockedUrlRegex: ['/plus\\d+'] };
  assert.equal(isBlocked({ link: 'https://www.welt.de/politik/plus2567/x.html', title: 'T', summary: '' }, c2), 'paywall');
  assert.equal(isBlocked({ link: 'https://www.welt.de/politik/article2567/x.html', title: 'T', summary: '' }, c2), null);
  const it = { title: 'Folge', area: 'kultur', perspective: 'Fachlich', link: 'https://x.de/p', source: 'P', summary: '', published: '2026-11-20T10:00:00.000Z' };
  assert.equal(buildTopics([it], [], cfg, '2026-12-15').length, 0);
  assert.equal(buildTopics([{ ...it, maxAge: 60 }], [], cfg, '2026-12-15').length, 1);
});
test('Cluster: gleiche Meldung, andere Perspektive, ein Thema', () => {
  const items = [
    { title: 'Haushaltssperre in Sachsen-Anhalt', area: 'allgemein', perspective: 'Mitte', link: 'u1', source: 'A', summary: '' },
    { title: 'Sachsen-Anhalt: Regierung verhängt Haushaltssperre', area: 'allgemein', perspective: 'Links', link: 'u2', source: 'B', summary: '' },
    { title: 'Ganz anderes Thema hier', area: 'allgemein', perspective: 'Mitte', link: 'u3', source: 'A', summary: '' }
  ];
  const g = cluster(items);
  assert.equal(g.length, 2);
  assert.equal(g[0].members.length, 2);
});
test('buildTopics: neue Items, keine Dubletten, Tabs nur für echte Quellen', () => {
  const fetched = [
    { title: 'Haushaltssperre in Sachsen-Anhalt', area: 'allgemein', perspective: 'Mitte', link: 'https://x.de/1', source: 'A', summary: 'Text', published: '2026-12-14T10:00:00.000Z' },
    { title: 'Alt', area: 'allgemein', perspective: 'Mitte', link: 'https://x.de/old', source: 'A', summary: '', published: '2026-11-01T10:00:00.000Z' },
    { title: 'Lotto Jackpot', area: 'allgemein', perspective: 'Mitte', link: 'https://x.de/l', source: 'A', summary: '' }
  ];
  const t = buildTopics(fetched, [], cfg, '2026-12-15');
  assert.equal(t.length, 1);
  assert.equal(t[0].perspectives.length, 1);
  assert.deepEqual(buildTopics(fetched, t, cfg, '2026-12-15'), []);
});
test('Tageslimit pro Bereich und kein Artikel in zwei Bereichen', () => {
  const mk = (n, area) => ({ title: 'Thema ' + n, area, perspective: 'Mitte', link: 'https://x.de/' + n, source: 'A', summary: '' });
  const c = { ...cfg, maxPerAreaPerDay: 2 };
  const fetched = [mk(1, 'ai'), { ...mk(1, 'allgemein') }, mk(2, 'ai'), mk(3, 'ai')];
  const t = buildTopics(fetched, [{ id: 'f-old', date: '2026-12-15', area: 'ai', perspectives: [] }], c, '2026-12-15');
  assert.equal(t.filter((x) => x.area === 'ai').length, 1);
  assert.equal(t.filter((x) => x.area === 'allgemein').length, 0);
});
test('Platzhalter (seed) werden nie übernommen, Hintergrund: höchstens 1 pro Tag und Typ', () => {
  const mk = (n) => ({ title: 'Essay ' + n, area: 'allgemein', kind: 'background', bg: 'essay', perspective: 'Fachlich', link: 'https://x.de/e' + n, source: 'A', summary: '' });
  const t = buildTopics([mk(1), mk(2)], [], cfg, '2026-12-15');
  assert.equal(t.length, 1);
  assert.equal(t[0].kind, 'background');
  assert.equal(t[0].bg, 'essay');
  const out = merge({ manual: [{ id: 's', date: '2026-12-15', seed: true, perspectives: [] }], previous: [], fresh: t, today: '2026-12-15', archiveDays: 5 });
  assert.equal(out.length, 1);
});
test('Tageslimit zählt Themen und lässt andere Perspektiven durch', () => {
  const mk = (n, persp, title) => ({ title, area: 'allgemein', perspective: persp, link: 'https://x.de/' + n, source: persp, summary: '' });
  const c = { ...cfg, maxPerAreaPerDay: 2 };
  const fetched = interleave([
    [mk(1, 'Mitte', 'Haushaltssperre Sachsen-Anhalt Regierung'), mk(2, 'Mitte', 'Zweites Thema ganz anders'), mk(3, 'Mitte', 'Drittes Thema wieder anders')],
    [mk(4, 'Links', 'Sachsen-Anhalt Haushaltssperre Kritik')],
    [mk(5, 'Rechts', 'Etwas völlig Fremdes Wichtiges')]
  ]);
  const t = buildTopics(fetched, [], c, '2026-12-15');
  assert.equal(t.length, 2);
  assert.deepEqual(t[0].perspectives.map((p) => p.p).sort(), ['Links', 'Mitte']);
  assert.ok(t[1].perspectives.some((p) => p.p === 'Rechts'));
});
test('Auswahl bevorzugt Themen, die fehlende Perspektiven abdecken', () => {
  const mk = (n, persp, title) => ({ title, area: 'allgemein', perspective: persp, link: 'https://x.de/' + n, source: persp, summary: '' });
  const c = { ...cfg, maxPerAreaPerDay: 2 };
  const fetched = [
    mk(1, 'Mitte', 'Alpha Bravo Charlie Delta'), mk(2, 'Mitte', 'Echo Foxtrot Golf Hotel'),
    mk(3, 'Rechts', 'Indigo Juliett Kilo Lima')
  ];
  const t = buildTopics(fetched, [], c, '2026-12-15');
  assert.deepEqual(t.flatMap((x) => x.perspectives.map((p) => p.p)).sort(), ['Mitte', 'Rechts']);
});
test('Zusatz-Beiträge (extra) werden nie eigenes Thema, ergänzen aber ein Thema', () => {
  const mk = (n, persp, title, extra) => ({ title, area: 'allgemein', perspective: persp, link: 'https://x.de/' + n, source: persp, summary: '', extra });
  const fetched = [
    mk(1, 'Mitte', 'Bundestag beschließt Haushalt: Kanzler lobt Einigung', false),
    mk(2, 'International', 'German parliament approves budget as chancellor praises deal', true),
    mk(3, 'Rechts', 'Völlig anderes Thema über Fähren', true)
  ];
  const t = buildTopics(fetched, [], cfg, '2026-12-15');
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].perspectives.map((p) => p.p).sort(), ['International', 'Mitte']);
});
test('coverage zählt Perspektiven je Bereich', () => {
  const t = [{ date: 'd', area: 'ai', kind: 'topic', perspectives: [{ p: 'Mitte' }, { p: 'Konservativ' }] }, { date: 'd', area: 'ai', kind: 'topic', perspectives: [{ p: 'Mitte' }] }];
  const c = coverage(t, 'd');
  assert.equal(c.rows.ai.n, 2);
  assert.equal(c.rows.ai.p.Mitte, 2);
  assert.equal(c.rows.ai.p.Rechts, 1);
  assert.equal(c.avg, 1.5);
});
test('interleave mischt abwechselnd', () => {
  assert.deepEqual(interleave([['a1', 'a2'], ['b1'], ['c1', 'c2']]), ['a1', 'b1', 'c1', 'a2', 'c2']);
});
test('merge: 5 Tage Archiv, Handpflege gewinnt', () => {
  const mk = (id, date, title = id) => ({ id, date, title, perspectives: [] });
  const out = merge({
    manual: [mk('m', '2026-12-15', 'manuell')],
    previous: [mk('m', '2026-12-15', 'alt'), mk('d11', '2026-12-11'), mk('d10', '2026-12-10'), mk('d14', '2026-12-14')],
    fresh: [], today: '2026-12-15', archiveDays: 5
  });
  assert.deepEqual(out.map((t) => t.id).sort(), ['d11', 'd14', 'm']);
  assert.equal(out.find((t) => t.id === 'm').title, 'manuell');
  assert.equal(daysBetween('2026-12-10', '2026-12-15'), 5);
});

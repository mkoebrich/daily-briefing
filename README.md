# Dein Briefing

Endliches Tagesbriefing als iPhone-PWA: 30 Minuten, dann „Du bist durch“. Vanilla HTML/CSS/JS, keine Abhängigkeiten, kein Konto, kein Sync.

## Verhalten
- Timer zählt nur, solange die App sichtbar ist (pausiert im Hintergrund). Stand liegt mit Datum in `localStorage`, neuer Tag = neuer Start.
- Nach 30 Minuten ersetzt der feste Zustand „Du bist durch“ alle Inhalte. „Heute zurücksetzen“ ist immer sichtbar.
- Perspektiv-Tabs entstehen nur aus echten Quellen (Perspektive, Quellenname und https-Link nötig). Ohne Quelle kein Tab.
- Archiv: 5 Tage. Offline: zuletzt geladene Inhalte (Service Worker + localStorage).

## Inhalte pflegen
- `data/manual.json`: von Hand gepflegte Themen (aktuell leer, Beispiel im Feld `_hinweis`). Platzhalter (`seed: true`) werden nie angezeigt.
- `data/sources.json`: Feeds, Blocklisten (Junge Freiheit, Tichys Einblick u. a.), Themenfilter (Wetter, Klima, Sport, Lotto), Paywall-Muster. Feeds mit `verify: true` sind ungeprüfte URLs.
- `node tools/update.mjs` erzeugt `data/content.json` (`--offline` nur Handpflege). `node --test tools/update.test.mjs` führt die Tests aus.
- `.github/workflows/update.yml` läuft morgens und abends (05:00/16:00 UTC) und committet `content.json`.

## Hosting
Statisch, z. B. GitHub Pages. Auf dem iPhone in Safari öffnen, Teilen, „Zum Home-Bildschirm“.
Nach Änderungen an Shell-Dateien `VERSION` in `sw.js` erhöhen.

## GitHub Pages einrichten
1. Neues Repo anlegen und den Inhalt dieses Ordners ins Wurzelverzeichnis pushen.
2. Settings → Pages → Source: „Deploy from a branch“, Branch `main`, Ordner `/ (root)`.
3. Settings → Actions → General → Workflow permissions: „Read and write permissions“.
4. Actions → „Inhalte aktualisieren“ → „Run workflow“. Das Log zeigt, welche Feeds antworten (`verify: true` = ungeprüft).
5. Die App unter `https://<name>.github.io/<repo>/` in Safari öffnen, dann „Zum Home-Bildschirm“.

## Social-Konten (Bluesky, Mastodon)
Einzelne Konten laufen wie normale Feeds in `data/sources.json`, nur die ausgewählten, kein Timeline-Feed:
- Bluesky: `https://bsky.app/profile/<handle>/rss`
- Mastodon: `https://<instanz>/@<name>.rss`

Vorlagen mit `enabled: false` sind schon eingetragen. Handle eintragen, `enabled` auf `true`, Perspektive und Bereich setzen. Mit `requireLink: true` erscheinen nur Posts mit Link auf einen Artikel. X hat keine freien Feeds und ist nicht angebunden.

## Bewertung (👍/👎)
An jedem Thema gibt es 👍 und 👎. Die Wahl gilt für die **Quelle** der gerade gewählten Perspektive und liegt nur lokal auf dem Gerät (`localStorage`, bleibt über Tage erhalten, wird von „Heute zurücksetzen“ nicht gelöscht):
- 👍: Karten dieser Quelle erscheinen im Bereich weiter oben.
- 👎 → „Weniger davon“: höchstens eine Karte dieser Quelle pro Bereich, ganz unten.
- 👎 → „Nicht mehr zeigen“: Quelle wird ausgeblendet. Einstellungen → „Deine Auswahl“ macht das rückgängig.

## Perspektiven und Quellen
Tabs: Links | Mitte | Rechts | Fachlich | International. Alle fünf Tabs sind immer sichtbar. Ohne echten Beitrag (Quelle + Link) für diese Perspektive ist der Tab ausgegraut und nicht wählbar, ein Platzhalter erscheint nie. Startansicht ist Mitte, sonst der erste vorhandene Tab.
- Links: taz. Mitte: Tagesschau, rbb24. Rechts: Welt (Plus-Artikel per URL-Muster ausgefiltert), Achgut, Tichys Einblick, NIUS. Fachlich: OpenAI News, Pitchfork, heise und netzpolitik (Mastodon). International: Guardian.
- Von dir freigegeben: Tichys Einblick und NIUS. Gesperrt bleiben u. a. Junge Freiheit.
- Podcast-Vorlagen (Cicero, Stimmen der Kulturwissenschaften, BR „50 Jahre HipHop“) stehen deaktiviert in `sources.json`. Feed-URL eintragen, `enabled: true` setzen. Die bpb-Reihe „gestern ist jetzt“ ist laut bpb abgeschlossen (2020 bis 2023) und taugt nicht als laufender Feed.
- Mit `verify: true` markierte URLs sind ungeprüft. Das Actions-Log zeigt pro Feed „N Einträge“ oder „FEHLER“.

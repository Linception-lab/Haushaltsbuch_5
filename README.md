# Haushaltsbuch / Depot-Dashboard

Persönliches Haushaltsbuch und Depot-Tracker für den Browser – **komplett lokal**, ohne Konto, ohne Server, ohne Tracker.
Alle Daten bleiben im `localStorage` deines Browsers.

## Funktionen

- **Depots** (z. B. ING, Trade Republic): Depotwert, Rendite p. a. (XIRR), Positionen, Einzahlungen, PDF-Import von Depotauszügen
- **Konten**: Buchungen, Kategorien, Daueraufträge und ETF-Sparpläne (werden automatisch gebucht)
- **Charts** in Reitern: Verlauf, Zusammensetzung, Aufteilung, Regionen, Branchen
- **Kurse**: Kurse zu einem Datum von Hand eintragen, Depotwert aktualisieren, Wert eines ETFs/Depots zu einem Datum abfragen
- **Steuer**: Vorabpauschale-Rechner (§ 18 InvStG) mit Teilfreistellung, Freibetrag, Kirchensteuer
- **Darstellung**: Hell, Dunkel, Hochkontrast, Blaulichtfilter, legasthenie-freundliche Schrift
- **Backup**: Export/Import als JSON, CSV-Export
- Für das Handy optimiert (untere Reiterleiste, große Tippflächen)

## Starten

Die App ist eine statische Webseite – es gibt nichts zu installieren.

**Variante A – GitHub Pages (empfohlen):** Repository → *Settings → Pages → Branch `main` / Ordner `/ (root)`*.
Danach läuft die App unter `https://<dein-name>.github.io/<repo>/` in Safari/Brave/Chrome. Dein Browser speichert die Daten lokal;
auf GitHub liegen nur der Code und Demodaten.

**Variante B – lokal:** Ordner herunterladen und in einem Terminal `python3 -m http.server 8000` ausführen,
dann `http://localhost:8000` öffnen. (`index.html` direkt per Doppelklick zu öffnen funktioniert für die meisten Funktionen,
der PDF-Import braucht aber einen kleinen Webserver.)

## Datenschutz

- Keine Cloud, keine Analyse, keine Cookies. Beim Öffnen werden **keine** Netzwerkanfragen gemacht.
- Die mitgelieferten Daten sind **Demodaten** (fiktive Fonds). Eigene Daten trägst du ein, importierst PDFs oder ein Backup.
- Einzige optionale Netzwerkfunktion: *Kurse → Online-Abgleich*. Sie läuft nur auf Knopfdruck mit Zustimmungs-Häkchen und sendet
  ausschließlich das Kurs-Symbol (z. B. `EUNL.DE`) an Yahoo Finance – keine Bestände, Beträge oder Konten.
  Viele Browser blockieren diesen Abruf; Alternative: Kurse von Hand eintragen oder eine CSV importieren.

## Dateien

| Datei | Inhalt |
|---|---|
| `index.html` | Grundgerüst |
| `style.css` | Design und Themes |
| `app.js` | gesamte Logik |
| `plotly.min.js`, `pdf.min.js`, `pdf.worker.min.js` | mitgelieferte Bibliotheken (siehe `THIRD_PARTY_NOTICES.md`) |

## Hinweise

Keine Anlage-, Rechts- oder Steuerberatung. Berechnungen sind vereinfachte Näherungen; maßgeblich sind die Unterlagen deiner Bank
und des Finanzamts. Der Basiszins im Vorabpauschale-Rechner ist änderbar (2023 2,55 %, 2024 2,29 %, 2025 2,53 %, 2026 3,20 %).
Sichere deine Daten regelmäßig über *Backup exportieren*, denn Browserdaten können gelöscht werden.

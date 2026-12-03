(function () {
  // Urspruengliche Seiten-Quelle sichern, BEVOR irgendetwas gerendert wird (fuer den Download-Button)

  // ---- Theme (Hell / Dunkel) ----
  const VALID_THEMES = ["light", "dark"];
  function getTheme() {
    const saved = localStorage.getItem("theme");
    return VALID_THEMES.includes(saved) ? saved : "light";
  }
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.querySelectorAll("#themeSwitcher button").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-theme-value") === theme);
    });
  }
  applyTheme(getTheme());

  let activeTab = "overview";
  let chartTab = "verlauf";
  let accChartTab = "balance";
  let currentDepot = localStorage.getItem("ui:currentDepot") || "combined";
  let chartRange = "max"; // "1d" | "1w" | "1m" | "6m" | "1y" | "3y" | "max" | "custom"
  let customRangeFrom = null;
  let customRangeTo = null;
  let depFilterState = { year: todayIsoLocal().slice(0, 4), month: todayIsoLocal().slice(5, 7) };
  let txnFilterState = { query: "", year: todayIsoLocal().slice(0, 4), month: todayIsoLocal().slice(5, 7) };

  // Berechnet [von, bis] (ISO-Datumsstrings) fuer die Plotly xaxis.range je nach gewaehltem Zeitraum.
  // Gibt null zurueck fuer "max" (kein Zoom, Plotly skaliert automatisch auf alle Daten).
  function computeChartXRange(latestDateIso) {
    if (chartRange === "custom") {
      return (customRangeFrom && customRangeTo) ? [customRangeFrom, customRangeTo] : null;
    }
    if (chartRange === "max" || !latestDateIso) return null;
    const end = new Date(latestDateIso);
    const start = new Date(end);
    switch (chartRange) {
      case "1d": start.setDate(start.getDate() - 1); break;
      case "1w": start.setDate(start.getDate() - 7); break;
      case "1m": start.setMonth(start.getMonth() - 1); break;
      case "6m": start.setMonth(start.getMonth() - 6); break;
      case "1y": start.setFullYear(start.getFullYear() - 1); break;
      case "3y": start.setFullYear(start.getFullYear() - 3); break;
      default: return null;
    }
    return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
  }

  function rangeSelectorHtml() {
    const ranges = [["1d", "1T"], ["1w", "1W"], ["1m", "1M"], ["6m", "6M"], ["1y", "1J"], ["3y", "3J"], ["max", "MAX"]];
    return `
      <div class="range-selector">
        <div class="range-buttons">
          ${ranges.map(([key, label]) => `<button class="range-btn ${chartRange === key ? "active" : ""}" data-range="${key}">${label}</button>`).join("")}
        </div>
        <div class="range-custom">
          📅 <input type="date" id="rangeFrom" value="${customRangeFrom || ""}"> – <input type="date" id="rangeTo" value="${customRangeTo || ""}">
        </div>
      </div>`;
  }




  // ============================================================
  // Regionen-/Branchengewichtung. Referenzwerte: oeffentliche MSCI-Factsheets
  // (MSCI World Index, MSCI Emerging Markets IMI). Welche Position welcher Vorlage
  // entspricht, legst du in der App fest (Reiter "Daten") - nur lokal gespeichert.
  // ============================================================
  const MSCI_WORLD_REGIONS = { "Nordamerika": 75.8, "Europa": 15.7, "Japan": 5.7, "Asien-Pazifik (ex Japan)": 2.5, "Sonstige": 0.3 };
  const MSCI_WORLD_SECTORS = { "Technologie": 30.3, "Finanzen": 15.9, "Industrie": 11.6, "Gesundheitswesen": 9.1, "Zyklische Konsumgüter": 8.9, "Kommunikation": 8.1, "Basiskonsumgüter": 5.0, "Energie": 3.6, "Grundstoffe": 3.3, "Versorger": 2.6, "Immobilien": 1.7 };
  const MSCI_EM_REGIONS = { "Asien (Schwellenländer)": 80, "EMEA (Schwellenländer)": 13, "Lateinamerika": 7 };
  const MSCI_EM_SECTORS = { "Technologie": 37, "Finanzen": 20, "Zyklische Konsumgüter": 10, "Kommunikation": 8, "Industrie": 6, "Grundstoffe": 5, "Energie": 5, "Basiskonsumgüter": 4, "Gesundheitswesen": 3, "Versorger": 1.5, "Immobilien": 0.5 };
  const REGION_PRESETS = { "MSCI World": MSCI_WORLD_REGIONS, "MSCI Emerging Markets": MSCI_EM_REGIONS };
  ["Nordamerika", "Europa", "Japan", "Asien-Pazifik (ex Japan)", "Asien (Schwellenländer)", "EMEA (Schwellenländer)", "Lateinamerika", "Sonstige"].forEach((r) => { REGION_PRESETS[r] = { [r]: 100 }; });
  const SECTOR_PRESETS = { "MSCI World": MSCI_WORLD_SECTORS, "MSCI Emerging Markets": MSCI_EM_SECTORS };
  Object.keys(MSCI_WORLD_SECTORS).forEach((r) => { SECTOR_PRESETS[r] = { [r]: 100 }; });
  function loadWeightAssign() {
    const r = storage.get("weightassign");
    if (!r) return {};
    try { return JSON.parse(r.value); } catch (e) { return {}; }
  }
  function saveWeightAssign(map) { storage.set("weightassign", JSON.stringify(map)); }
  function presetGuess(name) {
    if (/msci\s*world/i.test(name || "")) return "MSCI World";
    if (/emerging|schwellen/i.test(name || "")) return "MSCI Emerging Markets";
    return "";
  }
  function currentPreset(kind, pos, assign) {
    const a = assign[pos.ISIN] && assign[pos.ISIN][kind];
    return a !== undefined ? a : presetGuess(pos.Bezeichnung);
  }
  function weightsMap(kind, positions) {
    const presets = kind === "region" ? REGION_PRESETS : SECTOR_PRESETS;
    const assign = loadWeightAssign();
    const out = {};
    for (const p of positions) {
      const key = currentPreset(kind, p, assign);
      if (key && presets[key]) out[p.ISIN] = presets[key];
    }
    return out;
  }
  function renderWeightAssignHtml(positions) {
    const assign = loadWeightAssign();
    const opts = (presets, sel) => '<option value="">– nicht zugeordnet –</option>'
      + Object.keys(presets).map((k) => '<option value="' + escHtml(k) + '"' + (k === sel ? " selected" : "") + ">" + escHtml(k) + "</option>").join("");
    const rows = positions.filter((p) => p.Stueck > 0.0001).map((p) =>
      '<div class="wa-row"><div class="wa-name">' + escHtml(p.Bezeichnung) + '<span class="ku-isin">' + p.ISIN + "</span></div>"
      + '<select class="wa-select" data-isin="' + p.ISIN + '" data-kind="region" aria-label="Region">' + opts(REGION_PRESETS, currentPreset("region", p, assign)) + "</select>"
      + '<select class="wa-select" data-isin="' + p.ISIN + '" data-kind="sector" aria-label="Branche">' + opts(SECTOR_PRESETS, currentPreset("sector", p, assign)) + "</select></div>").join("");
    return `
        <div class="card">
          <h2>🌍 Regionen &amp; Branchen zuordnen</h2>
          <p class="lead">Für die Charts „Regionen“ und „Branchen“: Was entspricht jede Position? Index-ETFs bekommen die MSCI-Verteilung, Einzelaktien einfach ein Land bzw. eine Branche.</p>
          ${rows || '<div class="empty">Keine aktiven Positionen.</div>'}
        </div>`;
  }

  // pdf.js braucht einen Web-Worker. Damit auch der komplett offline funktioniert (keine
  // CDN-URL), ist der Worker-Code als <script type="javascript/worker"> mit eingebettet
  // (wird vom Browser nicht ausgefuehrt) und wird hier zur Laufzeit in eine Blob-URL
  // umgewandelt - funktioniert wie eine normale workerSrc-URL, aber komplett lokal.
  // Defensiv in try/catch: schlaegt das aus irgendeinem Grund fehl, soll nur der
  // PDF-Import betroffen sein, nicht die gesamte App-Initialisierung.
  try {
    const embedded = document.getElementById("pdfWorkerSrc");
    if (embedded) {
      const workerBlob = new Blob([embedded.textContent], { type: "text/javascript" });
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);
    } else {
      pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.js";
    }
  } catch (e) {
    console.warn("pdf.js-Worker konnte nicht initialisiert werden, PDF-Import evtl. eingeschraenkt:", e);
  }

  // ============================================================
  // Lokaler Speicher (localStorage)
  // ============================================================
  const storage = {
    get(key) {
      const v = localStorage.getItem(key);
      return v === null ? null : { key, value: v };
    },
    set(key, value) {
      localStorage.setItem(key, value);
      return { key, value };
    },
    remove(key) {
      localStorage.removeItem(key);
    },
    list(prefix) {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) keys.push(k);
      }
      return keys;
    },
  };

  function loadSnapshots(depot) {
    const keys = storage.list(depot + ":snapshot:");
    const out = {};
    for (const k of keys) {
      const res = storage.get(k);
      if (res) {
        try { const snap = JSON.parse(res.value); out[snap.date] = snap; } catch (e) {}
      }
    }
    return out;
  }
  function saveSnapshot(depot, snap) { storage.set(depot + ":snapshot:" + snap.date, JSON.stringify(snap)); }
  function deleteSnapshot(depot, iso) { storage.remove(depot + ":snapshot:" + iso); }

  function loadDeposits(depot) {
    const res = storage.get(depot + ":deposits");
    if (!res) return [];
    try { return JSON.parse(res.value); } catch (e) { return []; }
  }
  function saveDeposits(depot, list) { storage.set(depot + ":deposits", JSON.stringify(list)); }

  function loadCurrentPrices(depot) {
    const res = storage.get(depot + ":currentPrices");
    if (!res) return {};
    try { return JSON.parse(res.value); } catch (e) { return {}; }
  }
  function saveCurrentPrices(depot, prices) { storage.set(depot + ":currentPrices", JSON.stringify(prices)); }

  // ============================================================
  // Manuell hinzugefuegte Aktien-/ETF-Positionen (z.B. Einzelkaeufe, die nicht ueber
  // PDF-Import oder Sparplan-Einzahlungen erfasst wurden). Werden additiv auf den
  // aktuellen Stand des Depots angewendet - die historischen Stichtage bleiben unveraendert.
  // ============================================================
  function loadManualPositions(depot) {
    const res = storage.get(depot + ":manualPositions");
    if (!res) return [];
    try { return JSON.parse(res.value); } catch (e) { return []; }
  }
  function saveManualPositions(depot, list) { storage.set(depot + ":manualPositions", JSON.stringify(list)); }

  function applyManualPositions(snapshot, manualPositions, currentPrices) {
    if (!snapshot || !manualPositions.length) return snapshot;
    const posByIsin = {};
    for (const p of snapshot.positions) posByIsin[p.ISIN] = { ...p };
    for (const m of manualPositions) {
      // Fuer die Bewertung den AKTUELLEN Kurs (aus "Aktuelle Kurse") nutzen, falls vorhanden -
      // sonst friert die Position sonst dauerhaft auf dem Kaufpreis ein und zeigt spaeter nicht
      // den korrekten Wert an, selbst wenn der Kurs in der Zwischenzeit aktualisiert wurde.
      const price = (currentPrices && currentPrices[m.ISIN] != null) ? currentPrices[m.ISIN] : m.Kurs;
      if (posByIsin[m.ISIN]) {
        const newStueck = posByIsin[m.ISIN].Stueck + m.Stueck;
        posByIsin[m.ISIN].Stueck = newStueck;
        posByIsin[m.ISIN].Kurswert = newStueck * price;
      } else {
        posByIsin[m.ISIN] = { Bezeichnung: m.Bezeichnung, ISIN: m.ISIN, WKN: "", Stueck: m.Stueck, Kurswert: m.Stueck * price };
      }
    }
    return { ...snapshot, positions: Object.values(posByIsin) };
  }


  // ============================================================
  // Depot-Konfiguration (ING DiBa / Trade Republic) + Migration
  // ============================================================
  const DEPOTS = {
    ing: {
      label: "ING DiBa",
      supportsPdfUpload: true,
    },
    tr: {
      label: "Trade Republic",
      supportsPdfUpload: false,
    },
  };

  // ============================================================
  // Konten (Haushaltsbuch) - Girokonten/Tagesgeld, getrennt von den Wertpapierdepots.
  // Startsalden beginnen bei 0. Eigene Werte stellst du in der App ein
  // (Konto > Buchungen > "Startsaldo festlegen"); sie werden nur lokal im Browser gespeichert.
  // ============================================================
  const DEFAULT_START_DATE = new Date().getFullYear() + "-01-01";
  const ACCOUNTS = {
    acc_ing_giro: { label: "ING DiBa Girokonto", icon: "💳", startBalance: 0, startDate: DEFAULT_START_DATE },
    acc_ing_extra: { label: "ING DiBa Extra-Konto", icon: "💰", startBalance: 0, startDate: DEFAULT_START_DATE },
    acc_tr_giro: { label: "Trade Republic Girokonto", icon: "📱", startBalance: 0, startDate: DEFAULT_START_DATE },
  };
  const ACCOUNT_DEFAULTS = JSON.parse(JSON.stringify(ACCOUNTS));
  function applyStoredAccountStarts() {
    for (const id of Object.keys(ACCOUNTS)) {
      const r = storage.get("accstart:" + id);
      if (!r) continue;
      try {
        const v = JSON.parse(r.value);
        if (typeof v.startBalance === "number" && v.startDate) { ACCOUNTS[id].startBalance = v.startBalance; ACCOUNTS[id].startDate = v.startDate; }
      } catch (e) { /* ignorieren */ }
    }
  }
  applyStoredAccountStarts();
  const EXPENSE_CATEGORIES = ["Lebensmittel", "Miete/Wohnen", "Transport", "Freizeit & Hobby", "Shopping", "Gesundheit", "Versicherung", "Abo/Streaming", "Restaurant/Café", "Sonstiges"];
  const INCOME_CATEGORIES = ["Gehalt", "Nebeneinkommen", "Erstattung", "Geschenk", "Sonstiges"];

  // Migriert Daten aus der Vor-Multi-Depot-Version (unpraefixierte Keys) nach "ing:",
  // damit bereits gespeicherte Nutzerdaten beim Update nicht verloren gehen.
  function migrateLegacyDataToIng() {
    const legacySnapKeys = storage.list("snapshot:").filter((k) => !k.includes(":snapshot:"));
    if (legacySnapKeys.length && storage.list("ing:snapshot:").length === 0) {
      for (const k of legacySnapKeys) {
        const res = storage.get(k);
        if (res) storage.set("ing:" + k, res.value);
      }
    }
    const legacyDeposits = storage.get("deposits");
    if (legacyDeposits && storage.get("ing:deposits") === null) storage.set("ing:deposits", legacyDeposits.value);
    const legacyPrices = storage.get("currentPrices");
    if (legacyPrices && storage.get("ing:currentPrices") === null) storage.set("ing:currentPrices", legacyPrices.value);
  }

  // ============================================================
  // Konten: Storage, Salden, Wiederkehrende Buchungen (Daueraufträge)
  // ============================================================
  function loadAccountTransactions(accountId) {
    const res = storage.get(accountId + ":transactions");
    if (!res) return [];
    try { return JSON.parse(res.value); } catch (e) { return []; }
  }
  function saveAccountTransactions(accountId, list) {
    storage.set(accountId + ":transactions", JSON.stringify(list.sort((a, b) => a.date.localeCompare(b.date))));
  }
  function loadRecurringRules(accountId) {
    const res = storage.get(accountId + ":recurring");
    if (!res) return [];
    try { return JSON.parse(res.value); } catch (e) { return []; }
  }
  function saveRecurringRules(accountId, list) { storage.set(accountId + ":recurring", JSON.stringify(list)); }

  function computeAccountBalance(accountId, atDateIso) {
    const cfg = ACCOUNTS[accountId];
    const txns = loadAccountTransactions(accountId);
    const relevant = atDateIso ? txns.filter((t) => t.date <= atDateIso) : txns;
    return cfg.startBalance + relevant.reduce((s, t) => s + t.amount, 0);
  }

  function isAccountId(key) { return Object.prototype.hasOwnProperty.call(ACCOUNTS, key); }

  // Fuegt Betrag amount (positiv=Einnahme, negativ=Ausgabe/Abgang) einer einzelnen
  // Buchung zu einem Konto hinzu.
  function addAccountTransaction(accountId, txn) {
    const list = loadAccountTransactions(accountId);
    list.push(txn);
    saveAccountTransactions(accountId, list);
  }

  // Loescht eine Buchung samt ihrer Gegenseite: bei Umbuchungen auch die Gegenbuchung im
  // anderen Konto, bei Depot-Einzahlungen auch die zugehoerige Einzahlung im Depot.
  function deleteAccountTransactionCascade(accountId, id) {
    const txns = loadAccountTransactions(accountId);
    const t = txns.find((x) => x.id === id);
    if (!t) return;
    saveAccountTransactions(accountId, txns.filter((x) => x.id !== id));
    if (t.type === "transfer_out" || t.type === "transfer_in") {
      const otherId = t.link && t.link.accountId;
      if (otherId && ACCOUNTS[otherId] && otherId !== accountId) {
        const other = loadAccountTransactions(otherId);
        let match = t.pairId ? other.filter((x) => x.pairId === t.pairId) : [];
        if (!match.length) {
          // Altbestand ohne Verknuepfung: gleiche Eckdaten (Datum, gegenlaeufiger Betrag, Verweis auf dieses Konto)
          const wantType = t.type === "transfer_out" ? "transfer_in" : "transfer_out";
          const m = other.find((x) => !x.pairId && x.type === wantType && x.date === t.date
            && Math.abs(x.amount + t.amount) < 0.005 && x.link && x.link.accountId === accountId);
          if (m) match = [m];
        }
        if (match.length) saveAccountTransactions(otherId, other.filter((x) => match.indexOf(x) < 0));
      }
    }
    if (t.type === "invest_out") {
      for (const depotKey of Object.keys(DEPOTS)) {
        const deps = loadDeposits(depotKey);
        const rest = deps.filter((d) => d.id !== "acc-" + t.id);
        if (rest.length !== deps.length) saveDeposits(depotKey, rest);
      }
    }
  }
  // Umgekehrt: wird eine aus einem Konto stammende Depot-Einzahlung geloescht, verschwindet auch die Kontobuchung
  function removeAccountTransactionEverywhere(txnId) {
    for (const accId of Object.keys(ACCOUNTS)) {
      const list = loadAccountTransactions(accId);
      const rest = list.filter((x) => x.id !== txnId);
      if (rest.length !== list.length) saveAccountTransactions(accId, rest);
    }
  }

  // Loest eine ISIN zu ihrer Bezeichnung im jeweiligen Depot auf (fuer Notiztexte).
  function resolveDepotIsinName(depotKey, isin) {
    if (!isin) return null;
    const data = loadSingleDepotData(depotKey);
    const positions = (data.latestReal || data.latest || {}).positions || [];
    const pos = positions.find((p) => p.ISIN === isin);
    return pos ? pos.Bezeichnung : isin;
  }

  // Verarbeitet eine "Umbuchung" oder "Depot-Einzahlung": bucht auf dem Quellkonto ab
  // und je nach Ziel entweder auf dem Zielkonto zu, oder legt automatisch eine
  // Einzahlung im Zieldepot an (Integration mit der bestehenden Einzahlungs-Verwaltung).
  function processTransfer(sourceAccountId, amount, date, note, targetAccountId, targetDepot, targetIsin, recurringId) {
    const txnId = uid();
    // Zielbeschreibung (Depot + ggf. konkretes ETF) fuer die Buchungs-Notiz - damit in der
    // Kontohistorie immer sichtbar ist, WOHIN eine Einzahlung/ein Sparplan tatsaechlich floss,
    // nicht nur dass es "irgendeine" Depot-Einzahlung war.
    let targetDesc = null;
    if (targetDepot) {
      const etfName = targetIsin ? resolveDepotIsinName(targetDepot, targetIsin) : null;
      targetDesc = etfName ? `${DEPOTS[targetDepot].label}: ${etfName}` : `${DEPOTS[targetDepot].label} (gesamtes Portfolio)`;
    }
    const sourceNote = targetDepot
      ? (note ? `${note} – Einzahlung in ${targetDesc}` : `Einzahlung in ${targetDesc}`)
      : (note || `Umbuchung zu ${ACCOUNTS[targetAccountId].label}`);
    addAccountTransaction(sourceAccountId, {
      id: txnId, date, amount: -Math.abs(amount),
      type: targetDepot ? "invest_out" : "transfer_out",
      category: targetDepot ? "Depot-Einzahlung" : "Umbuchung",
      note: sourceNote,
      link: targetDepot ? { depot: targetDepot, isin: targetIsin || null } : { accountId: targetAccountId },
      pairId: txnId,
      recurringId: recurringId || undefined,
    });
    if (targetAccountId) {
      addAccountTransaction(targetAccountId, {
        id: uid(), date, amount: Math.abs(amount), type: "transfer_in", category: "Umbuchung",
        note: note || `Umbuchung von ${ACCOUNTS[sourceAccountId].label}`, link: { accountId: sourceAccountId },
        pairId: txnId,
        recurringId: recurringId || undefined,
      });
    }
    if (targetDepot) {
      const deposits = loadDeposits(targetDepot);
      deposits.push({
        id: "acc-" + txnId, date, amount: Math.abs(amount),
        note: note || `Von ${ACCOUNTS[sourceAccountId].label}`, isin: targetIsin || null,
      });
      saveDeposits(targetDepot, deposits);
    }
  }

  // Korrigiert einzelne (nicht doppelte) Dauerauftrags-Buchungen, deren Datum durch den
  // fruehreren Zeitzonen-Bug einen Kalendertag zu frueh gespeichert wurde (z.B. Regel auf
  // Tag 1 gestellt, aber am 30./31. abgebucht statt am 1.). Der alte Bug hat das Datum
  // IMMER konsequent genau einen Tag zu frueh formatiert (nie mehr, nie weniger) - daher
  // reicht ein gezielter "+1 Tag"-Fix, wenn genau dieses Muster erkannt wird. Korrigiert
  // auch das Datum der verknuepften Depot-Einzahlung, damit beide konsistent bleiben.
  function fixMisdatedRecurringTransactions(accountId) {
    const rules = loadRecurringRules(accountId);
    const ruleById = {};
    for (const r of rules) ruleById[r.id] = r;
    const txns = loadAccountTransactions(accountId);
    const correctedTxnIds = {}; // alte txnId -> neues Datum
    let touched = false;
    for (const t of txns) {
      if (!t.recurringId) continue;
      const rule = ruleById[t.recurringId];
      if (!rule) continue;
      const wantDay = Math.min(rule.dayOfMonth, 28);
      const d = parseIsoLocal(t.date);
      if (d.getDate() === wantDay) continue;
      const shifted = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      if (shifted.getDate() === wantDay) {
        t.date = fmtIsoLocal(shifted);
        correctedTxnIds[t.id] = t.date;
        touched = true;
      }
    }
    if (!touched) return;
    saveAccountTransactions(accountId, txns);
    for (const depotKey of Object.keys(DEPOTS)) {
      const deposits = loadDeposits(depotKey);
      let depotTouched = false;
      for (const dep of deposits) {
        const txnId = dep.id.startsWith("acc-") ? dep.id.slice(4) : null;
        if (txnId && correctedTxnIds[txnId]) { dep.date = correctedTxnIds[txnId]; depotTouched = true; }
      }
      if (depotTouched) saveDeposits(depotKey, deposits);
    }
  }

  // Entfernt doppelte Dauerauftrags-Buchungen (gleiche Regel + gleiches Datum mehrfach
  // gebucht), die durch den fruehreren Zeitzonen-Bug in der Faelligkeitsberechnung
  // entstanden sein koennen, inkl. der zugehoerigen Depot-Einzahlungen. Selbstheilend -
  // laeuft bei jedem Render und findet nach der ersten Bereinigung normalerweise nichts
  // mehr, kostet also praktisch nichts.
  function dedupeRecurringTransactions(accountId) {
    const txns = loadAccountTransactions(accountId);
    const seenKeys = new Set();
    const keepTxns = [];
    const removedIds = [];
    for (const t of txns) {
      if (t.recurringId) {
        const key = t.recurringId + "|" + t.date;
        if (seenKeys.has(key)) { removedIds.push(t.id); continue; }
        seenKeys.add(key);
      }
      keepTxns.push(t);
    }
    if (!removedIds.length) return;
    saveAccountTransactions(accountId, keepTxns);
    // Zugehoerige Depot-Einzahlungen (bei "invest"-Daueraufträgen ueber processTransfer
    // angelegt, ID-Schema "acc-<txnId>") ebenfalls entfernen, sonst bleibt das eingezahlte
    // Kapital im Depot weiterhin verfaelscht.
    const removedDepositIds = new Set(removedIds.map((id) => "acc-" + id));
    for (const depotKey of Object.keys(DEPOTS)) {
      const deposits = loadDeposits(depotKey);
      const cleanedDeposits = deposits.filter((d) => !removedDepositIds.has(d.id));
      if (cleanedDeposits.length !== deposits.length) saveDeposits(depotKey, cleanedDeposits);
    }
  }

  // Stellt sicher, dass "lastProcessed" jeder Regel exakt zum juengsten tatsaechlich
  // vorhandenen Buchungsdatum passt - wichtig nach dem Bereinigen von Dubletten, damit
  // kuenftige Faelligkeiten korrekt weitergezaehlt werden statt erneut auszuloesen.
  function syncLastProcessed(accountId) {
    const txns = loadAccountTransactions(accountId);
    const maxDateByRule = {};
    for (const t of txns) {
      if (!t.recurringId) continue;
      if (!maxDateByRule[t.recurringId] || t.date > maxDateByRule[t.recurringId]) maxDateByRule[t.recurringId] = t.date;
    }
    const rules = loadRecurringRules(accountId);
    let changed = false;
    for (const rule of rules) {
      const maxDate = maxDateByRule[rule.id];
      if (maxDate && rule.lastProcessed !== maxDate) { rule.lastProcessed = maxDate; changed = true; }
    }
    if (changed) saveRecurringRules(accountId, rules);
  }

  // Erzeugt faellige Buchungen aus aktiven Daueraufträgen bis heute (einmalig pro
  // Faelligkeit, ueber "lastProcessed" nachverfolgt). Wird bei jedem Start/Render geprueft.
  // Unterstuetzt "expense"/"income" (einfache Kontobuchung) sowie "invest" (ETF-Sparplan:
  // belastet das Konto und legt automatisch eine Einzahlung im Zieldepot an).
  function processRecurringRules() {
    const todayIso = todayIsoLocal();
    for (const accountId of Object.keys(ACCOUNTS)) {
      fixMisdatedRecurringTransactions(accountId);
      dedupeRecurringTransactions(accountId);
      syncLastProcessed(accountId);
      const rules = loadRecurringRules(accountId);
      let changed = false;
      for (const rule of rules) {
        if (!rule.active) continue;
        // Wichtig: konsequent mit lokalen Datums-Helfern arbeiten (nicht new Date(isoString),
        // das als UTC interpretiert wird, gemischt mit new Date(y,m,d), das lokale Zeit ist -
        // dieser Mix fuehrte dazu, dass ein Dauerauftrag mit Faelligkeitstag = heutigem Tag
        // faelschlich erst einen Monat spaeter ausgefuehrt wurde).
        const cursor = rule.lastProcessed ? parseIsoLocal(rule.lastProcessed) : parseIsoLocal(rule.startDate || todayIso);
        // naechste Faelligkeit: gleicher Tag-im-Monat, nach dem zuletzt verarbeiteten Datum
        let next;
        if (!rule.lastProcessed) {
          // erste Faelligkeit: im Startmonat, falls Starttag schon erreicht (auch wenn er
          // heute ist), sonst naechster Monat
          next = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(rule.dayOfMonth, 28));
          if (fmtIsoLocal(next) < fmtIsoLocal(cursor)) next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, Math.min(rule.dayOfMonth, 28));
        } else {
          next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, Math.min(rule.dayOfMonth, 28));
        }
        let guard = 0;
        while (fmtIsoLocal(next) <= todayIso && guard < 240) {
          const dateIso = fmtIsoLocal(next);
          if (rule.type === "invest") {
            processTransfer(accountId, Math.abs(rule.amount), dateIso, rule.label + " (Dauerauftrag)", null, rule.targetDepot, rule.targetIsin, rule.id);
          } else {
            addAccountTransaction(accountId, {
              id: uid(), date: dateIso, amount: rule.amount, type: rule.amount < 0 ? "expense" : "income",
              category: rule.category, note: rule.label + " (Dauerauftrag)", recurringId: rule.id,
            });
          }
          rule.lastProcessed = dateIso;
          changed = true;
          next = new Date(next.getFullYear(), next.getMonth() + 1, Math.min(rule.dayOfMonth, 28));
          guard++;
        }
        // Kein Popup mehr bei Ausfuehrung - die Buchung ist bereits in der Historie sichtbar
        // (mit "(Dauerauftrag)"-Notiz bzw. Badge), das reicht als Nachweis.
      }
      if (changed) saveRecurringRules(accountId, rules);
    }
  }

  // ============================================================
  // Helpers
  // ============================================================
  function parseDeNumber(s) {
    if (s == null) return null;
    const clean = String(s).trim().replace(/\./g, "").replace(",", ".");
    const v = parseFloat(clean);
    return isNaN(v) ? null : v;
  }
  function fmtEur(value) {
    return value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  }
  function fmtPct(value) {
    return (value >= 0 ? "+" : "") + value.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " %";
  }

  // ============================================================
  // CSV-Gesamtexport (Depot-Positionen, Einzahlungen, Kontobuchungen, Daueraufträge)
  // ============================================================
  function csvEscape(value) {
    const str = value === null || value === undefined ? "" : String(value);
    if (str.includes(";") || str.includes('"') || str.includes("\n")) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }
  function csvNum(value) {
    if (value === null || value === undefined || isNaN(value)) return "";
    return value.toFixed(2).replace(".", ",");
  }
  const TXN_TYPE_LABEL_CSV = { expense: "Ausgabe", income: "Einnahme", transfer_out: "Umbuchung (ab)", transfer_in: "Umbuchung (zu)", invest_out: "Depot-Einzahlung (ab)" };

  function buildFullCsv() {
    const headers = ["Bereich", "Konto/Depot", "Datum", "Typ", "Bezeichnung", "ISIN", "Stück", "Kurs (EUR)", "Betrag (EUR)", "Kategorie", "Notiz/Quelle"];
    const rows = [headers];

    // Depots: Positionen aus allen gespeicherten Stichtagen
    for (const depotKey of Object.keys(DEPOTS)) {
      const snapshotsObj = loadSnapshots(depotKey);
      const isoSorted = Object.keys(snapshotsObj).sort();
      for (const iso of isoSorted) {
        const snap = snapshotsObj[iso];
        for (const p of snap.positions) {
          rows.push(["Depot", DEPOTS[depotKey].label, iso, "Position", p.Bezeichnung, p.ISIN, String(p.Stueck).replace(".", ","), csvNum(p.Stueck ? p.Kurswert / p.Stueck : null), csvNum(p.Kurswert), "", snap.source || ""]);
        }
      }
      const latestPositions = isoSorted.length ? snapshotsObj[isoSorted[isoSorted.length - 1]].positions : [];
      for (const d of loadDeposits(depotKey).sort((a, b) => a.date.localeCompare(b.date))) {
        const target = d.isin ? (latestPositions.find((p) => p.ISIN === d.isin)?.Bezeichnung || d.isin) : "Gesamtes Depot";
        rows.push(["Depot", DEPOTS[depotKey].label, d.date, "Einzahlung", target, d.isin || "", "", "", csvNum(d.amount), "", d.note || ""]);
      }
    }

    // Konten: Buchungen und Daueraufträge
    for (const accId of Object.keys(ACCOUNTS)) {
      for (const t of loadAccountTransactions(accId).sort((a, b) => a.date.localeCompare(b.date))) {
        rows.push(["Konto", ACCOUNTS[accId].label, t.date, TXN_TYPE_LABEL_CSV[t.type] || t.type, "", "", "", "", csvNum(t.amount), t.category || "", (t.note || "") + (t.recurringId ? " (Dauerauftrag)" : "")]);
      }
      for (const r of loadRecurringRules(accId)) {
        rows.push(["Konto", ACCOUNTS[accId].label, r.startDate, "Dauerauftrag-Regel", r.label, "", "", "", csvNum(r.amount), r.category || "", `Tag ${r.dayOfMonth} im Monat, ${r.active ? "aktiv" : "pausiert"}`]);
      }
    }

    return rows.map((row) => row.map(csvEscape).join(";")).join("\r\n");
  }

  function exportFullCsv() {
    const csv = "\uFEFF" + buildFullCsv(); // BOM fuer korrekte Umlaut-Darstellung in Excel
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `depot-konten-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  function deDateToISO(ddmmyyyy) {
    const [d, m, y] = ddmmyyyy.split(".");
    return `${y}-${m}-${d}`;
  }
  function isoToDisplay(iso) {
    const [y, m, d] = iso.split("-");
    return `${d}.${m}.${y}`;
  }
  // ---- Lokale (nicht UTC-verschobene) Datums-Helfer ----
  // Wichtig: new Date().toISOString() bzw. new Date("YYYY-MM-DD") arbeiten mit UTC. In
  // Deutschland (UTC+1/+2) kann das dazu fuehren, dass ein Datumsvergleich um wenige Stunden
  // "kippt" - z.B. bei Daueraufträgen, deren Faelligkeitstag auf den heutigen Tag faellt.
  // Diese Helfer rechnen konsequent mit dem lokalen Kalendertag, ohne UTC-Konvertierung.
  function todayIsoLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function parseIsoLocal(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function fmtIsoLocal(dateObj) {
    return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, "0")}-${String(dateObj.getDate()).padStart(2, "0")}`;
  }
  // Berechnet eine synthetische "Heute"-Momentaufnahme: nimmt den letzten ECHTEN
  // (aus PDF importierten) Stichtag als Basis, addiert alle seither erfassten
  // Einzahlungen (proportional zur damaligen Depot-Aufteilung investiert, bewertet
  // zu den aktuellen Kursen) und bewertet die Bestandspositionen ebenfalls neu.
  function computeTodaySnapshot(realSnapshots, deposits, currentPrices) {
    if (!realSnapshots.length) return null;
    const base = realSnapshots[realSnapshots.length - 1];
    const baseTotal = base.positions.reduce((s, p) => s + p.Kurswert, 0);
    if (!baseTotal) return null;

    const hasAnyPrice = base.positions.some((p) => currentPrices[p.ISIN] != null);
    const laterDeposits = deposits.filter((d) => d.date > base.date);
    if (!hasAnyPrice && !laterDeposits.length) return null; // nichts zu aktualisieren

    const todayIso = todayIsoLocal();
    if (todayIso <= base.date) return null;

    const stueckByIsin = {};
    for (const p of base.positions) stueckByIsin[p.ISIN] = p.Stueck;

    for (const dep of laterDeposits) {
      if (dep.isin && stueckByIsin[dep.isin] != null) {
        // Gezielt in ein bestimmtes ETF investiert
        const p = base.positions.find((x) => x.ISIN === dep.isin);
        const price = currentPrices[dep.isin] || p.Kurswert / p.Stueck;
        if (price) stueckByIsin[dep.isin] += dep.amount / price;
      } else {
        // Kein Ziel-ETF angegeben: proportional zur damaligen Depot-Aufteilung
        for (const p of base.positions) {
          const weight = p.Kurswert / baseTotal;
          const amount = dep.amount * weight;
          const price = currentPrices[p.ISIN] || p.Kurswert / p.Stueck;
          if (price) stueckByIsin[p.ISIN] += amount / price;
        }
      }
    }

    const positions = base.positions.map((p) => {
      const price = currentPrices[p.ISIN] || p.Kurswert / p.Stueck;
      const stueck = stueckByIsin[p.ISIN];
      return { Bezeichnung: p.Bezeichnung, ISIN: p.ISIN, WKN: p.WKN, Stueck: stueck, Kurswert: stueck * price };
    });

    return {
      date: todayIso, dateDisplay: isoToDisplay(todayIso), positions,
      source: laterDeposits.length
        ? `aktualisiert mit aktuellen Kursen + ${laterDeposits.length} Einzahlung(en) seit ${isoToDisplay(base.date)}`
        : "aktualisiert mit aktuellen Kursen",
      synthetic: true,
    };
  }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function isMobile() { return window.innerWidth < 480; }

  function getPlotColors() {
    const cs = getComputedStyle(document.documentElement);
    return {
      font: cs.getPropertyValue("--plot-font").trim() || "#1e293b",
      grid: cs.getPropertyValue("--plot-grid").trim() || "#e5e9f0",
      card: cs.getPropertyValue("--card").trim() || "#ffffff",
      accent: cs.getPropertyValue("--accent").trim() || "#1b57a6",
      muted: cs.getPropertyValue("--muted").trim() || "#64748b",
      // dezente, themenabhaengige Diagrammfarben (siehe style.css: --chart-*)
      palette: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => cs.getPropertyValue("--chart-" + i).trim() || "#6b8cb8"),
      line: cs.getPropertyValue("--chart-line").trim() || "#3f68a3",
      pos: cs.getPropertyValue("--chart-pos").trim() || "#5f9a78",
      neg: cs.getPropertyValue("--chart-neg").trim() || "#c07a7a",
      warn: cs.getPropertyValue("--chart-warn").trim() || "#c9a35c",
      mutedLine: cs.getPropertyValue("--chart-muted").trim() || "#a7b0bd",
    };
  }

  // Hex-Farbe (#rrggbb) -> rgba(...) mit Deckkraft (fuer Flaechenfuellungen)
  function hexToRgba(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
    if (!m) return "rgba(27,87,166," + alpha + ")";
    const n = parseInt(m[1], 16);
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
  }

  function mergeDeep(target, source) {
    const out = Array.isArray(target) ? target.slice() : Object.assign({}, target);
    for (const key of Object.keys(source || {})) {
      const sv = source[key];
      if (sv && typeof sv === "object" && !Array.isArray(sv) && target && typeof target[key] === "object" && !Array.isArray(target[key])) {
        out[key] = mergeDeep(target[key], sv);
      } else {
        out[key] = sv;
      }
    }
    return out;
  }

  // Einheitliches, ruhiges Chart-Styling fuer alle Diagramme:
  // - deutsche Zahlenformate (Komma als Dezimal-, Punkt als Tausendertrenner)
  // - dezente Gitterlinien, keine Null-/Achsenlinien, grosszuegige Raender
  // - dragmode:false -> Diagramme "fangen" keine Wisch-Gesten mehr ab (Seite scrollt
  //   auf dem Handy ruhig weiter, Tippen zeigt weiterhin die Werte)
  // - keine Plotly-Werkzeugleiste, kein Scroll-/Doppelklick-Zoom
  function proPlot(id, traces, layout, config) {
    const pc = getPlotColors();
    const mob = isMobile();
    const fs = mob ? 11 : 12;
    const axisBase = {
      showline: false, zeroline: false, ticks: "", gridcolor: pc.grid, gridwidth: 1,
      color: pc.muted, automargin: true, fixedrange: true, tickfont: { size: mob ? 10 : 11.5, color: pc.muted },
    };
    const base = {
      separators: ",.",
      font: { family: "Inter, -apple-system, 'Segoe UI', Roboto, sans-serif", size: fs, color: pc.font },
      paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
      dragmode: false,
      hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: fs }, align: "left" },
      legend: { orientation: "h", yanchor: "bottom", y: 1.02, xanchor: "left", x: 0, bgcolor: "rgba(0,0,0,0)", font: { color: pc.font, size: mob ? 10.5 : 12 }, itemdoubleclick: false },
      hovermode: "closest",
    };
    const merged = mergeDeep(base, layout || {});
    for (const ax of ["xaxis", "yaxis", "yaxis2"]) {
      if (merged[ax] === undefined && ax !== "xaxis" && ax !== "yaxis") continue;
      const given = merged[ax] || {};
      const extra = {};
      if (given.type === "date") {
        extra.tickformat = "%m.%Y"; extra.hoverformat = "%d.%m.%Y";
        extra.showspikes = true; extra.spikemode = "across"; extra.spikethickness = 1;
        extra.spikecolor = pc.muted; extra.spikedash = "dot"; extra.spikesnap = "cursor";
      }
      merged[ax] = mergeDeep(mergeDeep(axisBase, extra), given);
    }
    // Ueberschreibt bewusst Alt-Werte aus den Einzelaufrufen, damit alles einheitlich wirkt
    merged.plot_bgcolor = "rgba(0,0,0,0)";
    merged.paper_bgcolor = "rgba(0,0,0,0)";
    const cfg = Object.assign({ displaylogo: false, responsive: true, displayModeBar: false, scrollZoom: false, doubleClick: false }, config || {});
    const el = document.getElementById(id);
    if (!el) return;
    // Diagramme in gerade ausgeblendeten Unter-Reitern haben Breite 0 -> erst zeichnen,
    // wenn der Reiter geoeffnet wird (flushPendingCharts).
    if (el.offsetWidth === 0) { pendingCharts[id] = [traces, merged, cfg]; return; }
    delete pendingCharts[id];
    return Plotly.newPlot(id, traces, merged, cfg);
  }
  const pendingCharts = {};
  function flushPendingCharts() {
    for (const id of Object.keys(pendingCharts)) {
      const el = document.getElementById(id);
      if (el && el.offsetWidth > 0) {
        const args = pendingCharts[id];
        delete pendingCharts[id];
        Plotly.newPlot(id, args[0], args[1], args[2]);
      }
    }
  }

  // ============================================================
  // XIRR (interner Zinsfuss unter Beruecksichtigung der Zeitpunkte)
  // ============================================================
  function xirr(cashflows) {
    if (cashflows.length < 2) return null;
    const sorted = [...cashflows].sort((a, b) => a.date - b.date);
    const t0 = sorted[0].date;
    const msPerYear = 365.25 * 24 * 3600 * 1000;
    const years = sorted.map((cf) => (cf.date - t0) / msPerYear);
    const amounts = sorted.map((cf) => cf.amount);
    if (years[years.length - 1] <= 0) return null;

    function npv(rate) {
      let sum = 0;
      for (let i = 0; i < amounts.length; i++) sum += amounts[i] / Math.pow(1 + rate, years[i]);
      return sum;
    }
    function dnpv(rate) {
      let sum = 0;
      for (let i = 0; i < amounts.length; i++) {
        if (years[i] === 0) continue;
        sum += (-years[i] * amounts[i]) / Math.pow(1 + rate, years[i] + 1);
      }
      return sum;
    }

    let rate = 0.1;
    let converged = false;
    for (let i = 0; i < 200; i++) {
      const f = npv(rate);
      const df = dnpv(rate);
      if (Math.abs(df) < 1e-12) break;
      let newRate = rate - f / df;
      if (newRate <= -0.999999) newRate = -0.999999 + 1e-6;
      if (Math.abs(newRate - rate) < 1e-9) { rate = newRate; converged = true; break; }
      rate = newRate;
    }
    if (converged && isFinite(rate) && Math.abs(npv(rate)) < 1) return rate;

    // Fallback: Bisektion
    let lo = -0.9999, hi = 10;
    let flo = npv(lo), fhi = npv(hi);
    if (flo * fhi > 0) {
      hi = 100;
      fhi = npv(hi);
      if (flo * fhi > 0) return null;
    }
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      const fmid = npv(mid);
      if (Math.abs(fmid) < 1e-6) return mid;
      if (flo < 0 === fmid < 0) { lo = mid; flo = fmid; } else { hi = mid; }
    }
    return (lo + hi) / 2;
  }

  function computeXirrPct(deposits, currentValue, currentDateIso) {
    if (!deposits.length) return null;
    const cashflows = deposits.map((d) => ({ date: new Date(d.date), amount: -Math.abs(d.amount) }));
    cashflows.push({ date: new Date(currentDateIso), amount: currentValue });
    const r = xirr(cashflows);
    return r == null ? null : r * 100;
  }

  // Schaetzt Ein-/Auszahlungen automatisch aus den Stueckzahl-Aenderungen zwischen
  // aufeinanderfolgenden Stichtagen (Naeherung: Kauf-/Verkaufspreis = Kurs am jeweiligen
  // Stichtag). Ersetzt keine echten Transaktionsdaten, dient aber als automatische
  // Rendite-Schaetzung, wenn keine Einzahlungen manuell erfasst wurden.
  function estimateCashflowsFromSnapshots(snapshots) {
    const cashflows = [];
    for (let i = 1; i < snapshots.length; i++) {
      const prev = snapshots[i - 1], curr = snapshots[i];
      const prevByIsin = {}; for (const p of prev.positions) prevByIsin[p.ISIN] = p;
      const currByIsin = {}; for (const p of curr.positions) currByIsin[p.ISIN] = p;
      const allIsins = new Set([...Object.keys(prevByIsin), ...Object.keys(currByIsin)]);
      let periodFlow = 0;
      for (const isin of allIsins) {
        const pPrev = prevByIsin[isin], pCurr = currByIsin[isin];
        const sPrev = pPrev ? pPrev.Stueck : 0;
        const sCurr = pCurr ? pCurr.Stueck : 0;
        const delta = sCurr - sPrev;
        if (Math.abs(delta) < 1e-9) continue;
        if (delta > 0) {
          const price = pCurr.Stueck ? pCurr.Kurswert / pCurr.Stueck : null;
          if (price != null) periodFlow += -(delta * price); // Investition = negativer Cashflow
        } else {
          const refPos = pPrev || pCurr;
          const price = refPos.Stueck ? refPos.Kurswert / refPos.Stueck : null;
          if (price != null) periodFlow += -delta * price; // Verkauf = positiver Cashflow
        }
      }
      if (Math.abs(periodFlow) > 0.01) cashflows.push({ date: curr.date, amount: periodFlow });
    }
    return cashflows;
  }

  function computeEstimatedXirrPct(snapshots, currentValue, currentDateIso) {
    if (snapshots.length < 2) return null;
    const cashflows = estimateCashflowsFromSnapshots(snapshots).map((c) => ({ date: new Date(c.date), amount: c.amount }));
    if (!cashflows.length) return null;
    cashflows.push({ date: new Date(currentDateIso), amount: currentValue });
    const r = xirr(cashflows);
    return r == null ? null : r * 100;
  }

  // Rendite p.a. (IRR) an JEDEM Stichtag entlang der Zeitachse – nutzt echte Einzahlungen,
  // falls vorhanden, sonst die automatisch geschaetzten Cashflows aus den Stueckzahl-Aenderungen.
  // Berechnet die gemischte Regionen- bzw. Branchengewichtung des Gesamtportfolios,
  // indem die Positions-Gewichtung mit der Index-Zusammensetzung des jeweiligen ETF
  // gewichtet und aufsummiert wird.
  function computeBlendedBreakdown(positions, weightsByIsin) {
    const total = positions.reduce((s, p) => s + p.Kurswert, 0);
    if (!total) return [];
    const blended = {};
    let unmapped = 0;
    for (const p of positions) {
      const posWeight = p.Kurswert / total;
      const refWeights = weightsByIsin[p.ISIN];
      if (!refWeights) { unmapped += posWeight; continue; }
      for (const [key, pct] of Object.entries(refWeights)) {
        blended[key] = (blended[key] || 0) + posWeight * (pct / 100);
      }
    }
    if (unmapped > 0.0001) blended["Unbekannt / nicht zugeordnet"] = (blended["Unbekannt / nicht zugeordnet"] || 0) + unmapped;
    return Object.entries(blended)
      .map(([label, frac]) => ({ label, pct: frac * 100 }))
      .sort((a, b) => b.pct - a.pct);
  }

  function renditeTrajectory(snapshots, deposits) {
    const useManual = deposits.length > 0;
    let baseCashflows;
    if (useManual) {
      baseCashflows = deposits.map((d) => ({ date: d.date, amount: -Math.abs(d.amount) }));
    } else {
      baseCashflows = estimateCashflowsFromSnapshots(snapshots).map((c) => ({ date: c.date, amount: c.amount }));
      // Startwert des ersten Stichtags als angenommene Ersteinlage behandeln (sonst kein Cashflow vor Punkt 1)
      if (snapshots.length) {
        const firstValue = snapshots[0].positions.reduce((s, p) => s + p.Kurswert, 0);
        if (firstValue > 0) baseCashflows.unshift({ date: snapshots[0].date, amount: -firstValue });
      }
    }
    baseCashflows.sort((a, b) => a.date.localeCompare(b.date));

    return snapshots.map((snap) => {
      const value = snap.positions.reduce((s, p) => s + p.Kurswert, 0);
      const relevant = baseCashflows.filter((c) => c.date <= snap.date);
      if (!relevant.length) return { date: snap.date, pct: null };
      const cfs = relevant.map((c) => ({ date: new Date(c.date), amount: c.amount }));
      cfs.push({ date: new Date(snap.date), amount: value });
      const r = xirr(cfs);
      return { date: snap.date, pct: r == null ? null : r * 100 };
    });
  }

  // ============================================================
  // PDF-Textextraktion (Zeilen-Rekonstruktion aus Textfragmenten)
  // ============================================================
  async function extractTextFromPDF(uint8data) {
    const pdf = await pdfjsLib.getDocument({ data: uint8data }).promise;
    let fullText = "";
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const items = content.items
        .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 10 }))
        .filter((it) => it.str.length > 0);
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines = [];
      let currentLine = [];
      let lastY = null;
      for (const it of items) {
        if (lastY === null || Math.abs(it.y - lastY) > it.h * 0.5) {
          if (currentLine.length) lines.push(currentLine);
          currentLine = [it];
          lastY = it.y;
        } else {
          currentLine.push(it);
        }
      }
      if (currentLine.length) lines.push(currentLine);
      for (const line of lines) {
        line.sort((a, b) => a.x - b.x);
        let lineText = "";
        let lastEndX = null;
        for (const it of line) {
          if (lastEndX !== null && it.x - lastEndX > it.h * 0.28) lineText += " ";
          lineText += it.str;
          lastEndX = it.x + it.w;
        }
        fullText += lineText + "\n";
      }
    }
    return fullText;
  }

  // ============================================================
  // Positions-/Datumsparser (getestet gegen echte ING-Depotauszuege)
  // ============================================================
  const POSITION_LINE_RE = /^\s*([\d.,]+)\s+Stück\s+(.+?)\s+([\d.,]+)\s+EUR\s+([\d.,]+)\s+EUR\s*$/gm;
  const ISIN_WKN_RE = /ISIN\s*\(WKN\)\s*:\s*([A-Z]{2}[A-Z0-9]{9}\d)\s*\(([^)]+)\)/g;
  const ISIN_ONLY_RE = /\b[A-Z]{2}[A-Z0-9]{9}\d\b/;
  const NUMBER_RE = /-?\d{1,3}(?:\.\d{3})*(?:,\d+)?/g;
  const DEPOTAUSZUG_DATE_RE = /Depotauszug per\s*(\d{2})\.(\d{2})\.(\d{4})/;
  const JAHRESDEPOT_DATE_RE = /zum\s*(\d{2})\.(\d{2})\.(\d{4})\s*abgeschlossene/;
  const LETTER_DATE_RE = /Datum:\s*(\d{2})\.(\d{2})\.(\d{4})/;
  const GESAMTKURSWERT_RE = /Gesamtkurswert\s+([\d.,]+)\s*EUR/;

  function parsePositionsIngFormat(text) {
    const headers = [...text.matchAll(POSITION_LINE_RE)];
    const isins = [...text.matchAll(ISIN_WKN_RE)];
    if (!headers.length || headers.length !== isins.length) return [];
    return headers.map((h, i) => ({
      Bezeichnung: h[2].trim(), ISIN: isins[i][1], WKN: isins[i][2],
      Stueck: parseDeNumber(h[1]), Kurswert: parseDeNumber(h[4]),
    }));
  }
  function parsePositionsFallback(text) {
    const rows = [];
    for (const line of text.split("\n")) {
      const isinMatch = ISIN_ONLY_RE.exec(line);
      ISIN_ONLY_RE.lastIndex = 0;
      if (!isinMatch) continue;
      const withoutIsin = line.slice(0, isinMatch.index) + " " + line.slice(isinMatch.index + isinMatch[0].length);
      const numbers = [...withoutIsin.matchAll(NUMBER_RE)].map((m) => parseDeNumber(m[0])).filter((v) => v != null);
      if (numbers.length < 2) continue;
      const name = line.slice(0, isinMatch.index).trim().replace(/^[-|\s]+/, "");
      const kurswert = numbers.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
      rows.push({ Bezeichnung: name || "Unbekannt", ISIN: isinMatch[0], WKN: "", Stueck: numbers[0], Kurswert: kurswert });
    }
    const byIsin = {};
    for (const r of rows) if (!byIsin[r.ISIN] || Math.abs(r.Kurswert) > Math.abs(byIsin[r.ISIN].Kurswert)) byIsin[r.ISIN] = r;
    return Object.values(byIsin);
  }
  function guessDate(text) {
    let m = DEPOTAUSZUG_DATE_RE.exec(text);
    if (m) return `${m[1]}.${m[2]}.${m[3]}`;
    m = JAHRESDEPOT_DATE_RE.exec(text);
    if (m) return `${m[1]}.${m[2]}.${m[3]}`;
    m = LETTER_DATE_RE.exec(text);
    if (m) return `${m[1]}.${m[2]}.${m[3]}`;
    return null;
  }

  // ============================================================
  // UI: Log
  // ============================================================
  const logEl = document.getElementById("log");
  let logClearTimer = null;
  function logStatus(msg, level) {
    const div = document.createElement("div");
    div.className = "log-entry " + (level || "info");
    div.textContent = msg;
    logEl.prepend(div);
    while (logEl.children.length > 4) logEl.removeChild(logEl.lastChild);
    if (logClearTimer) clearTimeout(logClearTimer);
    logClearTimer = setTimeout(() => {
      logEl.innerHTML = "";
      logClearTimer = null;
    }, 20000);
  }

  // ============================================================
  // Backup Export/Import (Nutzerdaten, umfasst Depots UND Konten). Top-Level-Funktionen,
  // damit sie von den statischen Header-Buttons (ueberleben Re-Renders) genutzt werden
  // koennen, unabhaengig davon welches Depot/welcher Tab gerade aktiv ist.
  // ============================================================
  function runBackupExport() {
    let json, filename;
    try {
      const backup = {
        ing: { snapshots: loadSnapshots("ing"), deposits: loadDeposits("ing"), currentPrices: loadCurrentPrices("ing") },
        tr: { snapshots: loadSnapshots("tr"), deposits: loadDeposits("tr"), currentPrices: loadCurrentPrices("tr") },
        accounts: {},
        exportedAt: new Date().toISOString(),
        version: 2,
        symbols: loadSymbols(),
        weightAssign: loadWeightAssign(),
        accountStarts: {},
        priceHistory: {},
      };
      backup.ing.manualPositions = loadManualPositions("ing");
      backup.tr.manualPositions = loadManualPositions("tr");
      for (const accId of Object.keys(ACCOUNTS)) {
        const r = storage.get("accstart:" + accId);
        if (r) { try { backup.accountStarts[accId] = JSON.parse(r.value); } catch (e) { /* ignorieren */ } }
      }
      for (const k of storage.list("pricehist:")) {
        const r = storage.get(k);
        if (r) { try { backup.priceHistory[k.slice("pricehist:".length)] = JSON.parse(r.value); } catch (e) { /* ignorieren */ } }
      }
      for (const accId of Object.keys(ACCOUNTS)) {
        backup.accounts[accId] = { transactions: loadAccountTransactions(accId), recurring: loadRecurringRules(accId) };
      }
      json = JSON.stringify(backup, null, 2);
      filename = `depot-backup-${new Date().toISOString().slice(0, 10)}.json`;
    } catch (err) {
      logStatus(`✗ Backup konnte nicht erstellt werden: ${err.message || err}`, "error");
      return;
    }

    // Wichtig: Fallback-Bereich SOFORT und synchron anzeigen, bevor irgendetwas Asynchrones
    // versucht wird. So ist garantiert, dass immer ein funktionierender Weg sichtbar ist,
    // selbst wenn Teilen/Download in einem eingebetteten Browser (z. B. "Documents") lautlos
    // haengen bleiben oder fehlschlagen.
    showBackupFallback(json, filename);

    // Zusaetzlich versuchen: klassischer Blob-Download (funktioniert in normalen Browsern).
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { /* ignorieren, Fallback-Bereich ist bereits sichtbar */ }

    // Zusaetzlich versuchen: native Teilen-Funktion, mit Timeout abgesichert, falls die
    // Promise in manchen In-App-Browsern nie aufgeloest wird (haengen bleibt).
    try {
      if (navigator.canShare && navigator.share) {
        const file = new File([json], filename, { type: "application/json" });
        if (navigator.canShare({ files: [file] })) {
          const sharePromise = navigator.share({ files: [file], title: "Depot-Backup" });
          Promise.race([
            sharePromise,
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
          ])
            .then(() => logStatus("✓ Teilen-Dialog geöffnet.", "success"))
            .catch(() => { /* stumm ignorieren, z.B. AbortError oder Timeout */ });
        }
      }
    } catch (err) { /* ignorieren */ }
  }

  function showBackupFallback(json, filename) {
    const box = document.getElementById("backupFallback");
    if (!box) return;
    const b64 = btoa(unescape(encodeURIComponent(json)));
    const dataUrl = `data:application/json;charset=utf-8;base64,${b64}`;
    box.innerHTML = `
      <div class="bf-title">Falls sich nichts automatisch öffnet oder herunterlädt:</div>
      <div class="bf-hint">
        Tippe <b>lange</b> auf den Link unten und wähle „Link herunterladen" bzw. „In Dateien sichern" –
        das funktioniert meist auch in eingebetteten Browsern (z. B. in der App „Documents"), wenn der normale
        Download nicht startet. Alternativ: Text unten kopieren und in einer neuen Datei (z. B. in der
        Dateien-App) als <span class="mono">${filename}</span> speichern.
      </div>
      <a class="btn" href="${dataUrl}" download="${filename}">⬇ ${filename} (lange drücken zum Speichern)</a>
      <div class="bf-actions">
        <button class="btn" id="bfCopyBtn" type="button">📋 Text kopieren</button>
      </div>
      <textarea id="bfTextarea" readonly onclick="this.select()">${json.replace(/</g, "&lt;")}</textarea>
    `;
    box.style.display = "block";
    const copyBtn = document.getElementById("bfCopyBtn");
    const textarea = document.getElementById("bfTextarea");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(json);
          } else {
            textarea.select();
            document.execCommand("copy");
          }
          logStatus("✓ Backup-Text in die Zwischenablage kopiert.", "success");
        } catch (err) {
          textarea.select();
          logStatus("Kopieren fehlgeschlagen – Text ist markiert, bitte manuell kopieren.", "warn");
        }
      });
    }
    if (box.scrollIntoView) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function runBackupImport(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const backup = JSON.parse(text);
      // Neues Format: { ing: {...}, tr: {...} }. Altes Einzeldepot-Format (vor Multi-Depot) wird als "ing" interpretiert.
      const depotsInBackup = (backup.ing || backup.tr) ? backup : { ing: backup };
      let totalSnaps = 0, totalDeps = 0;
      for (const depotKey of ["ing", "tr"]) {
        const d = depotsInBackup[depotKey];
        if (!d) continue;
        if (d.snapshots) for (const iso in d.snapshots) { saveSnapshot(depotKey, d.snapshots[iso]); totalSnaps++; }
        if (d.deposits) {
          const existing = loadDeposits(depotKey);
          const existingIds = new Set(existing.map((x) => x.id));
          const merged = existing.concat(d.deposits.filter((x) => !existingIds.has(x.id)));
          saveDeposits(depotKey, merged);
          totalDeps += d.deposits.length;
        }
        if (d.currentPrices) saveCurrentPrices(depotKey, { ...loadCurrentPrices(depotKey), ...d.currentPrices });
        if (Array.isArray(d.manualPositions)) {
          const list = loadManualPositions(depotKey);
          for (const m of d.manualPositions) {
            const i = list.findIndex((x) => x.ISIN === m.ISIN);
            if (i >= 0) list[i] = m; else list.push(m);
          }
          saveManualPositions(depotKey, list);
        }
      }
      // Ab Backup-Version 2: Startsalden, Kursverlaeufe, Symbole, Regionen-/Branchen-Zuordnung
      if (backup.accountStarts) {
        for (const accId of Object.keys(ACCOUNTS)) {
          const v = backup.accountStarts[accId];
          if (v && typeof v.startBalance === "number" && v.startDate) {
            ACCOUNTS[accId].startBalance = v.startBalance; ACCOUNTS[accId].startDate = v.startDate;
            storage.set("accstart:" + accId, JSON.stringify(v));
          }
        }
      }
      if (backup.priceHistory) for (const isin of Object.keys(backup.priceHistory)) savePriceHistory(isin, backup.priceHistory[isin]);
      if (backup.symbols) saveSymbols(Object.assign({}, loadSymbols(), backup.symbols));
      if (backup.weightAssign) saveWeightAssign(Object.assign({}, loadWeightAssign(), backup.weightAssign));
      let totalTxns = 0;
      if (backup.accounts) {
        for (const accId of Object.keys(ACCOUNTS)) {
          const a = backup.accounts[accId];
          if (!a) continue;
          if (a.transactions) {
            const existing = loadAccountTransactions(accId);
            const existingIds = new Set(existing.map((x) => x.id));
            const merged = existing.concat(a.transactions.filter((x) => !existingIds.has(x.id)));
            saveAccountTransactions(accId, merged);
            totalTxns += a.transactions.length;
          }
          if (a.recurring) {
            const existingR = loadRecurringRules(accId);
            const existingRIds = new Set(existingR.map((x) => x.id));
            saveRecurringRules(accId, existingR.concat(a.recurring.filter((x) => !existingRIds.has(x.id))));
          }
        }
      }
      logStatus(`✓ Backup importiert (${totalSnaps} Stichtage, ${totalDeps} Einzahlungen, ${totalTxns} Kontobuchungen).`, "success");
      renderDashboard();
    } catch (err) {
      logStatus(`✗ Backup konnte nicht importiert werden: ${err.message || err}`, "error");
    }
  }

  // ============================================================
  // Datei-Verarbeitung
  // ============================================================
  async function processFile(file) {
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      logStatus(`✗ ${file.name}: keine PDF-Datei, übersprungen.`, "error");
      return;
    }
    logStatus(`Lese ${file.name} …`, "info");
    try {
      const buf = await file.arrayBuffer();
      const text = await extractTextFromPDF(new Uint8Array(buf));
      let rows = parsePositionsIngFormat(text);
      if (!rows.length) rows = parsePositionsFallback(text);
      if (!rows.length) {
        logStatus(`⚠ ${file.name}: keine Positionen erkannt. Format evtl. abweichend.`, "warn");
        return;
      }
      const dateStr = guessDate(text);
      const isoDate = dateStr ? deDateToISO(dateStr) : new Date(file.lastModified).toISOString().slice(0, 10);
      const totalErkannt = rows.reduce((s, r) => s + r.Kurswert, 0);
      const gm = GESAMTKURSWERT_RE.exec(text);
      let matchNote = "", level = "success";
      if (gm) {
        const gesamtPdf = parseDeNumber(gm[1]);
        const diff = Math.abs(gesamtPdf - totalErkannt);
        if (diff < 0.01) matchNote = " · Summe stimmt überein ✓";
        else { matchNote = ` · ⚠ Abweichung: erkannt ${totalErkannt.toFixed(2)} € vs. PDF ${gesamtPdf.toFixed(2)} €`; level = "warn"; }
      }
      saveSnapshot(currentDepot === "combined" ? "ing" : currentDepot, { date: isoDate, dateDisplay: dateStr || isoToDisplay(isoDate), positions: rows, source: file.name });
      logStatus(`✓ ${file.name}: Stichtag ${dateStr || isoToDisplay(isoDate)}, ${rows.length} Position(en)${matchNote}`, level);
    } catch (err) {
      console.error(err);
      logStatus(`✗ ${file.name}: Fehler beim Verarbeiten (${err.message || err})`, "error");
    }
  }
  async function handleFiles(fileList) {
    for (const f of Array.from(fileList)) await processFile(f);
    renderDashboard();
  }

  // ============================================================
  // Dashboard-Rendering
  // ============================================================
  const dashboardEl = document.getElementById("dashboard");
  const headerSub = document.getElementById("headerSub");

  // ============================================================
  // Datenladung: Einzeldepot oder kombinierte Ansicht (ING + Trade Republic)
  // ============================================================
  function loadSingleDepotData(depotKey) {
    const cfg = DEPOTS[depotKey];
    const snapshotsObj = loadSnapshots(depotKey);
    const isoDates = Object.keys(snapshotsObj).sort();
    const deposits = loadDeposits(depotKey).sort((a, b) => a.date.localeCompare(b.date));
    const realSnapshots = isoDates.map((iso) => snapshotsObj[iso]);
    const currentPrices = loadCurrentPrices(depotKey);
    const todaySnap = realSnapshots.length ? computeTodaySnapshot(realSnapshots, deposits, currentPrices) : null;
    const snapshots = todaySnap ? [...realSnapshots, todaySnap] : realSnapshots.slice();
    let latest = snapshots.length ? snapshots[snapshots.length - 1] : null;
    const first = snapshots.length ? snapshots[0] : null;
    let latestReal = realSnapshots.length ? realSnapshots[realSnapshots.length - 1] : null;

    const manualPositions = loadManualPositions(depotKey);
    if (manualPositions.length && latest) {
      latest = applyManualPositions(latest, manualPositions, currentPrices);
      snapshots[snapshots.length - 1] = latest;
      latestReal = todaySnap ? applyManualPositions(latestReal, manualPositions, currentPrices) : latest;
    }
    return { depot: depotKey, cfg, snapshotsObj, isoDates, deposits, realSnapshots, currentPrices, todaySnap, snapshots, latest, first, latestReal, manualPositions };
  }

  // Findet den neuesten Snapshot eines (nach Datum sortierten) Arrays mit date <= gegebenem Datum
  function snapshotAtOrBefore(sortedSnapshots, date) {
    let best = null;
    for (const s of sortedSnapshots) {
      if (s.date <= date) best = s; else break;
    }
    return best;
  }

  // Ein-/Ausblenden in der Gesamtuebersicht (Gruppen "grp:depots"/"grp:accounts" sowie einzelne Depots/Konten)
  function loadCombinedHidden() {
    try { return new Set(JSON.parse(localStorage.getItem("ui:combinedHidden") || "[]")); } catch (e) { return new Set(); }
  }
  function saveCombinedHidden(set) {
    try { localStorage.setItem("ui:combinedHidden", JSON.stringify(Array.from(set))); } catch (e) { /* ignorieren */ }
  }
  function shownDepotKeys() {
    const h = loadCombinedHidden();
    return h.has("grp:depots") ? [] : Object.keys(DEPOTS).filter((k) => !h.has(k));
  }

  function loadCombinedData() {
    const keys = shownDepotKeys();
    const parts = keys.map((k) => loadSingleDepotData(k));
    const deposits = [].concat(...parts.map((p) => p.deposits)).sort((a, b) => a.date.localeCompare(b.date));

    const allDates = Array.from(new Set([].concat(...parts.map((p) => p.snapshots.map((s) => s.date))))).sort();
    const combinedSnapshots = allDates.map((date) => {
      const posByIsin = {};
      for (const part of parts) {
        const snap = snapshotAtOrBefore(part.snapshots, date);
        if (!snap) continue;
        for (const p of snap.positions) {
          if (!posByIsin[p.ISIN]) posByIsin[p.ISIN] = { Bezeichnung: p.Bezeichnung, ISIN: p.ISIN, WKN: p.WKN || "", Stueck: 0, Kurswert: 0 };
          posByIsin[p.ISIN].Stueck += p.Stueck;
          posByIsin[p.ISIN].Kurswert += p.Kurswert;
        }
      }
      return { date, dateDisplay: isoToDisplay(date), positions: Object.values(posByIsin), source: "Kombiniert aus " + keys.map((k) => DEPOTS[k].label).join(" + ") };
    });

    const latest = combinedSnapshots.length ? combinedSnapshots[combinedSnapshots.length - 1] : null;
    const first = combinedSnapshots.length ? combinedSnapshots[0] : null;
    return {
      depot: "combined", cfg: { label: "Gesamtübersicht", supportsPdfUpload: false },
      snapshotsObj: null, isoDates: allDates, deposits, realSnapshots: combinedSnapshots, currentPrices: {},
      todaySnap: null, snapshots: combinedSnapshots, latest, first, latestReal: latest,
      _parts: parts, _keys: keys,
    };
  }

  function loadViewData() {
    return currentDepot === "combined" ? loadCombinedData() : loadSingleDepotData(currentDepot);
  }

  // ============================================================
  // Auf-/Zuklappbare Karten (Uebersichten, Graphen, Konten-Bereiche).
  // Wickelt automatisch den Inhalt jeder .card (nach der <h2>-Ueberschrift)
  // in einen umschaltbaren Body - keine Template-Aenderung pro Karte noetig.
  // Zustand wird pro Ansicht/Tab + Kartenposition gespeichert (localStorage),
  // bleibt also ueber Neuladen und Re-Renders erhalten.
  // ============================================================
  let collapsedCards = {};
  try { collapsedCards = JSON.parse(localStorage.getItem("ui:collapsedCards") || "{}"); } catch (e) { collapsedCards = {}; }
  function saveCollapsedCards() {
    try { localStorage.setItem("ui:collapsedCards", JSON.stringify(collapsedCards)); } catch (e) {}
  }
  function makeCardsCollapsible(container) {
    const scopePrefix = currentDepot + ":" + activeTab + ":";
    const cards = container.querySelectorAll(".card");
    cards.forEach((card, idx) => {
      const h2 = card.querySelector(":scope > h2");
      if (!h2) return; // Karten ohne Ueberschrift (z.B. Leer-/Ladezustaende) bleiben immer sichtbar
      const cardKey = scopePrefix + idx;
      const bodyChildren = [...card.children].filter((c) => c !== h2);
      if (!bodyChildren.length) return;
      const bodyWrap = document.createElement("div");
      bodyWrap.className = "card-body";
      bodyChildren.forEach((c) => bodyWrap.appendChild(c));
      card.appendChild(bodyWrap);

      h2.classList.add("card-toggle-header");
      const titleWrap = document.createElement("span");
      titleWrap.className = "card-title-text";
      while (h2.firstChild) titleWrap.appendChild(h2.firstChild);
      h2.appendChild(titleWrap);
      const chevron = document.createElement("span");
      chevron.className = "card-toggle-icon";
      h2.appendChild(chevron);

      const setCollapsed = (collapsed) => {
        bodyWrap.style.display = collapsed ? "none" : "";
        chevron.textContent = collapsed ? "▸" : "▾";
        h2.classList.toggle("collapsed", collapsed);
      };
      setCollapsed(!!collapsedCards[cardKey]);

      h2.addEventListener("click", () => {
        const collapsed = bodyWrap.style.display !== "none";
        setCollapsed(collapsed);
        collapsedCards[cardKey] = collapsed;
        saveCollapsedCards();
      });
    });
  }

  // Wandelt jede .note-Hinweisbox (gelbe Anmerkungen) in ein kleines tippbares
  // Icon um. Tippen zeigt die Anmerkung an, erneutes Tippen auf das Icon ODER
  // irgendwo anders auf dem Bildschirm blendet sie wieder aus.
  function makeNotesCollapsible(container) {
    container.querySelectorAll(".note").forEach((note) => {
      if (note.classList.contains("note-bubble")) return; // bereits verarbeitet
      const originalHtml = note.innerHTML;
      const wrap = document.createElement("div");
      wrap.className = "note-collapsed-wrap";
      const icon = document.createElement("button");
      icon.type = "button";
      icon.className = "note-icon-toggle";
      icon.innerHTML = "💡";
      icon.setAttribute("aria-label", "Hinweis anzeigen");
      const bubble = document.createElement("div");
      bubble.className = "note note-bubble";
      bubble.innerHTML = originalHtml;
      bubble.style.display = "none";
      wrap.appendChild(icon);
      wrap.appendChild(bubble);
      note.replaceWith(wrap);

      function closeBubble() {
        bubble.style.display = "none";
        document.removeEventListener("click", outsideClickHandler, true);
      }
      function outsideClickHandler() { closeBubble(); }

      icon.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = bubble.style.display !== "none";
        if (isOpen) {
          closeBubble();
        } else {
          bubble.style.display = "block";
          setTimeout(() => document.addEventListener("click", outsideClickHandler, true), 0);
        }
      });
      bubble.addEventListener("click", (e) => e.stopPropagation());
    });
  }

  function renderAccountView(accountId) {
    const acc = ACCOUNTS[accountId];
    const txns = loadAccountTransactions(accountId);
    const rules = loadRecurringRules(accountId);
    const todayIso = todayIsoLocal();
    const balance = computeAccountBalance(accountId, todayIso);
    const changeAbs = balance - acc.startBalance;

    headerSub.textContent = `${acc.icon} ${acc.label} · ${txns.length} Buchung(en) · Start ${isoToDisplay(acc.startDate)}: ${fmtEur(acc.startBalance)}`;

    // ---- Kontostand-Verlauf (kumuliert ab Startsaldo) ----
    const sortedTxns = [...txns].sort((a, b) => a.date.localeCompare(b.date));
    const balancePoints = [{ date: acc.startDate, balance: acc.startBalance }];
    let running = acc.startBalance;
    for (const t of sortedTxns) { running += t.amount; balancePoints.push({ date: t.date, balance: running }); }
    if (balancePoints[balancePoints.length - 1].date < todayIso) balancePoints.push({ date: todayIso, balance: running });

    // ---- Kategorien-Aufschluesselung (Ausgaben, letzte 90 Tage) ----
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 90);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    const catTotals = {};
    for (const t of txns) {
      if (t.amount < 0 && t.type === "expense" && t.date >= cutoffIso) {
        catTotals[t.category || "Sonstiges"] = (catTotals[t.category || "Sonstiges"] || 0) + Math.abs(t.amount);
      }
    }
    const catBreakdown = Object.entries(catTotals).map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);

    // ---- Buchungen-Tabelle ----
    const typeLabel = { expense: "Ausgabe", income: "Einnahme", transfer_out: "Umbuchung →", transfer_in: "Umbuchung ←", invest_out: "Depot-Einzahlung →" };
    const MONTH_NAMES = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
    const txnYears = Array.from(new Set(txns.map((t) => t.date.slice(0, 4)).concat([todayIsoLocal().slice(0, 4)])))
      .concat(txnFilterState.year !== "all" ? [txnFilterState.year] : []).filter((y, i, a) => a.indexOf(y) === i).sort().reverse();
    const txnRows = [...txns].sort((a, b) => b.date.localeCompare(a.date)).map((t) => {
      const searchText = [isoToDisplay(t.date), fmtEur(t.amount), typeLabel[t.type] || t.type, t.category || "", t.note || ""].join(" ").toLowerCase();
      return `
      <tr data-date="${t.date}" data-amount="${t.amount}" data-search="${searchText.replace(/"/g, "&quot;")}">
        <td>${isoToDisplay(t.date)}</td>
        <td class="num" style="color:${t.amount >= 0 ? "var(--positive)" : "var(--negative)"}">${t.amount >= 0 ? "+" : ""}${fmtEur(t.amount)}</td>
        <td>${typeLabel[t.type] || t.type}</td>
        <td>${t.category || ""}</td>
        <td>${t.note || ""}${t.recurringId ? ' <span class="est-badge">Dauerauftrag</span>' : ""}</td>
        <td style="text-align:right"><button class="del-btn" data-del-txn="${t.id}" title="Löschen">🗑</button></td>
      </tr>`;
    }).join("");

    // ---- Daueraufträge-Tabelle ----
    const ruleRows = rules.map((r) => {
      let targetLabel = r.category || "";
      if (r.type === "invest" && r.targetDepot) {
        const depotData = loadSingleDepotData(r.targetDepot);
        const etfName = r.targetIsin && depotData.latestReal ? (depotData.latestReal.positions.find((p) => p.ISIN === r.targetIsin) || {}).Bezeichnung : null;
        targetLabel = `📈 ${DEPOTS[r.targetDepot].label}${etfName ? " → " + etfName : " (anteilig)"}`;
      }
      return `
      <tr>
        <td>${r.label}</td>
        <td class="num" style="color:${r.amount >= 0 ? "var(--positive)" : "var(--negative)"}">${r.amount >= 0 ? "+" : ""}${fmtEur(r.amount)}</td>
        <td>${targetLabel}</td>
        <td class="num">${r.dayOfMonth}.</td>
        <td>${r.active ? "aktiv" : "pausiert"}</td>
        <td style="text-align:right">
          <button class="del-btn" data-toggle-rule="${r.id}" title="${r.active ? "Pausieren" : "Aktivieren"}">${r.active ? "⏸" : "▶️"}</button>
          <button class="del-btn" data-del-rule="${r.id}" title="Löschen">🗑</button>
        </td>
      </tr>`;
    }).join("");

    const otherAccounts = Object.keys(ACCOUNTS).filter((k) => k !== accountId);

    dashboardEl.innerHTML = `
      ${tabsHtml([["overview", "📊", "Übersicht"], ["txns", "🧾", "Buchungen"], ["rules", "🔁", "Daueraufträge"]], activeTab)}

      <div class="tab-panel" id="tab-overview" style="display:${activeTab === "overview" ? "block" : "none"}">
        <div class="hero-card">
          <div class="hero-label">${acc.icon} Kontostand · ${acc.label}</div>
          <div class="hero-value">${fmtEur(balance)}</div>
          <span class="hero-badge ${changeAbs >= 0 ? "positive" : "negative"}">${changeAbs >= 0 ? "+" : ""}${fmtEur(changeAbs)} seit ${isoToDisplay(acc.startDate)}</span>
        </div>
        <div class="card">
          ${subtabsHtml("acc", [["balance", "Kontostand"], ["cat", "Ausgaben (90 Tage)"]], accChartTab)}
          <div ${subpaneAttrs("acc", "balance", accChartTab)}>
            <div id="balanceChart"></div>
            ${rangeSelectorHtml()}
          </div>
          <div ${subpaneAttrs("acc", "cat", accChartTab)}>
            ${catBreakdown.length ? `<div id="categoryChart"></div>` : `<div class="empty" style="padding:16px">Noch keine Ausgaben in diesem Zeitraum.</div>`}
          </div>
        </div>
      </div>

      <div class="tab-panel" id="tab-txns" style="display:${activeTab === "txns" ? "block" : "none"}">
        <div class="card">
          <h2>Buchung hinzufügen</h2>
          <div class="deposit-form">
            <div class="field"><label>Datum</label><input type="date" id="txnDate" value="${todayIso}"></div>
            <div class="field"><label>Betrag (€)</label><input type="number" id="txnAmount" step="0.01" min="0" placeholder="z.B. 24,90"></div>
            <div class="field"><label>Art</label>
              <select id="txnType">
                <option value="expense">Ausgabe</option>
                <option value="income">Einnahme</option>
                <option value="transfer">Umbuchung zu anderem Konto</option>
                <option value="invest">Einzahlung in Depot (ETF Sparplan)</option>
              </select>
            </div>
            <div class="field" id="txnCategoryField"><label>Kategorie</label>
              <select id="txnCategory">${EXPENSE_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("")}</select>
            </div>
            <div class="field" id="txnTargetAccField" style="display:none"><label>Zielkonto</label>
              <select id="txnTargetAcc">${otherAccounts.map((k) => `<option value="${k}">${ACCOUNTS[k].icon} ${ACCOUNTS[k].label}</option>`).join("")}</select>
            </div>
            <div class="field" id="txnTargetDepotField" style="display:none"><label>Zieldepot</label>
              <select id="txnTargetDepot">${Object.keys(DEPOTS).map((k) => `<option value="${k}">${DEPOTS[k].label}</option>`).join("")}</select>
            </div>
            <div class="field" id="txnTargetIsinField" style="display:none"><label>Ziel-ETF</label>
              <select id="txnTargetIsin"><option value="">Gesamtes Depot (anteilig)</option></select>
            </div>
            <div class="field"><label>Notiz (optional)</label><input type="text" id="txnNote" placeholder="z.B. Wocheneinkauf"></div>
            <button class="btn primary" id="addTxnBtn">+ Buchung hinzufügen</button>
          </div>
          <div class="month-nav">
            <button class="btn" id="txnPrev" type="button" aria-label="Vorheriger Zeitraum">◀</button>
            <select id="txnMonthSel" aria-label="Monat">
              <option value="all">Ganzes Jahr</option>
              ${MONTH_NAMES.map((n, i) => `<option value="${String(i + 1).padStart(2, "0")}">${n}</option>`).join("")}
            </select>
            <select id="txnYearSel" aria-label="Jahr">
              <option value="all">Alle Jahre</option>
              ${txnYears.map((y) => `<option value="${y}">${y}</option>`).join("")}
            </select>
            <button class="btn" id="txnNext" type="button" aria-label="Nächster Zeitraum">▶</button>
          </div>
          <div class="month-summary" id="txnSummary"></div>
          <div class="txn-filter-bar">
            <input type="text" id="txnSearch" placeholder="🔍 Suche (Kategorie, Notiz, Betrag) …" value="${txnFilterState.query.replace(/"/g, "&quot;")}">
            <button class="btn" id="txnFilterReset" type="button">Aktueller Monat</button>
          </div>
          ${txns.length ? `<div class="table-wrap"><table id="txnTable">
            <thead><tr><th>Datum</th><th class="num">Betrag</th><th>Art</th><th>Kategorie</th><th>Notiz</th><th></th></tr></thead>
            <tbody>${txnRows}</tbody>
          </table></div><div class="empty" id="txnEmpty" style="display:none;padding:16px">Keine Buchungen in diesem Zeitraum.</div>` : `<div class="empty" style="padding:16px">Noch keine Buchungen.</div>`}
        </div>

        <div class="card">
          <details class="fold">
            <summary>⚙️ Startsaldo festlegen</summary>
            <div class="fold-body">
              <p class="lead">Kontostand zu einem Startdatum. Alle Buchungen danach werden darauf aufgerechnet. Wird nur lokal in deinem Browser gespeichert.</p>
              <div class="calc-grid">
                <div class="field"><label>Startdatum</label><input type="date" id="accStartDate" value="${acc.startDate}"></div>
                <div class="field"><label>Startsaldo (€)</label><input type="number" step="0.01" id="accStartBalance" value="${acc.startBalance}" inputmode="decimal"></div>
              </div>
              <button class="btn primary block" id="accStartSaveBtn" type="button">Startsaldo speichern</button>
            </div>
          </details>
        </div>

      </div>

      <div class="tab-panel" id="tab-rules" style="display:${activeTab === "rules" ? "block" : "none"}">
        <div class="card">
          <h2>Daueraufträge <span class="sub-h2">– werden automatisch monatlich gebucht</span></h2>
          <div class="deposit-form">
            <div class="field"><label>Bezeichnung</label><input type="text" id="ruleLabel" placeholder="z.B. Miete oder ETF Sparplan"></div>
            <div class="field"><label>Betrag (€)</label><input type="number" id="ruleAmount" step="0.01" min="0" placeholder="z.B. 800"></div>
            <div class="field"><label>Art</label>
              <select id="ruleType">
                <option value="expense">Ausgabe</option>
                <option value="income">Einnahme</option>
                <option value="invest">ETF Sparplan (Einzahlung in Depot)</option>
              </select>
            </div>
            <div class="field" id="ruleCategoryField"><label>Kategorie</label>
              <select id="ruleCategory">${EXPENSE_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("")}</select>
            </div>
            <div class="field" id="ruleTargetDepotField" style="display:none"><label>Zieldepot</label>
              <select id="ruleTargetDepot">${Object.keys(DEPOTS).map((k) => `<option value="${k}">${DEPOTS[k].label}</option>`).join("")}</select>
            </div>
            <div class="field" id="ruleTargetIsinField" style="display:none"><label>Ziel-ETF</label>
              <select id="ruleTargetIsin"><option value="">Gesamtes Depot (anteilig)</option></select>
            </div>
            <div class="field"><label>Tag im Monat</label><input type="number" id="ruleDay" min="1" max="28" value="1"></div>
            <button class="btn primary" id="addRuleBtn">+ Dauerauftrag anlegen</button>
          </div>
          ${rules.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Bezeichnung</th><th class="num">Betrag</th><th>Ziel</th><th class="num">Tag</th><th>Status</th><th></th></tr></thead>
            <tbody>${ruleRows}</tbody>
          </table></div>` : `<div class="empty" style="padding:16px">Noch keine Daueraufträge.</div>`}
          <div class="note">Daueraufträge werden bei jedem Öffnen des Tools automatisch bis heute nachgebucht (max. 1× pro
          Fälligkeit) – du musst wiederkehrende Buchungen wie Miete, Abos oder deinen monatlichen ETF-Sparplan also nicht
          mehr manuell eintragen. Bei "ETF Sparplan" wird automatisch sowohl das Konto belastet als auch die passende
          Einzahlung im Zieldepot angelegt.</div>
        </div>
      </div>
    `;

    // ---- Plotly: Kontostand-Verlauf ----
    if (activeTab === "overview") {
      const pc = getPlotColors();
      const mob = isMobile();
      const chartXRange = computeChartXRange(todayIso);
      proPlot("balanceChart", [{
        x: balancePoints.map((p) => p.date), y: balancePoints.map((p) => p.balance),
        mode: "lines", line: { color: pc.line, width: 2.5, shape: "hv" },
        fill: "tozeroy", fillcolor: hexToRgba(pc.line, 0.12),
        hovertemplate: "%{y:,.2f} €<extra>Kontostand</extra>",
      }], {
        height: mob ? 220 : 300, margin: { t: 10, l: mob ? 44 : 60, r: 20, b: 34 },
        hovermode: "x unified",
        hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
        yaxis: { title: "", tickformat: ",.0f", separatethousands: true, gridcolor: pc.grid, color: pc.font, automargin: true, tickfont: { size: mob ? 9.5 : 12 } },
        xaxis: { gridcolor: pc.grid, color: pc.font, automargin: true, type: "date", range: chartXRange || undefined, tickfont: { size: mob ? 9.5 : 12 } },
        font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font },
        plot_bgcolor: "rgba(0,0,0,0)", paper_bgcolor: "rgba(0,0,0,0)",
      }, { displaylogo: false, responsive: true });

      if (catBreakdown.length) {
        const catMax = Math.max(1, ...catBreakdown.map((c) => c.amount));
        proPlot("categoryChart", [{
          type: "bar", orientation: "h",
          x: catBreakdown.map((c) => c.amount).reverse(), y: catBreakdown.map((c) => c.label).reverse(),
          marker: { color: pc.neg },
          text: catBreakdown.map((c) => fmtEur(c.amount)).reverse(), textposition: "outside", textfont: { size: mob ? 9.5 : 12 },
          cliponaxis: false, hovertemplate: "%{y}: %{x:,.2f} €<extra></extra>",
        }], {
          height: Math.max(mob ? 160 : 200, catBreakdown.length * (mob ? 34 : 40)), margin: { t: 10, l: mob ? 100 : 140, r: mob ? 50 : 70, b: 26 },
          bargap: 0.45,
          xaxis: { range: [0, catMax * 1.3], showgrid: false, showticklabels: false },
          yaxis: { showgrid: false, tickfont: { size: mob ? 10.5 : 12, color: pc.font } },
          hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
          font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font },
          plot_bgcolor: "rgba(0,0,0,0)", paper_bgcolor: "rgba(0,0,0,0)",
        }, { displaylogo: false, responsive: true });
      }
    }

    // ---- Event handlers ----
    wireTabs();
    wireSubtabs();
    dashboardEl.querySelectorAll(".range-btn").forEach((btn) => {
      btn.addEventListener("click", () => { chartRange = btn.getAttribute("data-range"); customRangeFrom = null; customRangeTo = null; renderDashboard(); });
    });
    const rangeFromEl = document.getElementById("rangeFrom");
    const rangeToEl = document.getElementById("rangeTo");
    if (rangeFromEl && rangeToEl) {
      const applyCustomRange = () => {
        if (rangeFromEl.value && rangeToEl.value) { customRangeFrom = rangeFromEl.value; customRangeTo = rangeToEl.value; chartRange = "custom"; renderDashboard(); }
      };
      rangeFromEl.addEventListener("change", applyCustomRange);
      rangeToEl.addEventListener("change", applyCustomRange);
    }

    const txnTypeEl = document.getElementById("txnType");
    const catField = document.getElementById("txnCategoryField");
    const catSelect = document.getElementById("txnCategory");
    const targetAccField = document.getElementById("txnTargetAccField");
    const targetDepotField = document.getElementById("txnTargetDepotField");
    const targetIsinField = document.getElementById("txnTargetIsinField");
    const targetDepotSelect = document.getElementById("txnTargetDepot");
    const targetIsinSelect = document.getElementById("txnTargetIsin");

    function populateIsinOptions() {
      const depotKey = targetDepotSelect.value;
      const depotData = loadSingleDepotData(depotKey);
      const positions = depotData.latestReal ? depotData.latestReal.positions : [];
      targetIsinSelect.innerHTML = `<option value="">Gesamtes Depot (anteilig)</option>` +
        positions.map((p) => `<option value="${p.ISIN}">${p.Bezeichnung}</option>`).join("");
    }
    function updateTxnFormVisibility() {
      const type = txnTypeEl.value;
      catField.style.display = (type === "expense" || type === "income") ? "" : "none";
      catSelect.innerHTML = (type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => `<option value="${c}">${c}</option>`).join("");
      targetAccField.style.display = type === "transfer" ? "" : "none";
      targetDepotField.style.display = type === "invest" ? "" : "none";
      targetIsinField.style.display = type === "invest" ? "" : "none";
      if (type === "invest") populateIsinOptions();
    }
    if (txnTypeEl) {
      txnTypeEl.addEventListener("change", updateTxnFormVisibility);
      targetDepotSelect.addEventListener("change", populateIsinOptions);
      updateTxnFormVisibility();
    }

    const addTxnBtn = document.getElementById("addTxnBtn");
    if (addTxnBtn) {
      addTxnBtn.addEventListener("click", () => {
        const date = document.getElementById("txnDate").value;
        const amount = parseFloat(document.getElementById("txnAmount").value);
        const type = txnTypeEl.value;
        const note = document.getElementById("txnNote").value.trim();
        if (!date || !amount || amount <= 0) { alert("Bitte Datum und einen positiven Betrag angeben."); return; }
        if (type === "expense") {
          addAccountTransaction(accountId, { id: uid(), date, amount: -amount, type: "expense", category: catSelect.value, note });
        } else if (type === "income") {
          addAccountTransaction(accountId, { id: uid(), date, amount: amount, type: "income", category: catSelect.value, note });
        } else if (type === "transfer") {
          processTransfer(accountId, amount, date, note, targetAccField.querySelector("select").value, null, null);
        } else if (type === "invest") {
          processTransfer(accountId, amount, date, note, null, targetDepotSelect.value, targetIsinSelect.value || null);
        }
        // Ansicht auf den Monat der neuen Buchung stellen, damit sie sofort sichtbar ist
        txnFilterState.year = date.slice(0, 4); txnFilterState.month = date.slice(5, 7);
        renderDashboard();
      });
    }
    dashboardEl.querySelectorAll("[data-del-txn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-txn");
        deleteAccountTransactionCascade(accountId, id);
        renderDashboard();
      });
    });

    // ---- Buchungen: Monats-/Jahresansicht + Suche (live, ohne Re-Render damit der Fokus im Suchfeld bleibt) ----
    const txnMonthSel = document.getElementById("txnMonthSel");
    const txnYearSel = document.getElementById("txnYearSel");
    const txnSearchEl = document.getElementById("txnSearch");
    const txnFilterResetEl = document.getElementById("txnFilterReset");
    function periodPrefix() {
      const st = txnFilterState;
      if (st.year === "all") return "";
      return st.month === "all" ? st.year : st.year + "-" + st.month;
    }
    function periodLabel() {
      const st = txnFilterState;
      if (st.year === "all") return "Alle Buchungen";
      return st.month === "all" ? "Jahr " + st.year : MONTH_NAMES[parseInt(st.month, 10) - 1] + " " + st.year;
    }
    function syncTxnControls() {
      if (!txnYearSel) return;
      const years = new Set(Array.from(txnYearSel.options).map((o) => o.value).filter((v) => v !== "all"));
      if (txnFilterState.year !== "all") years.add(txnFilterState.year);
      txnYearSel.innerHTML = '<option value="all">Alle Jahre</option>' + Array.from(years).sort().reverse().map((y) => '<option value="' + y + '">' + y + "</option>").join("");
      txnYearSel.value = txnFilterState.year;
      txnMonthSel.value = txnFilterState.year === "all" ? "all" : txnFilterState.month;
      txnMonthSel.disabled = txnFilterState.year === "all";
    }
    function applyTxnFilter() {
      const table = document.getElementById("txnTable");
      const query = txnFilterState.query.toLowerCase().trim();
      const prefix = periodPrefix();
      let visible = 0, inSum = 0, outSum = 0;
      if (table) {
        table.querySelectorAll("tbody tr").forEach((row) => {
          const date = row.getAttribute("data-date") || "";
          const search = row.getAttribute("data-search") || "";
          const match = (!prefix || date.startsWith(prefix)) && (!query || search.includes(query));
          row.style.display = match ? "" : "none";
          if (match) {
            visible++;
            const amt = parseFloat(row.getAttribute("data-amount")) || 0;
            if (amt >= 0) inSum += amt; else outSum += -amt;
          }
        });
      }
      const emptyEl = document.getElementById("txnEmpty");
      if (emptyEl) emptyEl.style.display = table && visible === 0 ? "block" : "none";
      const sumEl = document.getElementById("txnSummary");
      if (sumEl) {
        sumEl.innerHTML = "<b>" + periodLabel() + "</b> · " + visible + " Buchung(en)"
          + '<div class="month-sums"><span>Eingänge <b class="pos">+' + fmtEur(inSum) + "</b></span>"
          + '<span>Abgänge <b class="neg">−' + fmtEur(outSum) + "</b></span>"
          + "<span>Saldo <b>" + fmtEur(inSum - outSum) + "</b></span></div>";
      }
    }
    function shiftPeriod(delta) {
      const st = txnFilterState;
      if (st.year === "all") return;
      let y = parseInt(st.year, 10);
      if (st.month === "all") y += delta;
      else {
        let m = parseInt(st.month, 10) + delta;
        if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
        st.month = String(m).padStart(2, "0");
      }
      st.year = String(y);
      syncTxnControls(); applyTxnFilter();
    }
    if (txnMonthSel && txnYearSel && txnSearchEl) {
      txnMonthSel.addEventListener("change", () => { txnFilterState.month = txnMonthSel.value; applyTxnFilter(); });
      txnYearSel.addEventListener("change", () => {
        txnFilterState.year = txnYearSel.value;
        syncTxnControls(); applyTxnFilter();
      });
      document.getElementById("txnPrev").addEventListener("click", () => shiftPeriod(-1));
      document.getElementById("txnNext").addEventListener("click", () => shiftPeriod(1));
      txnSearchEl.addEventListener("input", () => { txnFilterState.query = txnSearchEl.value; applyTxnFilter(); });
      txnFilterResetEl.addEventListener("click", () => {
        const now = todayIsoLocal();
        txnFilterState = { query: "", year: now.slice(0, 4), month: now.slice(5, 7) };
        txnSearchEl.value = "";
        syncTxnControls(); applyTxnFilter();
      });
      syncTxnControls();
      applyTxnFilter(); // aktiven Filter nach Re-Render (z.B. nach Loeschen) wieder anwenden
    }

    const accStartSaveBtn = document.getElementById("accStartSaveBtn");
    if (accStartSaveBtn) {
      accStartSaveBtn.addEventListener("click", () => {
        const d = document.getElementById("accStartDate").value;
        const v = parseFloat(String(document.getElementById("accStartBalance").value).replace(",", "."));
        if (!d || !isFinite(v)) { logStatus("Bitte Startdatum und Startsaldo angeben.", "warn"); return; }
        ACCOUNTS[accountId].startDate = d;
        ACCOUNTS[accountId].startBalance = v;
        storage.set("accstart:" + accountId, JSON.stringify({ startBalance: v, startDate: d }));
        logStatus("✓ Startsaldo gespeichert.", "success");
        renderDashboard();
      });
    }

    const addRuleBtn = document.getElementById("addRuleBtn");
    const ruleTypeEl = document.getElementById("ruleType");
    const ruleCategoryField = document.getElementById("ruleCategoryField");
    const ruleTargetDepotField = document.getElementById("ruleTargetDepotField");
    const ruleTargetIsinField = document.getElementById("ruleTargetIsinField");
    const ruleTargetDepotSelect = document.getElementById("ruleTargetDepot");
    const ruleTargetIsinSelect = document.getElementById("ruleTargetIsin");
    function populateRuleIsinOptions() {
      const depotKey = ruleTargetDepotSelect.value;
      const depotData = loadSingleDepotData(depotKey);
      const positions = depotData.latestReal ? depotData.latestReal.positions : [];
      ruleTargetIsinSelect.innerHTML = `<option value="">Gesamtes Depot (anteilig)</option>` +
        positions.map((p) => `<option value="${p.ISIN}">${p.Bezeichnung}</option>`).join("");
    }
    function updateRuleFormVisibility() {
      const type = ruleTypeEl.value;
      ruleCategoryField.style.display = type === "invest" ? "none" : "";
      ruleTargetDepotField.style.display = type === "invest" ? "" : "none";
      ruleTargetIsinField.style.display = type === "invest" ? "" : "none";
      if (type === "invest") populateRuleIsinOptions();
    }
    if (ruleTypeEl) {
      ruleTypeEl.addEventListener("change", updateRuleFormVisibility);
      ruleTargetDepotSelect.addEventListener("change", populateRuleIsinOptions);
      updateRuleFormVisibility();
    }
    if (addRuleBtn) {
      addRuleBtn.addEventListener("click", () => {
        const label = document.getElementById("ruleLabel").value.trim();
        const amountVal = parseFloat(document.getElementById("ruleAmount").value);
        const type = ruleTypeEl.value;
        const category = document.getElementById("ruleCategory").value;
        const day = Math.min(28, Math.max(1, parseInt(document.getElementById("ruleDay").value, 10) || 1));
        if (!label || !amountVal || amountVal <= 0) { alert("Bitte Bezeichnung und einen positiven Betrag angeben."); return; }
        const rules2 = loadRecurringRules(accountId);
        rules2.push({
          id: uid(), label, amount: type === "expense" ? -amountVal : amountVal, type,
          category: type === "invest" ? null : category, dayOfMonth: day,
          targetDepot: type === "invest" ? ruleTargetDepotSelect.value : null,
          targetIsin: type === "invest" ? (ruleTargetIsinSelect.value || null) : null,
          active: true, startDate: todayIso, lastProcessed: null,
        });
        saveRecurringRules(accountId, rules2);
        renderDashboard();
      });
    }
    dashboardEl.querySelectorAll("[data-toggle-rule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-toggle-rule");
        const rules2 = loadRecurringRules(accountId);
        const rule = rules2.find((r) => r.id === id);
        if (rule) rule.active = !rule.active;
        saveRecurringRules(accountId, rules2);
        renderDashboard();
      });
    });
    dashboardEl.querySelectorAll("[data-del-rule]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-rule");
        saveRecurringRules(accountId, loadRecurringRules(accountId).filter((r) => r.id !== id));
        renderDashboard();
      });
    });
    makeCardsCollapsible(dashboardEl);
    makeNotesCollapsible(dashboardEl);
  }

  // ============================================================
  // Hilfsfunktionen fuer Kurse & Steuer: Vorabpauschale, Kursverlauf, ETF-Wert zu einem Datum
  // ============================================================
  // Basiszins gemaess BMF-Schreiben (Stand 1. Werktag des jeweiligen Jahres). Editierbar im
  // Rechner - fuer kuenftige Jahre erst nach Veroeffentlichung im Januar bekannt.
  const BASISZINS_BY_YEAR = { 2023: 2.55, 2024: 2.29, 2025: 2.53, 2026: 3.20 };
  const TEILFREISTELLUNG = [
    { v: 30, label: "Aktienfonds (30 %)" },
    { v: 15, label: "Mischfonds (15 %)" },
    { v: 60, label: "Immobilienfonds Inland (60 %)" },
    { v: 80, label: "Immobilienfonds Ausland (80 %)" },
    { v: 0, label: "Sonstige Fonds (0 %)" },
  ];
  const MONTH_LABELS = ["vor/ab Jahresbeginn (ganzjährig)", "ab Februar", "ab März", "ab April", "ab Mai", "ab Juni", "ab Juli", "ab August", "ab September", "ab Oktober", "ab November", "ab Dezember"];

  function escHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // Gesamtsteuersatz auf Kapitalertraege: 25 % + 5,5 % Soli (+ Kirchensteuer, die die
  // Abgeltungsteuer selbst mindert: 25 % / (1 + 0,25 * k)).
  function steuersatz(kistPct) {
    const k = kistPct / 100;
    return (0.25 / (1 + 0.25 * k)) * (1 + 0.055 + k);
  }

  // Vorabpauschale nach § 18 InvStG (vereinfacht, je Position):
  // Basisertrag = Wert 1.1. x 70 % x Basiszins, anteilig 1/12 je vollem Monat vor Erwerb,
  // begrenzt auf die tatsaechliche Wertsteigerung (+ Ausschuettungen), abzgl. Ausschuettungen.
  function calcVorabpauschale(p) {
    const basisertrag = p.wert0101 * 0.7 * (p.basiszinsPct / 100);
    const anteilig = basisertrag * (12 - p.monateVorErwerb) / 12;
    const mehrbetrag = Math.max(0, p.wert3112 - p.wert0101 + p.ausschuettungen);
    const vorab = Math.max(0, Math.min(anteilig, mehrbetrag) - p.ausschuettungen);
    const nachTfs = vorab * (1 - p.teilfreiPct / 100);
    const nachFreibetrag = Math.max(0, nachTfs - p.freibetrag);
    const rate = steuersatz(p.kistPct);
    return { basisertrag, anteilig, mehrbetrag, vorab, nachTfs, nachFreibetrag, rate, steuer: nachFreibetrag * rate };
  }

  // ---- Kursverlauf (lokal gespeichert, je ISIN) und Yahoo-Symbole ----
  function loadPriceHistory(isin) {
    const r = storage.get("pricehist:" + isin);
    if (!r) return null;
    try { return JSON.parse(r.value); } catch (e) { return null; }
  }
  function savePriceHistory(isin, h) { storage.set("pricehist:" + isin, JSON.stringify(h)); }
  function loadSymbols() {
    const r = storage.get("pricesymbols");
    if (!r) return {};
    try { return JSON.parse(r.value); } catch (e) { return {}; }
  }
  function saveSymbols(map) { storage.set("pricesymbols", JSON.stringify(map)); }

  function mergeHistory(oldH, dates, closes, meta) {
    const map = new Map();
    if (oldH) oldH.dates.forEach((d, i) => map.set(d, oldH.closes[i]));
    dates.forEach((d, i) => map.set(d, closes[i]));
    const ds = Array.from(map.keys()).sort();
    return Object.assign({}, meta, { dates: ds, closes: ds.map((d) => map.get(d)) });
  }

  // Letzter Schlusskurs am oder vor dem Datum (max. maxGapDays Tage Abstand)
  function priceFromHistory(h, iso, maxGapDays) {
    if (!h || !h.dates || !h.dates.length) return null;
    let lo = 0, hi = h.dates.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (h.dates[mid] <= iso) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (idx < 0) return null;
    const gap = (parseIsoLocal(iso) - parseIsoLocal(h.dates[idx])) / 86400000;
    if (gap > (maxGapDays == null ? 10 : maxGapDays)) return null;
    return { price: h.closes[idx], date: h.dates[idx] };
  }

  // Liest Yahoo-/Broker-CSV (Date;Close bzw. Datum;Schluss). Trennzeichen , oder ;
  function parseHistoryCsv(text) {
    const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) throw new Error("CSV enthält keine Daten");
    const delim = lines[0].indexOf(";") >= 0 ? ";" : ",";
    const head = lines[0].split(delim).map((h) => h.replace(/"/g, "").trim().toLowerCase());
    const di = head.findIndex((h) => h === "date" || h === "datum");
    let ci = head.findIndex((h) => h === "close" || h === "schluss" || h === "schlusskurs");
    if (ci < 0) ci = head.findIndex((h) => h.indexOf("close") >= 0 && h.indexOf("adj") < 0);
    if (di < 0 || ci < 0) throw new Error("Spalten 'Date' und 'Close' nicht gefunden");
    const map = new Map();
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(delim).map((c) => c.replace(/"/g, "").trim());
      let d = cols[di];
      if (/^\d{2}\.\d{2}\.\d{4}$/.test(d)) d = d.slice(6) + "-" + d.slice(3, 5) + "-" + d.slice(0, 2);
      else if (/^\d{4}-\d{2}-\d{2}/.test(d)) d = d.slice(0, 10);
      else continue;
      let raw = cols[ci];
      if (!raw || raw.toLowerCase() === "null") continue;
      if (delim === ";") raw = raw.replace(/\./g, "").replace(",", ".");
      const v = parseFloat(raw);
      if (!isFinite(v) || v <= 0) continue;
      map.set(d, Math.round(v * 10000) / 10000);
    }
    const dates = Array.from(map.keys()).sort();
    if (!dates.length) throw new Error("Keine gültigen Kurszeilen gefunden");
    return { dates, closes: dates.map((d) => map.get(d)) };
  }

  // Oeffentlichen Kursverlauf von Yahoo Finance abrufen. Gesendet wird ausschliesslich das
  // Kurs-Symbol in der URL (reine GET-Anfrage, ohne Cookies, ohne Referrer, ohne Body) -
  // keine Bestaende, Betraege, Konten oder sonstige eigenen Daten.
  async function fetchYahooHistory(symbol) {
    const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?range=10y&interval=1d";
    const res = await fetch(url, { method: "GET", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    const r = data && data.chart && data.chart.result && data.chart.result[0];
    if (!r || !r.timestamp || !r.indicators || !r.indicators.quote || !r.indicators.quote[0]) throw new Error("Unerwartete Antwort");
    const off = (r.meta && r.meta.gmtoffset) || 0;
    const closes = r.indicators.quote[0].close;
    const map = new Map();
    r.timestamp.forEach((t, i) => {
      if (closes[i] == null) return;
      // Datum in Boersenzeit: UTC-Zeitstempel + Zeitzonenversatz der Boerse (bewusst UTC-Getter)
      map.set(new Date((t + off) * 1000).toISOString().slice(0, 10), Math.round(closes[i] * 10000) / 10000);
    });
    const dates = Array.from(map.keys()).sort();
    if (!dates.length) throw new Error("Keine Kurse in der Antwort");
    return { currency: (r.meta && r.meta.currency) || null, dates, closes: dates.map((d) => map.get(d)) };
  }

  // Nur Positionen, die aktuell noch im Depot liegen (verkaufte ETFs ausgeblendet)
  function collectActiveEtfs(view) {
    const pos = (view.latest && view.latest.positions) || [];
    return pos.filter((p) => p.Stueck > 0.0001).map((p) => ({ isin: p.ISIN, name: p.Bezeichnung }));
  }
  function collectEtfs(view) {
    const map = new Map();
    for (const s of view.realSnapshots) for (const p of s.positions) map.set(p.ISIN, p.Bezeichnung);
    for (const m of (view.manualPositions || [])) if (!map.has(m.ISIN)) map.set(m.ISIN, m.Bezeichnung);
    return Array.from(map.entries()).map(([isin, name]) => ({ isin, name }));
  }

  // Wert eines ETFs zu einem beliebigen Datum. Bestand = letzter gespeicherter Stichtag
  // davor + seither erfasste Einzahlungen; Kurs = gespeicherter Kursverlauf, sonst
  // Interpolation zwischen Stichtagen. Gibt immer die Herleitung mit zurueck.
  function etfValueAtDate(view, isin, iso) {
    const snaps = view.realSnapshots;
    const base = snapshotAtOrBefore(snaps, iso);
    if (!base) return { ok: false, msg: "Vor diesem Datum gibt es keinen gespeicherten Stichtag – der Bestand ist nicht bekannt." };
    const next = snaps.find((s) => s.date > iso) || null;
    const basePos = base.positions.find((p) => p.ISIN === isin) || null;
    const nextPos = next ? (next.positions.find((p) => p.ISIN === isin) || null) : null;
    const hist = loadPriceHistory(isin);
    const unit = (p) => (p && p.Stueck ? p.Kurswert / p.Stueck : null);

    function priceAt(d) {
      const h = priceFromHistory(hist, d, 10);
      if (h) return { price: h.price, src: "Kursverlauf (" + isoToDisplay(h.date) + ")" };
      const pb = unit(basePos), pn = unit(nextPos);
      if (pb && pn && next && next.date > base.date) {
        const t = (parseIsoLocal(d) - parseIsoLocal(base.date)) / (parseIsoLocal(next.date) - parseIsoLocal(base.date));
        return { price: pb + (pn - pb) * Math.min(1, Math.max(0, t)), src: "linear interpoliert zwischen den Stichtagen" };
      }
      if (pb) return { price: pb, src: "Kurs vom Stichtag " + isoToDisplay(base.date) };
      const cp = view.currentPrices && view.currentPrices[isin];
      if (cp) return { price: cp, src: "aktueller Kurs" };
      return null;
    }

    let stueck = basePos ? basePos.Stueck : 0;
    const baseTotal = base.positions.reduce((a, p) => a + p.Kurswert, 0);
    let depCount = 0;
    for (const dep of view.deposits) {
      if (dep.date <= base.date || dep.date > iso) continue;
      if (dep.isin && dep.isin !== isin) continue;
      let share = 1;
      if (!dep.isin) {
        if (!basePos || !baseTotal) continue;
        share = basePos.Kurswert / baseTotal;
      }
      const pr = priceAt(dep.date);
      if (!pr || !pr.price) continue;
      stueck += (dep.amount * share) / pr.price;
      depCount++;
    }
    const pr = priceAt(iso);
    if (!pr) return { ok: false, msg: "Für diesen ETF ist an diesem Datum kein Kurs ableitbar." };
    const exact = base.date === iso;
    return {
      ok: true, stueck, price: pr.price, value: stueck * pr.price, exact,
      msg: exact
        ? "Exakter Stichtag aus deinen Depotdaten."
        : "Schätzung: Stückzahl vom Stichtag " + isoToDisplay(base.date) + (depCount ? " + " + depCount + " Einzahlung(en) seither" : "") + "; Kurs: " + pr.src + ".",
    };
  }

  // ---- Tab-/Sub-Tab-Bausteine (Reiter-Navigation, auf dem Handy als untere Leiste) ----
  function tabsHtml(items, active) {
    return '<nav class="tabs" role="tablist">' + items.map((t) =>
      '<button type="button" class="tab-btn' + (t[0] === active ? " active" : "") + '" data-tab="' + t[0] + '">'
      + '<span class="ti">' + t[1] + '</span><span class="tl">' + t[2] + '</span></button>').join("") + "</nav>";
  }
  function subtabsHtml(group, items, active) {
    return '<div class="subtabs" role="tablist">' + items.map((t) =>
      '<button type="button" class="subtab-btn' + (t[0] === active ? " active" : "") + '" data-subgroup="' + group + '" data-subtab="' + t[0] + '">' + t[1] + "</button>").join("") + "</div>";
  }
  function subpaneAttrs(group, id, active) {
    return 'class="subpane" data-subgroup="' + group + '" data-subpane="' + id + '" style="display:' + (id === active ? "block" : "none") + '"';
  }
  function wireSubtabs() {
    dashboardEl.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const group = btn.getAttribute("data-subgroup"), name = btn.getAttribute("data-subtab");
        if (group === "chart") chartTab = name; else if (group === "acc") accChartTab = name;
        dashboardEl.querySelectorAll('.subtab-btn[data-subgroup="' + group + '"]').forEach((b) => b.classList.toggle("active", b === btn));
        dashboardEl.querySelectorAll('.subpane[data-subgroup="' + group + '"]').forEach((p) => {
          p.style.display = p.getAttribute("data-subpane") === name ? "block" : "none";
        });
        flushPendingCharts();
      });
    });
  }
  function wireTabs() {
    dashboardEl.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.getAttribute("data-tab");
        document.body.scrollTop = 0;
        renderDashboard();
      });
    });
  }

  // ============================================================
  // Reiter "Kurse": Kurse eintragen, Wert zu einem Datum, optionaler Online-Abgleich
  // ============================================================
  function renderKurseTabHtml(depotKey, view) {
    const etfs = collectEtfs(view);
    const active = collectActiveEtfs(view);
    const activeSet = new Set(active.map((e) => e.isin));
    const symbols = loadSymbols();
    const today = todayIsoLocal();
    const etfOpts = etfs.map((e) => '<option value="' + e.isin + '">' + escHtml(e.name) + (activeSet.has(e.isin) ? "" : " (nicht mehr im Depot)") + "</option>").join("");
    const kuRows = active.map((e) =>
      '<div class="ku-row"><div class="ku-name">' + escHtml(e.name) + '<span class="ku-isin">' + e.isin + "</span></div>"
      + '<input type="number" inputmode="decimal" step="0.0001" min="0" class="ku-input" data-isin="' + e.isin + '" placeholder="Kurs in €" aria-label="Kurs ' + escHtml(e.name) + '">'
      + '<div class="ku-hint" data-hint="' + e.isin + '"></div></div>').join("");
    const pxRows = active.map((e) => {
      const h = loadPriceHistory(e.isin);
      const status = h && h.dates && h.dates.length
        ? h.dates.length + " Kurse bis " + isoToDisplay(h.dates[h.dates.length - 1]) + (h.source ? " (" + h.source + ")" : "")
        : "kein Kursverlauf";
      return '<tr><td>' + escHtml(e.name) + '<div class="mono" style="font-size:11px">' + e.isin + "</div></td>"
        + '<td><input type="text" class="px-symbol" data-isin="' + e.isin + '" value="' + escHtml(symbols[e.isin] || "") + '" placeholder="z. B. EUNL.DE" autocapitalize="characters" autocomplete="off" spellcheck="false"></td>'
        + '<td class="px-status">' + status + "</td>"
        + '<td><button class="btn px-csv-btn" data-isin="' + e.isin + '" type="button">CSV</button></td></tr>';
    }).join("");

    return `
      <div class="card">
        <h2>💶 Kurse eintragen</h2>
        <p class="lead">Wähle ein Datum und trage den Kurs pro Anteil ein (in €). Leere Felder bleiben unverändert. Angezeigt werden nur Positionen, die aktuell im Depot liegen.</p>
        <div class="calc-grid one"><div class="field"><label>Datum</label><input type="date" id="kuDate" value="${today}" max="${today}"></div></div>
        <div class="ku-list">${kuRows || '<div class="empty">Keine aktiven Positionen im Depot.</div>'}</div>
        <div class="calc-result" id="kuPreview" style="margin-top:12px"></div>
        <label class="check"><input type="checkbox" id="kuSnap"><span>Auch als Stichtag im Depotverlauf speichern <small>(sinnvoll für vergangene Daten)</small></span></label>
        <button class="btn primary block" id="kuSaveBtn" type="button">💾 Kurse speichern &amp; Depotwert aktualisieren</button>
      </div>

      <div class="card">
        <h2>📅 Wert zu einem Datum</h2>
        <div class="calc-grid">
          <div class="field"><label>Was?</label><select id="evdIsin"><option value="__all__">Gesamtes Depot</option>${etfOpts}</select></div>
          <div class="field"><label>Datum</label><input type="date" id="evdDate" value="${today}"></div>
        </div>
        <div class="calc-result" id="evdResult"></div>
      </div>

      <div class="card">
        <details class="fold">
          <summary>🌐 Online-Abgleich &amp; Kursverlauf (optional)</summary>
          <div class="fold-body">
            <p class="lead"><b>Was ist ein Yahoo-Symbol?</b> Das Kürzel, unter dem ein ETF auf finance.yahoo.com geführt wird – z. B. <span class="mono">EUNL.DE</span>
            (iShares Core MSCI World, Börse Xetra). Such den ETF dort per Name oder ISIN; das Kürzel steht neben dem Namen. Die Endung nennt den Handelsplatz
            (.DE = Xetra, .F = Frankfurt). Nimm einen Euro-Handelsplatz.</p>
            <div class="table-wrap">
              <table class="px-table">
                <thead><tr><th>ETF</th><th>Yahoo-Symbol</th><th>Kursverlauf</th><th></th></tr></thead>
                <tbody>${pxRows || '<tr><td colspan="4" class="empty">Noch keine ETFs vorhanden.</td></tr>'}</tbody>
              </table>
            </div>
            <label class="check"><input type="checkbox" id="pxConsent"><span>Ich bin einverstanden, dass beim Abgleich <b>nur die eingetragenen Kurs-Symbole</b> an Yahoo Finance gesendet werden.</span></label>
            <button class="btn block" id="pxFetchBtn" type="button">🌐 Kurse online abgleichen</button>
            <input type="file" id="pxCsvInput" accept=".csv,text/csv,text/plain" style="display:none">
            <div class="note">
              <b>Funktioniert nicht?</b> Viele Browser (und Apps wie „Documents“) blockieren den direkten Abruf bei Yahoo. Das ist eine Sicherheitsregel, kein Fehler
              in deinen Daten. Trage die Kurse dann oben von Hand ein, oder lade bei Yahoo unter „Historische Daten“ eine CSV herunter und importiere sie mit „CSV“ –
              dabei verlässt nichts dein Gerät.<br><br>
              <b>Datenschutz:</b> Gesendet wird nur eine einfache Abfrage mit dem Symbol – ohne Cookies, ohne Referrer, ohne Bestände, Beträge oder Konten.
              Yahoo sieht wie bei jedem Webseitenaufruf deine IP-Adresse. Übernommen werden nur Kurse in EUR.
            </div>
          </div>
        </details>
      </div>
    `;
  }

  function wireKurseTab(depotKey, view) {
    const $ = (id) => document.getElementById(id);
    if (!$("kuDate")) return;
    const etfs = collectEtfs(view);
    const today = todayIsoLocal();
    const nameOf = (isin) => (etfs.find((e) => e.isin === isin) || {}).name || isin;
    const fmtShares = (n) => n.toLocaleString("de-DE", { maximumFractionDigits: 4 });
    const row = (label, value, cls) => '<div class="row' + (cls ? " " + cls : "") + '"><span>' + label + "</span><span>" + value + "</span></div>";
    const entered = () => Array.from(dashboardEl.querySelectorAll(".ku-input"))
      .map((i) => ({ isin: i.getAttribute("data-isin"), price: parseFloat(String(i.value).replace(",", ".")) }))
      .filter((x) => x.price > 0);

    function refreshKurse() {
      const iso = $("kuDate").value || today;
      const over = {};
      entered().forEach((x) => { over[x.isin] = x.price; });
      let total = 0, any = false;
      etfs.forEach((e) => {
        const r = etfValueAtDate(view, e.isin, iso);
        const h = dashboardEl.querySelector('[data-hint="' + e.isin + '"]');
        if (h) h.textContent = r.ok ? "Bekannt: " + fmtEur(r.price) + " · Bestand " + fmtShares(r.stueck) + " Stk." : "Bestand für dieses Datum nicht bekannt";
        if (r.ok) { any = true; total += r.stueck * (over[e.isin] != null ? over[e.isin] : r.price); }
      });
      $("kuPreview").innerHTML = any
        ? row("Depotwert am " + isoToDisplay(iso) + " mit diesen Kursen", fmtEur(total), "total")
        : '<div class="empty" style="padding:8px">Für dieses Datum ist kein Bestand ableitbar.</div>';
    }
    $("kuDate").addEventListener("change", () => { $("kuSnap").checked = ($("kuDate").value || today) < today; refreshKurse(); });
    dashboardEl.querySelectorAll(".ku-input").forEach((i) => i.addEventListener("input", refreshKurse));
    $("kuSnap").checked = false;
    refreshKurse();

    $("kuSaveBtn").addEventListener("click", () => {
      const iso = $("kuDate").value;
      if (!iso) { logStatus("Bitte ein Datum wählen.", "warn"); return; }
      if (iso > today) { logStatus("Das Datum liegt in der Zukunft.", "warn"); return; }
      const list = entered();
      if (!list.length) { logStatus("Bitte mindestens einen Kurs eintragen.", "warn"); return; }
      const prices = Object.assign({}, loadCurrentPrices(depotKey));
      const lastSnap = view.realSnapshots.length ? view.realSnapshots[view.realSnapshots.length - 1].date : "";
      for (const x of list) {
        const old = loadPriceHistory(x.isin);
        const lastHist = old && old.dates && old.dates.length ? old.dates[old.dates.length - 1] : "";
        savePriceHistory(x.isin, mergeHistory(old, [iso], [Math.round(x.price * 10000) / 10000],
          { symbol: old && old.symbol, source: old && old.source ? old.source : "Manuell", fetchedAt: today }));
        if (iso >= lastHist && iso >= lastSnap) prices[x.isin] = x.price;
      }
      saveCurrentPrices(depotKey, prices);

      let extra = "";
      if ($("kuSnap").checked) {
        const existing = loadSnapshots(depotKey)[iso];
        if (existing && !/^Manuell/.test(existing.source || "")) {
          extra = " Der vorhandene Stichtag aus dem Depotauszug blieb unverändert.";
        } else {
          const wkn = {};
          view.realSnapshots.forEach((s) => s.positions.forEach((p) => { if (p.WKN) wkn[p.ISIN] = p.WKN; }));
          const positions = [];
          etfs.forEach((e) => {
            const r = etfValueAtDate(view, e.isin, iso);
            if (r.ok && r.stueck > 0.0001) positions.push({ Bezeichnung: e.name, ISIN: e.isin, WKN: wkn[e.isin] || "", Stueck: r.stueck, Kurswert: r.value });
          });
          if (positions.length) {
            saveSnapshot(depotKey, { date: iso, dateDisplay: isoToDisplay(iso), positions, source: "Manuell (Kurse eingetragen)" });
            extra = " Stichtag " + isoToDisplay(iso) + " im Depotverlauf gespeichert.";
          } else extra = " Kein Stichtag gespeichert (Bestand nicht ableitbar).";
        }
      }
      logStatus("✓ " + list.length + " Kurs(e) für " + isoToDisplay(iso) + " gespeichert." + extra, "success");
      renderDashboard();
    });

    // ---- Wert zu einem Datum ----
    function renderEvd() {
      const isin = $("evdIsin").value, iso = $("evdDate").value;
      if (!isin || !iso) { $("evdResult").innerHTML = '<div class="empty" style="padding:12px">Bitte Datum wählen.</div>'; return; }
      if (isin === "__all__") {
        let total = 0, rows = "", hint = "", n = 0;
        etfs.forEach((e) => {
          const r = etfValueAtDate(view, e.isin, iso);
          if (!r.ok) { if (!hint) hint = r.msg; return; }
          n++; total += r.value; rows += row(escHtml(e.name), fmtEur(r.value));
          if (!r.exact && !hint) hint = r.msg;
        });
        $("evdResult").innerHTML = n
          ? row("Depot am " + isoToDisplay(iso), fmtEur(total), "total") + rows + '<div class="small-hint">' + hint + "</div>"
          : '<div class="empty" style="padding:12px">' + (hint || "Kein Bestand ableitbar.") + "</div>";
        return;
      }
      const r = etfValueAtDate(view, isin, iso);
      if (!r.ok) { $("evdResult").innerHTML = '<div class="empty" style="padding:12px">' + r.msg + "</div>"; return; }
      $("evdResult").innerHTML =
        row(escHtml(nameOf(isin)) + " am " + isoToDisplay(iso), fmtEur(r.value), "total")
        + row("Stückzahl", fmtShares(r.stueck)) + row("Kurs", fmtEur(r.price))
        + '<div class="small-hint">' + r.msg + "</div>";
    }
    $("evdIsin").addEventListener("change", renderEvd);
    $("evdDate").addEventListener("change", renderEvd);
    $("evdDate").addEventListener("input", renderEvd);
    renderEvd();

    // ---- Optional: Online-Abgleich / CSV ----
    dashboardEl.querySelectorAll(".px-symbol").forEach((inp) => {
      inp.addEventListener("change", () => {
        const map = loadSymbols();
        const v = inp.value.trim().toUpperCase();
        if (v) map[inp.getAttribute("data-isin")] = v; else delete map[inp.getAttribute("data-isin")];
        saveSymbols(map);
      });
    });
    function applyLatestPrice(isin, closes, currentPrices) {
      const last = closes[closes.length - 1];
      const base = view.latestReal && view.latestReal.positions.find((p) => p.ISIN === isin);
      const lastKnown = currentPrices[isin] || (base && base.Stueck ? base.Kurswert / base.Stueck : null);
      if (lastKnown && (last / lastKnown < 0.6 || last / lastKnown > 1.667)) return false;
      currentPrices[isin] = last;
      return true;
    }
    $("pxFetchBtn").addEventListener("click", async () => {
      const map = loadSymbols();
      dashboardEl.querySelectorAll(".px-symbol").forEach((inp) => {
        const v = inp.value.trim().toUpperCase();
        if (v) map[inp.getAttribute("data-isin")] = v; else delete map[inp.getAttribute("data-isin")];
      });
      saveSymbols(map);
      const activeIsins = new Set(collectActiveEtfs(view).map((e) => e.isin));
      const targets = etfs.filter((e) => map[e.isin] && activeIsins.has(e.isin));
      if (!targets.length) { logStatus("Bitte zuerst bei mindestens einem ETF ein Yahoo-Symbol eintragen (z. B. EUNL.DE).", "warn"); return; }
      if (!$("pxConsent").checked) { logStatus("Bitte zuerst das Häkchen zur Datenübermittlung (nur Kurs-Symbole) setzen.", "warn"); return; }
      const btn = $("pxFetchBtn");
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = "Gleiche Kurse ab …";
      const prices = Object.assign({}, loadCurrentPrices(depotKey));
      let okCount = 0, failCount = 0, priceChanged = false;
      for (const e of targets) {
        try {
          const h = await fetchYahooHistory(map[e.isin]);
          if (h.currency && h.currency !== "EUR") {
            logStatus("⚠ " + e.name + ": Kurse in " + h.currency + " – nicht übernommen. Bitte einen EUR-Handelsplatz (z. B. .DE) nutzen.", "warn");
            failCount++;
            continue;
          }
          savePriceHistory(e.isin, mergeHistory(loadPriceHistory(e.isin), h.dates, h.closes, { symbol: map[e.isin], source: "Yahoo Finance", fetchedAt: today }));
          if (applyLatestPrice(e.isin, h.closes, prices)) priceChanged = true;
          else logStatus("⚠ " + e.name + ": neuer Kurs weicht stark vom letzten ab – Verlauf gespeichert, aktueller Kurs nicht überschrieben.", "warn");
          okCount++;
        } catch (err) {
          const blocked = !!err && err.name === "TypeError";
          logStatus("✗ " + e.name + ": " + (blocked ? "Abruf vom Browser blockiert bzw. keine Verbindung – bitte Kurse von Hand eintragen oder CSV laden." : (err.message || err)), "error");
          failCount++;
        }
      }
      if (priceChanged) saveCurrentPrices(depotKey, prices);
      btn.disabled = false;
      btn.textContent = origText;
      if (okCount) logStatus("✓ " + okCount + " ETF(s) abgeglichen" + (failCount ? ", " + failCount + " fehlgeschlagen" : "") + ".", "success");
      renderDashboard();
    });
    let csvTarget = null;
    const csvInput = $("pxCsvInput");
    dashboardEl.querySelectorAll(".px-csv-btn").forEach((b) => {
      b.addEventListener("click", () => { csvTarget = b.getAttribute("data-isin"); csvInput.click(); });
    });
    csvInput.addEventListener("change", async (ev) => {
      const file = ev.target.files[0];
      if (!file || !csvTarget) return;
      try {
        const parsed = parseHistoryCsv(await file.text());
        savePriceHistory(csvTarget, mergeHistory(loadPriceHistory(csvTarget), parsed.dates, parsed.closes, { source: "CSV-Import", fetchedAt: today }));
        const prices = Object.assign({}, loadCurrentPrices(depotKey));
        if (applyLatestPrice(csvTarget, parsed.closes, prices)) saveCurrentPrices(depotKey, prices);
        logStatus("✓ " + nameOf(csvTarget) + ": " + parsed.dates.length + " Kurse importiert.", "success");
        renderDashboard();
      } catch (err) {
        logStatus("✗ CSV konnte nicht gelesen werden: " + (err.message || err), "error");
      }
      csvInput.value = "";
    });
  }

  // ============================================================
  // Reiter "Steuer": Vorabpauschale
  // ============================================================
  function renderSteuerTabHtml(depotKey, view) {
    const etfs = collectEtfs(view);
    const curYear = new Date().getFullYear();
    let yearOpts = "";
    for (let y = curYear; y >= 2023; y--) yearOpts += '<option value="' + y + '">' + y + "</option>";
    const etfOpts = etfs.map((e) => '<option value="' + e.isin + '">' + escHtml(e.name) + "</option>").join("");
    const tfsOpts = TEILFREISTELLUNG.map((t) => '<option value="' + t.v + '">' + t.label + "</option>").join("");
    const monthOpts = MONTH_LABELS.map((n, i) => '<option value="' + i + '">' + n + "</option>").join("");
    return `
      <div class="card">
        <h2>🧮 Vorabpauschale</h2>
        <p class="lead">Steuer, die jedes Jahr auf thesaurierende Fonds anfällt, auch ohne Verkauf. Stelle oben deine Angaben ein – das Ergebnis darunter rechnet sich von selbst.</p>
        <div class="calc-grid">
          <div class="field"><label>Steuerjahr</label><select id="vpYear">${yearOpts}</select></div>
          <div class="field"><label>Basiszins (%)</label><input type="number" step="0.01" id="vpBz" inputmode="decimal"></div>
          <div class="field"><label>Fondsart</label><select id="vpTfs">${tfsOpts}</select></div>
          <div class="field"><label>Kirchensteuer</label>
            <select id="vpKist"><option value="0">keine</option><option value="8">8 % (BY, BW)</option><option value="9">9 % (übrige)</option></select></div>
          <div class="field"><label>Freibetrag noch frei (€)</label><input type="number" step="0.01" min="0" id="vpFree" value="1000" inputmode="decimal"></div>
        </div>
        <div id="vpAllResult"></div>

        <details class="fold">
          <summary>✍️ Einzelne Position manuell rechnen</summary>
          <div class="fold-body">
            <div class="calc-grid">
              <div class="field"><label>Vorschlag aus Depot</label><select id="vpIsin"><option value="">– manuell –</option>${etfOpts}</select></div>
              <div class="field"><label>Wert am 1.1. (€)</label><input type="number" step="0.01" min="0" id="vpW0" inputmode="decimal"></div>
              <div class="field"><label>Wert am 31.12. (€)</label><input type="number" step="0.01" min="0" id="vpW1" inputmode="decimal"></div>
              <div class="field"><label>Ausschüttungen (€)</label><input type="number" step="0.01" min="0" id="vpAus" value="0" inputmode="decimal"></div>
              <div class="field"><label>Gekauft</label><select id="vpMonths">${monthOpts}</select></div>
            </div>
            <div class="calc-result" id="vpResult"></div>
          </div>
        </details>

        <details class="fold">
          <summary>ℹ️ So wird gerechnet</summary>
          <div class="fold-body"><div class="note" style="margin-top:0">
            Basisertrag = Wert am 1.1. × 70 % × Basiszins, begrenzt auf die tatsächliche Wertsteigerung im Jahr und abzüglich Ausschüttungen.
            Davon bleibt je nach Fondsart ein Teil steuerfrei (Teilfreistellung), dann der Freibetrag. Auf den Rest fallen 25 % Abgeltungsteuer
            plus 5,5 % Soli (plus ggf. Kirchensteuer) an. Zufluss am ersten Werktag des Folgejahres.<br><br>
            Basiszins laut BMF: 2023 2,55 % · 2024 2,29 % · 2025 2,53 % · 2026 3,20 %. Die Werte am 1.1./31.12. stammen aus deinen Daten
            (Kurs des Vortags bzw. aktueller Stand), maßgeblich ist der erste Rücknahmepreis des Jahres. Die Tabelle nimmt an: Bestand wie am 1.1.,
            thesaurierend, eine Fondsart für alle. Zukäufe im Jahr rechnest du unten einzeln. Keine Steuerberatung – deine Bank kann leicht abweichen.
          </div></div>
        </details>
      </div>
    `;
  }

  function wireSteuerTab(depotKey, view) {
    const $ = (id) => document.getElementById(id);
    if (!$("vpYear")) return;
    const etfs = collectEtfs(view);
    const num = (id) => parseFloat(String($(id).value).replace(",", ".")) || 0;
    const row = (label, value, cls) => '<div class="row' + (cls ? " " + cls : "") + '"><span>' + label + "</span><span>" + value + "</span></div>";
    const pct = (r) => (r * 100).toLocaleString("de-DE", { maximumFractionDigits: 3 });
    const settings = () => ({
      basiszinsPct: num("vpBz"), teilfreiPct: parseInt($("vpTfs").value, 10) || 0,
      freibetrag: num("vpFree"), kistPct: parseInt($("vpKist").value, 10) || 0,
    });

    function renderAll() {
      const year = parseInt($("vpYear").value, 10);
      const s = settings();
      if (!$("vpBz").value) { $("vpAllResult").innerHTML = '<div class="empty" style="padding:12px">Für ' + year + " ist noch kein Basiszins bekannt – bitte oben eintragen.</div>"; return; }
      const today = todayIsoLocal();
      const endIso = (year + "-12-31") > today ? today : year + "-12-31";
      let rows = "", sum = { w0: 0, vorab: 0, tfs: 0 };
      for (const e of etfs) {
        const a = etfValueAtDate(view, e.isin, year + "-01-01");
        const b = etfValueAtDate(view, e.isin, endIso);
        if (!a.ok || !b.ok || !a.stueck) continue;
        const r = calcVorabpauschale(Object.assign({}, s, { wert0101: a.value, wert3112: b.value, ausschuettungen: 0, monateVorErwerb: 0, freibetrag: 0 }));
        sum.w0 += a.value; sum.vorab += r.vorab; sum.tfs += r.nachTfs;
        rows += "<tr><td>" + escHtml(e.name) + '</td><td class="num">' + fmtEur(a.value) + '</td><td class="num">' + fmtEur(b.value) + '</td><td class="num">' + fmtEur(r.vorab) + "</td></tr>";
      }
      if (!rows) { $("vpAllResult").innerHTML = '<div class="empty" style="padding:12px">Für ' + year + " sind keine Bestände ableitbar.</div>"; return; }
      const rate = steuersatz(s.kistPct);
      const taxable = Math.max(0, sum.tfs - s.freibetrag);
      $("vpAllResult").innerHTML =
        '<div class="calc-result" style="margin-bottom:12px">'
        + row("Vorabpauschale gesamt", fmtEur(sum.vorab), "strong")
        + row("steuerpflichtig nach Teilfreistellung &amp; Freibetrag", fmtEur(taxable))
        + row("Steuer ca. (" + pct(rate) + " %)", fmtEur(taxable * rate), "total")
        + '<div class="small-hint">Fällig i. d. R. Anfang Januar ' + (year + 1) + ".</div></div>"
        + '<div class="table-wrap"><table><thead><tr><th>Position</th><th class="num">1.1.</th><th class="num">31.12.</th><th class="num">Pauschale</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
    }
    function renderSingle() {
      const s = settings();
      if (!$("vpBz").value) { $("vpResult").innerHTML = ""; return; }
      const r = calcVorabpauschale(Object.assign({}, s, {
        wert0101: num("vpW0"), wert3112: num("vpW1"), ausschuettungen: num("vpAus"), monateVorErwerb: parseInt($("vpMonths").value, 10) || 0,
      }));
      $("vpResult").innerHTML =
        row("Basisertrag (1.1.-Wert × 70 % × Basiszins)", fmtEur(r.basisertrag))
        + row("Wertsteigerung im Jahr (Obergrenze)", fmtEur(r.mehrbetrag))
        + row("Vorabpauschale", fmtEur(r.vorab), "strong")
        + row("nach Teilfreistellung", fmtEur(r.nachTfs))
        + row("nach Freibetrag", fmtEur(r.nachFreibetrag))
        + row("Steuer ca. (" + pct(r.rate) + " %)", fmtEur(r.steuer), "total");
    }
    function prefillSingle() {
      const year = parseInt($("vpYear").value, 10);
      const isin = $("vpIsin").value;
      if (!isin) return;
      const today = todayIsoLocal();
      const endIso = (year + "-12-31") > today ? today : year + "-12-31";
      const a = etfValueAtDate(view, isin, year + "-01-01");
      const b = etfValueAtDate(view, isin, endIso);
      $("vpW0").value = a.ok ? a.value.toFixed(2) : "";
      $("vpW1").value = b.ok ? b.value.toFixed(2) : "";
    }
    function refresh() { renderAll(); renderSingle(); }
    ["vpBz", "vpTfs", "vpKist", "vpFree"].forEach((id) => {
      $(id).addEventListener("input", refresh);
      $(id).addEventListener("change", refresh);
    });
    ["vpW0", "vpW1", "vpAus", "vpMonths"].forEach((id) => {
      $(id).addEventListener("input", renderSingle);
      $(id).addEventListener("change", renderSingle);
    });
    $("vpYear").addEventListener("change", () => {
      const y = parseInt($("vpYear").value, 10);
      $("vpBz").value = BASISZINS_BY_YEAR[y] != null ? BASISZINS_BY_YEAR[y] : "";
      prefillSingle(); refresh();
    });
    $("vpIsin").addEventListener("change", () => { prefillSingle(); renderSingle(); });
    $("vpYear").value = String(new Date().getFullYear());
    $("vpBz").value = BASISZINS_BY_YEAR[new Date().getFullYear()] != null ? BASISZINS_BY_YEAR[new Date().getFullYear()] : "";
    refresh();
  }

  // Leeres Depot: Ersteinrichtung per PDF (ING) oder von Hand, statt einer Sackgasse
  const MONTH_NAMES_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

  // Monats-/Jahresansicht der Einzahlungen (Reiter "Daten"), live ohne Re-Render
  function setupDepositMonthNav() {
    const table = document.getElementById("depTable");
    const monthSel = document.getElementById("depMonthSel");
    const yearSel = document.getElementById("depYearSel");
    if (!table || !monthSel || !yearSel) return;
    const st = depFilterState;
    const years = new Set(Array.from(table.querySelectorAll("tbody tr")).map((r) => (r.getAttribute("data-date") || "").slice(0, 4)).filter(Boolean));
    years.add(todayIsoLocal().slice(0, 4));
    function sync() {
      if (st.year !== "all") years.add(st.year);
      yearSel.innerHTML = '<option value="all">Alle Jahre</option>' + Array.from(years).sort().reverse().map((y) => '<option value="' + y + '">' + y + "</option>").join("");
      yearSel.value = st.year;
      monthSel.value = st.year === "all" ? "all" : st.month;
      monthSel.disabled = st.year === "all";
    }
    function apply() {
      const prefix = st.year === "all" ? "" : (st.month === "all" ? st.year : st.year + "-" + st.month);
      const label = st.year === "all" ? "Alle Einzahlungen" : (st.month === "all" ? "Jahr " + st.year : MONTH_NAMES_DE[parseInt(st.month, 10) - 1] + " " + st.year);
      let visible = 0, sum = 0;
      table.querySelectorAll("tbody tr").forEach((row) => {
        const match = !prefix || (row.getAttribute("data-date") || "").startsWith(prefix);
        row.style.display = match ? "" : "none";
        if (match) { visible++; sum += parseFloat(row.getAttribute("data-amount")) || 0; }
      });
      document.getElementById("depEmpty").style.display = visible === 0 ? "block" : "none";
      document.getElementById("depSummary").innerHTML = "<b>" + label + "</b> · " + visible + " Einzahlung(en)"
        + '<div class="month-sums"><span>Summe <b>' + fmtEur(sum) + "</b></span></div>";
    }
    function shift(delta) {
      if (st.year === "all") return;
      let y = parseInt(st.year, 10);
      if (st.month === "all") y += delta;
      else {
        let m = parseInt(st.month, 10) + delta;
        if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
        st.month = String(m).padStart(2, "0");
      }
      st.year = String(y);
      sync(); apply();
    }
    monthSel.addEventListener("change", () => { st.month = monthSel.value; apply(); });
    yearSel.addEventListener("change", () => { st.year = yearSel.value; sync(); apply(); });
    document.getElementById("depPrev").addEventListener("click", () => shift(-1));
    document.getElementById("depNext").addEventListener("click", () => shift(1));
    document.getElementById("depFilterReset").addEventListener("click", () => {
      st.year = todayIsoLocal().slice(0, 4); st.month = todayIsoLocal().slice(5, 7);
      sync(); apply();
    });
    sync(); apply();
  }

  // ============================================================
  // Positions-Details (Tipp auf eine Position): Stueck, Kaufpreis, Rendite seit Kauf, Verlauf
  // ============================================================
  // Einstandswert (geschaetzt): Wert beim ersten Auftauchen + Stueck-Zuwaechse x Kurs am Stichtag,
  // bei Verkaeufen anteilig verringert, + Einzahlungen nach dem letzten Stichtag + manuelle Kaeufe.
  function positionCost(view, isin) {
    const snaps = view.realSnapshots;
    let cost = 0, prev = 0, started = false;
    for (const s of snaps) {
      const p = s.positions.find((x) => x.ISIN === isin);
      const st = p ? p.Stueck : 0;
      const unit = p && p.Stueck ? p.Kurswert / p.Stueck : 0;
      if (!started) {
        if (st > 0) { cost = p.Kurswert; started = true; prev = st; }
        continue;
      }
      if (st > prev + 1e-9) cost += (st - prev) * unit;
      else if (st < prev - 1e-9) cost = prev ? cost * (st / prev) : 0;
      prev = st;
    }
    const last = snaps.length ? snaps[snaps.length - 1] : null;
    if (last) {
      const lastPos = last.positions.find((x) => x.ISIN === isin);
      const total = last.positions.reduce((a, p) => a + p.Kurswert, 0);
      for (const dep of view.deposits) {
        if (dep.date <= last.date || !(dep.amount > 0)) continue;
        if (dep.isin) { if (dep.isin === isin) cost += dep.amount; }
        else if (lastPos && total) cost += dep.amount * (lastPos.Kurswert / total);
      }
    }
    for (const m of (view.manualPositions || [])) {
      if (m.ISIN === isin) cost += m.Einstand != null ? m.Einstand : m.Stueck * m.Kurs;
    }
    return cost;
  }

  function positionSeries(views, isin) {
    const map = new Map();
    views.forEach((v) => v.snapshots.forEach((s) => {
      const p = s.positions.find((x) => x.ISIN === isin);
      if (p && p.Stueck) map.set(s.date, p.Kurswert / p.Stueck);
    }));
    const h = loadPriceHistory(isin);
    if (h && h.dates) h.dates.forEach((d, i) => map.set(d, h.closes[i]));
    const today = todayIsoLocal();
    const cp = views.map((v) => v.currentPrices && v.currentPrices[isin]).find((x) => x > 0);
    if (cp && !map.has(today)) map.set(today, cp);
    const dates = Array.from(map.keys()).sort();
    return { dates, prices: dates.map((d) => map.get(d)) };
  }

  const POS_RANGES = [["1w", "1W", 7], ["1m", "1M", 30], ["3m", "3M", 91], ["6m", "6M", 182], ["1y", "1J", 365], ["max", "Max", 0]];
  let posRange = "max";
  let posSheetState = null;

  function drawPosChart() {
    if (!posSheetState) return;
    const el = document.getElementById("posChart");
    const { series, avgPrice } = posSheetState;
    const days = (POS_RANGES.find((r) => r[0] === posRange) || POS_RANGES[5])[2];
    const today = todayIsoLocal();
    let startIso = "";
    if (days) { const d = parseIsoLocal(today); d.setDate(d.getDate() - days); startIso = fmtIsoLocal(d); }
    let idx = series.dates.map((d, i) => i).filter((i) => !startIso || series.dates[i] >= startIso);
    const prevIdx = startIso ? series.dates.map((d, i) => i).filter((i) => series.dates[i] < startIso).pop() : undefined;
    const inRange = idx.length;
    if (prevIdx !== undefined) idx = [prevIdx].concat(idx);
    if (inRange < 1 || idx.length < 2) {
      if (typeof Plotly !== "undefined") { try { Plotly.purge(el); } catch (e) { /* ignorieren */ } }
      el.innerHTML = '<div class="empty" style="padding:24px 8px">Für diesen Zeitraum liegen zu wenige Kurspunkte vor. Im Reiter „Kurse“ kannst du weitere Kurse eintragen.</div>';
      return;
    }
    el.innerHTML = "";
    const pc = getPlotColors();
    const xs = idx.map((i) => series.dates[i]), ys = idx.map((i) => series.prices[i]);
    const traces = [{
      x: xs, y: ys, type: "scatter", mode: ys.length <= 40 ? "lines+markers" : "lines", name: "Kurs",
      line: { color: pc.line, width: 2.5, shape: "linear" }, marker: { size: 6, color: pc.line, line: { color: pc.card, width: 2 } },
      hovertemplate: "%{x|%d.%m.%Y}<br>%{y:,.2f} €<extra></extra>",
    }];
    if (avgPrice > 0) {
      traces.push({
        x: [startIso || xs[0], xs[xs.length - 1]], y: [avgPrice, avgPrice], type: "scatter", mode: "lines", name: "Ø Kaufpreis",
        line: { color: pc.warn, width: 1.5, dash: "dash" }, hovertemplate: "Ø Kaufpreis %{y:,.2f} €<extra></extra>",
      });
    }
    proPlot("posChart", traces, {
      height: isMobile() ? 240 : 300, margin: { t: 28, l: 10, r: 10, b: 30 }, showlegend: true,
      xaxis: { type: "date", range: [startIso || xs[0], today > xs[xs.length - 1] ? today : xs[xs.length - 1]] },
      yaxis: { tickformat: ",.2f", ticksuffix: " €" }, hovermode: "x unified",
    });
  }

  function openPositionSheet(isin) {
    const keys = currentDepot === "combined" ? shownDepotKeys() : [currentDepot];
    const views = keys.map((k) => loadSingleDepotData(k));
    let stueck = 0, value = 0, cost = 0, total = 0, name = isin;
    views.forEach((v) => {
      if (!v.latest) return;
      v.latest.positions.forEach((p) => {
        total += p.Kurswert;
        if (p.ISIN === isin) { stueck += p.Stueck; value += p.Kurswert; name = p.Bezeichnung; cost += positionCost(v, isin); }
      });
    });
    if (!stueck) return;
    const price = value / stueck;
    const avg = cost > 0 ? cost / stueck : 0;
    const gain = value - cost;
    const pct = cost > 0 ? gain / cost * 100 : 0;
    const cls = gain >= 0 ? "positive" : "negative";
    const sign = gain >= 0 ? "+" : "−";
    posSheetState = { isin, series: positionSeries(views, isin), avgPrice: avg };
    document.getElementById("posContent").innerHTML = `
      <h3 id="posTitle">${escHtml(name)}</h3>
      <div class="mono pos-isin">${escHtml(isin)}</div>
      <div class="pos-hero">
        <div class="pos-value">${fmtEur(value)}</div>
        ${cost > 0 ? `<span class="hero-badge ${cls}">${sign}${fmtEur(Math.abs(gain))} · ${sign}${Math.abs(pct).toLocaleString("de-DE", { maximumFractionDigits: 2 })} % seit Kauf</span>` : ""}
      </div>
      <div class="pos-stats">
        <div class="pos-stat"><div class="ps-label">Stückzahl</div><div class="ps-value">${stueck.toLocaleString("de-DE", { maximumFractionDigits: 4 })}</div></div>
        <div class="pos-stat"><div class="ps-label">Aktueller Kurs</div><div class="ps-value">${fmtEur(price)}</div></div>
        <div class="pos-stat"><div class="ps-label">Ø Kaufpreis</div><div class="ps-value">${avg > 0 ? fmtEur(avg) : "–"}</div></div>
        <div class="pos-stat"><div class="ps-label">Einstandswert</div><div class="ps-value">${cost > 0 ? fmtEur(cost) : "–"}</div></div>
        <div class="pos-stat"><div class="ps-label">Rendite seit Kauf</div><div class="ps-value ${cost > 0 ? cls : ""}">${cost > 0 ? sign + Math.abs(pct).toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " %" : "–"}</div></div>
        <div class="pos-stat"><div class="ps-label">Anteil am Depot</div><div class="ps-value">${total ? (value / total * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 }) : "0"} %</div></div>
      </div>
      <div class="pos-ranges" role="group" aria-label="Zeitraum">
        ${POS_RANGES.map((r) => '<button type="button" class="range-btn' + (r[0] === posRange ? " active" : "") + '" data-prange="' + r[0] + '">' + r[1] + "</button>").join("")}
      </div>
      <div id="posChart"></div>
      <div class="small-hint">Kaufpreis und Einstandswert sind geschätzt: aus den Stichtagen (Zukäufe zum Kurs des Stichtags), Einzahlungen nach dem letzten Stichtag und manuell eingetragenen Käufen. Bestand, der schon beim ersten Stichtag vorhanden war, zählt mit dem damaligen Wert.</div>`;
    document.querySelectorAll("#posContent [data-prange]").forEach((b) => {
      b.addEventListener("click", () => {
        posRange = b.getAttribute("data-prange");
        document.querySelectorAll("#posContent [data-prange]").forEach((x) => x.classList.toggle("active", x === b));
        drawPosChart();
      });
    });
    document.getElementById("posSheet").classList.add("open");
    drawPosChart();
  }
  function closePositionSheet() {
    document.getElementById("posSheet").classList.remove("open");
    posSheetState = null;
  }

  function renderEmptyDepot(depotKey) {
    const cfg = DEPOTS[depotKey];
    headerSub.textContent = cfg.label + " · noch keine Daten";
    dashboardEl.innerHTML = `
      <div class="card">
        <h2>🏁 ${cfg.label}: Depot einrichten</h2>
        <p class="lead">Hier ist noch nichts gespeichert. Lege den ersten Stand deines Depots an – danach stehen alle Reiter (Charts, Kurse, Steuer, Daten) zur Verfügung.</p>
        ${cfg.supportsPdfUpload ? `
        <div class="dropzone" id="dropzone">
          <div class="icon">📄</div>
          <div class="main">Depotauszug (PDF) hier ablegen oder klicken</div>
          <div class="sub">Wird automatisch ausgelesen und gespeichert</div>
          <input type="file" id="fileInput" accept="application/pdf" multiple>
        </div>
        <p class="lead" style="text-align:center">– oder von Hand –</p>` : ""}
        <div class="calc-grid">
          <div class="field"><label>Datum des Stands</label><input type="date" id="emptyDate" value="${todayIsoLocal()}" max="${todayIsoLocal()}"></div>
          <div class="field"><label>Bezeichnung</label><input type="text" id="emptyName" placeholder="z. B. iShares Core MSCI World"></div>
          <div class="field"><label>ISIN</label><input type="text" id="emptyIsin" placeholder="z. B. IE00B4L5Y983" autocapitalize="characters" autocomplete="off" spellcheck="false"></div>
          <div class="field"><label>Stück</label><input type="number" id="emptyStueck" step="0.0001" min="0" inputmode="decimal"></div>
          <div class="field"><label>Kurs pro Stück (€)</label><input type="number" id="emptyKurs" step="0.0001" min="0" inputmode="decimal"></div>
        </div>
        <button class="btn primary block" id="emptyCreateBtn" type="button">Depot anlegen</button>
        <p class="small-hint">Weitere Positionen, Einzahlungen und Kurse ergänzt du danach im Reiter „Daten“.</p>
      </div>
      `;
    document.getElementById("emptyCreateBtn").addEventListener("click", () => {
      const date = document.getElementById("emptyDate").value;
      const name = document.getElementById("emptyName").value.trim();
      const isin = document.getElementById("emptyIsin").value.trim().toUpperCase();
      const stueck = parseFloat(String(document.getElementById("emptyStueck").value).replace(",", "."));
      const kurs = parseFloat(String(document.getElementById("emptyKurs").value).replace(",", "."));
      if (!date || !name || !isin || !(stueck > 0) || !(kurs > 0)) { logStatus("Bitte alle Felder ausfüllen (Stück und Kurs größer 0).", "warn"); return; }
      saveSnapshot(depotKey, { date, dateDisplay: isoToDisplay(date), positions: [{ Bezeichnung: name, ISIN: isin, WKN: "", Stueck: stueck, Kurswert: stueck * kurs }], source: "Manuell" });
      logStatus("✓ Depot angelegt.", "success");
      renderDashboard();
    });
    const dz = document.getElementById("dropzone"), fi = document.getElementById("fileInput");
    if (dz && fi) {
      dz.addEventListener("click", () => fi.click());
      fi.addEventListener("change", (e) => { handleFiles(e.target.files); fi.value = ""; });
    }
  }
  function renderWealthCard() {
    const hidden = loadCombinedHidden();
    const today = todayIsoLocal();
    const depots = Object.keys(DEPOTS).map((k) => {
      const d = loadSingleDepotData(k);
      return { key: k, icon: k === "ing" ? "🏦" : "📱", label: DEPOTS[k].label + " Depot", value: d.latest ? d.latest.positions.reduce((a, p) => a + p.Kurswert, 0) : 0 };
    });
    const accounts = Object.keys(ACCOUNTS).map((k) => ({ key: k, icon: ACCOUNTS[k].icon, label: ACCOUNTS[k].label, value: computeAccountBalance(k, today) }));
    const grpDepots = !hidden.has("grp:depots"), grpAccs = !hidden.has("grp:accounts");
    const included = (grpOn, r) => grpOn && !hidden.has(r.key);
    const depotSum = depots.filter((r) => included(grpDepots, r)).reduce((a, r) => a + r.value, 0);
    const accSum = accounts.filter((r) => included(grpAccs, r)).reduce((a, r) => a + r.value, 0);
    const total = depotSum + accSum;
    const row = (r, grpOn) => {
      const on = included(grpOn, r);
      return '<label class="wealth-row' + (on ? "" : " off") + '"><input type="checkbox" data-hide-key="' + r.key + '"' + (hidden.has(r.key) ? "" : " checked") + '>'
        + '<span class="wr-label">' + r.icon + " " + escHtml(r.label) + '</span><span class="wr-val">' + (on ? fmtEur(r.value) : "ausgeblendet") + "</span></label>";
    };
    const chip = (key, on, title, sum) => '<label class="wealth-chip' + (on ? " on" : "") + '"><input type="checkbox" data-hide-key="' + key + '"' + (on ? " checked" : "") + '>'
      + '<span class="wc-title">' + title + '</span><span class="wc-val">' + (on ? fmtEur(sum) : "ausgeblendet") + "</span></label>";
    return `
        <div class="card wealth-card">
          <h2>💼 Gesamtvermögen</h2>
          <div class="wealth-total">${grpDepots || grpAccs ? fmtEur(total) : "–"}</div>
          <div class="wealth-groups">
            ${chip("grp:depots", grpDepots, "🏦 Depots gesamt", depotSum)}
            ${chip("grp:accounts", grpAccs, "💳 Konten gesamt", accSum)}
          </div>
          <div class="wealth-list">
            <h4>Depots</h4>
            ${depots.map((r) => row(r, grpDepots)).join("")}
            <h4>Konten</h4>
            ${accounts.map((r) => row(r, grpAccs)).join("")}
          </div>
          <div class="small-hint">Mit den Häkchen blendest du Depots, Konten oder ganze Gruppen aus. Ausgeblendetes zählt nicht mit – auch nicht in den Charts dieser Übersicht.</div>
        </div>`;
  }
  function wireWealthToggles() {
    dashboardEl.querySelectorAll("[data-hide-key]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const h = loadCombinedHidden();
        const k = cb.getAttribute("data-hide-key");
        if (cb.checked) h.delete(k); else h.add(k);
        saveCombinedHidden(h);
        renderDashboard();
      });
    });
  }

  function renderEmptyCombined() {
    const anyDepotData = Object.keys(DEPOTS).some((k) => loadSingleDepotData(k).snapshots.length > 0);
    const anyAccountData = Object.keys(ACCOUNTS).some((k) => loadAccountTransactions(k).length > 0 || ACCOUNTS[k].startBalance !== 0);
    if (anyDepotData || anyAccountData) {
      headerSub.textContent = "Gesamtübersicht";
      dashboardEl.innerHTML = renderWealthCard() + (anyDepotData
        ? '<div class="card"><div class="empty">Die Depots sind ausgeblendet. Blende sie oben wieder ein, um Charts und Depotwerte zu sehen.</div></div>'
        : '<div class="card"><p class="lead">Noch keine Depotdaten. Richte ein Depot über das Menü ein.</p></div>');
      wireWealthToggles();
      return;
    }

    headerSub.textContent = "Noch keine Depotdaten";
    dashboardEl.innerHTML = `
      <div class="card">
        <h2>🏁 Noch keine Depotdaten</h2>
        <p class="lead">Richte zuerst ein Depot ein. Die Gesamtübersicht erscheint, sobald Daten vorhanden sind.</p>
        <button class="btn primary block" data-goto="ing" type="button">🏦 ING DiBa Depot einrichten</button>
        <button class="btn block" data-goto="tr" type="button">📱 Trade Republic Depot einrichten</button>
      </div>
      `;
    dashboardEl.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => {
      const sel = document.getElementById("depotSelect");
      sel.value = b.getAttribute("data-goto");
      sel.dispatchEvent(new Event("change"));
    }));
  }

  function renderDashboard() {
    for (const k of Object.keys(pendingCharts)) delete pendingCharts[k];
    const validTabs = isAccountId(currentDepot) ? ["overview", "txns", "rules"]
      : currentDepot === "combined" ? ["overview", "charts"] : ["overview", "charts", "kurse", "steuer", "data"];
    if (!validTabs.includes(activeTab)) activeTab = "overview";
    const modeChip = document.getElementById("modeChip");
    const depotSel = document.getElementById("depotSelect");
    if (modeChip && depotSel && depotSel.selectedIndex >= 0) modeChip.textContent = depotSel.options[depotSel.selectedIndex].text + "  ▾";
    processRecurringRules();
    if (isAccountId(currentDepot)) { renderAccountView(currentDepot); return; }
    const view = loadViewData();
    const { snapshotsObj, isoDates, deposits, realSnapshots, currentPrices, todaySnap, snapshots, latest, first, latestReal, cfg, manualPositions } = view;

    if (!latest) {
      if (currentDepot === "combined") renderEmptyCombined(); else renderEmptyDepot(currentDepot);
      return;
    }

    headerSub.textContent = `${cfg.label} · ${isoDates.length} Stichtage · ${isoToDisplay(first.date)} – ${isoToDisplay(latest.date)} · ${latest.positions.length} Positionen aktuell` + (todaySnap ? " · inkl. heutiger Kurswerte" : "");

    const nameByIsin = {};
    for (const snap of snapshots) for (const p of snap.positions) nameByIsin[p.ISIN] = p.Bezeichnung;
    const allIsins = Object.keys(nameByIsin);
    const colorByIsin = {};
    allIsins.forEach((isin, i) => (colorByIsin[isin] = getPlotColors().palette[i % 8]));

    const totalNow = latest.positions.reduce((s, p) => s + p.Kurswert, 0);
    const totalDeposited = deposits.reduce((s, d) => s + d.amount, 0);
    const absGain = totalNow - totalDeposited;
    const simplePct = totalDeposited ? (totalNow / totalDeposited - 1) * 100 : null;
    const xirrPct = computeXirrPct(deposits, totalNow, latest.date);
    const estXirrPct = computeEstimatedXirrPct(snapshots, totalNow, latest.date);

    const latestSorted = [...latest.positions].sort((a, b) => b.Kurswert - a.Kurswert);

    // ---- Hero-Bereich (grosser Depotwert, Parqet-artig) ----
    const usingManual = deposits.length > 0;
    const renditeForHero = usingManual ? xirrPct : estXirrPct;
    const renditeLabel = usingManual ? "Rendite p.a. (IRR)" : "Rendite p.a.";
    const gainForHero = usingManual ? absGain : null;
    const gainPctForHero = usingManual ? simplePct : renditeForHero;
    let heroBadge = "";
    if (usingManual && gainForHero != null) {
      const cls = gainForHero >= 0 ? "positive" : "negative";
      const sign = gainForHero >= 0 ? "+" : "";
      heroBadge = `<span class="hero-badge ${cls}">${sign}${fmtEur(gainForHero)} · ${fmtPct(gainPctForHero)}</span>`;
    } else if (renditeForHero != null) {
      const cls = renditeForHero >= 0 ? "positive" : "negative";
      heroBadge = `<span class="hero-badge ${cls}">${fmtPct(renditeForHero)} p.a. <span class="est-badge">geschätzt</span></span>`;
    }
    const heroStats = `
      <div class="hero-stat"><div class="hs-label">Eingezahlt</div><div class="hs-value">${usingManual ? fmtEur(totalDeposited) : "– €"}</div></div>
      <div class="hero-stat"><div class="hs-label">${renditeLabel}</div><div class="hs-value ${renditeForHero == null ? "" : renditeForHero >= 0 ? "positive" : "negative"}">${renditeForHero == null ? "n/v" : fmtPct(renditeForHero)}</div></div>
      <div class="hero-stat"><div class="hs-label">Positionen</div><div class="hs-value">${latest.positions.length}</div></div>
      <div class="hero-stat"><div class="hs-label">Stichtage</div><div class="hs-value">${isoDates.length}</div></div>`;

    // ---- Deposits table ----
    const nameByIsinAll = {};
    for (const snap of snapshots) for (const p of snap.positions) nameByIsinAll[p.ISIN] = p.Bezeichnung;
    const depositRows = [...deposits].reverse().map((d) => `
      <tr data-date="${d.date}" data-amount="${d.amount}">
        <td>${isoToDisplay(d.date)}</td>
        <td class="num">${fmtEur(d.amount)}</td>
        <td>${d.isin ? (nameByIsinAll[d.isin] || d.isin) : "Portfolio (anteilig)"}</td>
        <td>${d.note || ""}</td>
        <td style="text-align:right"><button class="del-btn" data-del-dep="${d.id}" title="Löschen">🗑</button></td>
      </tr>`).join("");

    // ---- Snapshot management rows (nicht relevant/nicht gerendert bei combined) ----
    const snapshotByIso = {};
    for (const s of realSnapshots) snapshotByIso[s.date] = s;
    const mgmtRows = [...isoDates].reverse().map((iso) => {
      const snap = snapshotByIso[iso];
      if (!snap) return "";
      const total = snap.positions.reduce((s, p) => s + p.Kurswert, 0);
      return `<tr>
        <td>${isoToDisplay(iso)}</td>
        <td class="num">${fmtEur(total)}</td>
        <td class="num">${snap.positions.length}</td>
        <td class="mono">${snap.source || ""}</td>
        <td style="text-align:right"><button class="del-btn" data-del-snap="${iso}" title="Stichtag löschen">🗑</button></td>
      </tr>`;
    }).join("");

    // ---- Position table rows ----
    const posRows = latestSorted.map((r) => {
      const weight = totalNow ? (r.Kurswert / totalNow) * 100 : 0;
      const color = colorByIsin[r.ISIN];
      return `<tr class="pos-row" data-pos-isin="${r.ISIN}" tabindex="0" title="Details anzeigen">
        <td><span class="dot" style="background:${color}"></span>${r.Bezeichnung}<span class="pos-chev">›</span></td>
        <td class="mono">${r.ISIN}</td>
        <td class="num">${r.Stueck.toLocaleString("de-DE", { maximumFractionDigits: 4 })}</td>
        <td class="num">${fmtEur(r.Kurswert)}</td>
        <td class="num">${weight.toFixed(1)} %</td>
      </tr>`;
    }).join("");

    const priceInputs = latestReal.positions.map((p) => `
      <div class="field">
        <label>${p.Bezeichnung}</label>
        <input type="number" step="0.01" min="0" class="price-input" data-isin="${p.ISIN}"
               value="${(currentPrices[p.ISIN] ?? (p.Kurswert / p.Stueck)).toFixed(2)}">
      </div>`).join("");

    const regionBreakdown = computeBlendedBreakdown(latest.positions, weightsMap("region", latest.positions));
    const sectorBreakdown = computeBlendedBreakdown(latest.positions, weightsMap("sector", latest.positions));

    dashboardEl.innerHTML = `
      ${tabsHtml(currentDepot === "combined"
        ? [["overview", "📊", "Übersicht"], ["charts", "📈", "Charts"]]
        : [["overview", "📊", "Übersicht"], ["charts", "📈", "Charts"], ["kurse", "💶", "Kurse"], ["steuer", "🧮", "Steuer"], ["data", "🗂", "Daten"]], activeTab)}

      <div class="tab-panel" id="tab-overview" style="display:${activeTab === "overview" ? "block" : "none"}">
        ${currentDepot === "combined" ? renderWealthCard() : ""}
        <div class="hero-card">
          <div class="hero-top">
            <div>
              <div class="hero-label">${currentDepot === "combined" ? "Depotwert (eingeblendete Depots)" : "Depotwert"} · Stand ${isoToDisplay(latest.date)}</div>
              <div class="hero-value">${fmtEur(totalNow)}</div>
              ${heroBadge}
            </div>
          </div>
          <div class="hero-stats">${heroStats}</div>
        </div>

        <div class="card">
          <h2>Positionen (Stand ${isoToDisplay(latest.date)}${todaySnap ? " <span class=\"est-badge\">aktualisiert</span>" : ""})</h2>
          <p class="small-hint" style="margin:-4px 0 8px;text-align:center">Tippe auf eine Position für Details und Verlauf.</p>
          <div class="table-wrap"><table>
            <thead><tr><th>Wertpapier</th><th>ISIN</th><th class="num">Stück</th><th class="num">Kurswert</th><th class="num">Gewichtung</th></tr></thead>
            <tbody>${posRows}</tbody>
          </table></div>
          <details class="fold"><summary>ℹ️ Hinweise zur Rendite</summary><div class="fold-body"><div class="note" style="margin-top:0">
            "Rendite p.a." ist der interne Zinsfuß (XIRR) über alle Ein-/Auszahlungen und den aktuellen
            Depotwert – die zeitgewichtete, tatsächliche persönliche Rendite. Im Graphen oben wird sie
            zusätzlich als Linie an jedem Stichtag dargestellt (rechte Achse), damit du siehst, wie sie sich
            über die Zeit entwickelt hat. Ohne manuell eingetragene Einzahlungen wird sie automatisch aus
            den Stückzahl-Änderungen zwischen den Stichtagen geschätzt – das ist eine Näherung. Für die
            genaue Rendite trag im Reiter "Daten" deine tatsächlichen Einzahlungen ein.
            <br><br>
            Warum schwankt die gelbe Rendite-Linie besonders am Anfang stark (z. B. zwischen -7 % und
            +19 %)? Das ist normal bei der IRR-Berechnung: Solange erst wenig Kapital eingezahlt und wenig
            Zeit vergangen ist, wirkt sich jede kleine Wertschwankung sehr stark auf die <b>annualisierte</b>
            Rendite aus – ein Kursrücksetzer kurz nach einer großen Einzahlung sieht dann nach einer riesigen
            Renditeschwankung aus, obwohl es in Euro nur ein kleiner Betrag ist. Mit wachsendem Kapital und
            längerer Anlagedauer beruhigt sich die Linie automatisch (wie du ab 2024 gut siehst).
            ${todaySnap ? `<br><br>Der Stand "${isoToDisplay(latest.date)}" ist <b>hochgerechnet</b>: Bestände aus dem letzten
            echten Depotauszug (${isoToDisplay(latestReal.date)}) neu bewertet zu den aktuellen Kursen im
            Reiter "Daten", zzgl. seither erfasster Einzahlungen. Sobald du einen neuen
            echten Depotauszug hochlädst, wird das automatisch durch die exakten Werte ersetzt.` : ""}
          </div></div></details>
        </div>
      </div>

      <div class="tab-panel" id="tab-charts" style="display:${activeTab === "charts" ? "block" : "none"}">
        <div class="card">
          ${subtabsHtml("chart", [["verlauf", "Verlauf"], ["zeit", "Zusammensetzung"], ["aktuell", "Aufteilung"], ["regionen", "Regionen"], ["branchen", "Branchen"]], chartTab)}
          <div ${subpaneAttrs("chart", "verlauf", chartTab)}>
            <div id="depositChart"></div>
            ${rangeSelectorHtml()}
          </div>
          <div ${subpaneAttrs("chart", "zeit", chartTab)}><div id="areaChart"></div></div>
          <div ${subpaneAttrs("chart", "aktuell", chartTab)}><div id="donutChart"></div><div id="donutLegend" class="legend-list"></div></div>
          <div ${subpaneAttrs("chart", "regionen", chartTab)}>
            <div id="regionChart"></div>
            <div class="small-hint">Geschätzt aus den MSCI-Index-Factsheets (Stand 30.06.2026), nicht aus Live-Fondsholdings.</div>
          </div>
          <div ${subpaneAttrs("chart", "branchen", chartTab)}>
            <div id="sectorChart"></div>
            <div class="small-hint">Geschätzt aus den MSCI-Index-Factsheets (Stand 30.06.2026), nicht aus Live-Fondsholdings.</div>
          </div>
        </div>
      </div>

      ${currentDepot !== "combined" ? `
      <div class="tab-panel" id="tab-kurse" style="display:${activeTab === "kurse" ? "block" : "none"}">${renderKurseTabHtml(currentDepot, view)}</div>
      <div class="tab-panel" id="tab-steuer" style="display:${activeTab === "steuer" ? "block" : "none"}">${renderSteuerTabHtml(currentDepot, view)}</div>

      <div class="tab-panel" id="tab-data" style="display:${activeTab === "data" ? "block" : "none"}">
        ${cfg.supportsPdfUpload ? `
        <div class="dropzone" id="dropzone">
          <div class="icon">📄</div>
          <div class="main">PDF(s) hier ablegen oder klicken zum Auswählen</div>
          <div class="sub">Neue Depotauszüge werden automatisch ausgelesen und gespeichert</div>
          <input type="file" id="fileInput" accept="application/pdf" multiple>
        </div>` : `
        <div class="card">
          <div class="note">Für ${cfg.label} gibt es keinen PDF-Import. Trage Einzahlungen, Positionen und Kurse unten
          bzw. im Reiter „Kurse“ von Hand ein.</div>
        </div>`}

        ${renderWeightAssignHtml(latest.positions)}

        <div class="card">
          <h2>Position manuell hinzufügen <span class="sub-h2">– z. B. Einzelkäufe außerhalb von Sparplan/PDF-Import</span></h2>
          <div class="deposit-form">
            <div class="field"><label>ISIN</label><input type="text" id="manualIsin" placeholder="z.B. IE00B4L5Y983" style="text-transform:uppercase"></div>
            <div class="field"><label>Bezeichnung</label><input type="text" id="manualName" placeholder="z.B. iShares Core MSCI World"></div>
            <div class="field"><label>Stück</label><input type="number" id="manualShares" step="0.000001" min="0" placeholder="z.B. 10"></div>
            <div class="field"><label>Kurs (€)</label><input type="number" id="manualPrice" step="0.01" min="0" placeholder="z.B. 89,45"></div>
            <button class="btn primary" id="addManualPosBtn">+ Position hinzufügen</button>
          </div>
          ${manualPositions.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Bezeichnung</th><th>ISIN</th><th class="num">Stück</th><th class="num">Kurs</th><th></th></tr></thead>
            <tbody>${manualPositions.map((m) => `<tr>
              <td>${m.Bezeichnung}</td><td class="mono">${m.ISIN}</td>
              <td class="num">${m.Stueck.toLocaleString("de-DE", { maximumFractionDigits: 6 })}</td>
              <td class="num">${fmtEur(m.Kurs)}</td>
              <td style="text-align:right"><button class="del-btn" data-del-manual="${m.ISIN}" title="Löschen">🗑</button></td>
            </tr>`).join("")}</tbody>
          </table></div>` : `<div class="empty" style="padding:16px">Noch keine manuellen Positionen.</div>`}
          <div class="note">Existiert die ISIN bereits im Depot (z. B. bei einem Nachkauf), wird die Stückzahl addiert.
          Neue ISINs erscheinen als zusätzliche Position. Die Werte fließen sofort in Charts, Regionen-/Branchengewichtung
          und die Positionsliste ein – historische Stichtage bleiben unverändert.</div>
        </div>

        <div class="card">
          <h2>Einzahlungen verwalten</h2>
          <div class="deposit-form">
            <div class="field"><label>Datum</label><input type="date" id="depDate"></div>
            <div class="field"><label>Betrag (€)</label><input type="number" id="depAmount" step="0.01" min="0" placeholder="z.B. 500"></div>
            <div class="field"><label>Ziel-ETF</label>
              <select id="depIsin">
                <option value="">Gesamtes Portfolio (anteilig)</option>
                ${latestReal.positions.map((p) => `<option value="${p.ISIN}">${p.Bezeichnung}</option>`).join("")}
              </select>
            </div>
            <div class="field"><label>Notiz (optional)</label><input type="text" id="depNote" placeholder="z.B. Sparplan, Einmalanlage"></div>
            <button class="btn primary" id="addDepositBtn">+ Einzahlung hinzufügen</button>
          </div>
          <div class="note">Wähle ein Ziel-ETF, wenn die Einzahlung gezielt in ein bestimmtes ETF fließt (z. B. ein
          einzelner Kauf) – dann wird sie in der Hochrechnung vollständig diesem ETF zugerechnet. Ohne Auswahl wird
          sie anteilig nach der aktuellen Portfolio-Aufteilung investiert (z. B. für einen breiten Sparplan über
          alle Positionen).</div>
          ${deposits.length ? `
          <div class="month-nav">
            <button class="btn" id="depPrev" type="button" aria-label="Vorheriger Zeitraum">◀</button>
            <select id="depMonthSel" aria-label="Monat">
              <option value="all">Ganzes Jahr</option>
              ${MONTH_NAMES_DE.map((n, i) => `<option value="${String(i + 1).padStart(2, "0")}">${n}</option>`).join("")}
            </select>
            <select id="depYearSel" aria-label="Jahr"><option value="all">Alle Jahre</option></select>
            <button class="btn" id="depNext" type="button" aria-label="Nächster Zeitraum">▶</button>
          </div>
          <div class="month-summary" id="depSummary"></div>
          <div style="margin-bottom:10px"><button class="btn" id="depFilterReset" type="button">Aktueller Monat</button></div>
          <div class="table-wrap"><table id="depTable">
            <thead><tr><th>Datum</th><th class="num">Betrag</th><th>Ziel-ETF</th><th>Notiz</th><th></th></tr></thead>
            <tbody>${depositRows}</tbody>
          </table></div>
          <div class="empty" id="depEmpty" style="display:none;padding:16px">Keine Einzahlungen in diesem Zeitraum.</div>` : `<div class="empty" style="padding:16px">Noch keine Einzahlungen eingetragen.</div>`}
        </div>

        <div class="card">
          <h2>Gespeicherte Stichtage (${isoDates.length})</h2>
          <div class="table-wrap"><table>
            <thead><tr><th>Stichtag</th><th class="num">Gesamtwert</th><th class="num">Positionen</th><th>Quelle</th><th></th></tr></thead>
            <tbody>${mgmtRows}</tbody>
          </table></div>
          <div style="margin-top:12px; text-align:right;">
            <button class="btn danger-outline" id="resetAll">Alle Daten zurücksetzen</button>
          </div>
        </div>

      </div>
      ` : ""}
    `;

    // ---- Plotly-Charts nur rendern, wenn der Charts-Reiter sichtbar ist (sonst Container-Groesse 0) ----
    if (activeTab === "charts") {
    // ---- Plotly: deposits vs value + Rendite p.a. je Stichtag ----
    const renditeTraj = renditeTrajectory(snapshots, deposits);
    const valueTrace = {
      x: snapshots.map((s) => s.date),
      y: snapshots.map((s) => s.positions.reduce((a, p) => a + p.Kurswert, 0)),
      name: "Depotwert", mode: "lines+markers",
      line: { color: getPlotColors().line, width: 2.5, shape: "linear" },
      marker: { size: 6, color: getPlotColors().line, line: { color: getPlotColors().card, width: 2 } },
      fill: "tozeroy", fillcolor: hexToRgba(getPlotColors().line, 0.12),
      hovertemplate: "%{y:,.0f} €<extra>Depotwert</extra>",
    };
    let depositTrace = null;
    if (deposits.length) {
      let cum = 0;
      const xs = [], ys = [];
      for (const d of deposits) { cum += d.amount; xs.push(d.date); ys.push(cum); }
      const lastX = snapshots[snapshots.length - 1].date;
      if (lastX > xs[xs.length - 1]) { xs.push(lastX); ys.push(cum); }
      depositTrace = {
        x: xs, y: ys, name: "Eingezahlt (kumuliert)", mode: "lines",
        line: { color: getPlotColors().mutedLine, width: 2, dash: "dot", shape: "hv" },
        hovertemplate: "%{y:,.0f} €<extra>Eingezahlt (kumuliert)</extra>",
      };
    }
    const renditeTrace = {
      x: renditeTraj.map((r) => r.date), y: renditeTraj.map((r) => r.pct),
      name: "Rendite p.a.", mode: "lines+markers", yaxis: "y2",
      line: { color: getPlotColors().warn, width: 2, shape: "linear" },
      marker: { size: 5, color: getPlotColors().warn, symbol: "diamond" },
      connectgaps: false,
      hovertemplate: "%{y:.1f}% p.a.<extra>Rendite (bis Stichtag)</extra>",
    };
    const pc = getPlotColors();
    const mob = isMobile();
    const chartXRange = computeChartXRange(latest.date);
    const chartTraces = [valueTrace];
    if (depositTrace) chartTraces.push(depositTrace);
    chartTraces.push(renditeTrace);
    proPlot("depositChart", chartTraces, {
      height: mob ? 260 : 360, margin: { t: 10, l: mob ? 40 : 60, r: mob ? 34 : 60, b: 34 },
      legend: { orientation: "h", yanchor: "bottom", y: 1.02, xanchor: "left", x: 0, font: { color: pc.font, size: mob ? 9.5 : 12 } },
      hovermode: "x unified",
      hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
      yaxis: { title: mob ? "" : "EUR", tickformat: ",.0f", separatethousands: true, gridcolor: pc.grid, color: pc.font, automargin: true, tickfont: { size: mob ? 9.5 : 12 } },
      yaxis2: { title: "", overlaying: "y", side: "right", ticksuffix: "%", showgrid: false, color: pc.font, automargin: true, tickfont: { size: mob ? 9.5 : 12 } },
      xaxis: { gridcolor: pc.grid, color: pc.font, automargin: true, type: "date", range: chartXRange || undefined, tickfont: { size: mob ? 9.5 : 12 } },
      font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font },
      plot_bgcolor: "rgba(0,0,0,0)", paper_bgcolor: "rgba(0,0,0,0)",
    }, { displaylogo: false, responsive: true });

    // ---- Plotly: stacked area ----
    const areaTraces = allIsins.map((isin) => {
      const y = snapshots.map((snap) => { const p = snap.positions.find((x) => x.ISIN === isin); return p ? p.Kurswert : 0; });
      if (y.every((v) => v === 0)) return null;
      return {
        x: snapshots.map((s) => s.date), y, name: nameByIsin[isin], stackgroup: "one", mode: "lines",
        line: { width: 1, color: getPlotColors().card }, fillcolor: colorByIsin[isin],
        hovertemplate: "%{y:,.0f} €<extra>" + nameByIsin[isin] + "</extra>",
      };
    }).filter(Boolean);
    proPlot("areaChart", areaTraces, {
      height: mob ? 260 : 380, margin: { t: 10, l: mob ? 40 : 60, r: mob ? 10 : 20, b: 34 },
      legend: { orientation: "h", yanchor: "bottom", y: 1.02, xanchor: "left", x: 0, font: { color: pc.font, size: mob ? 9.5 : 12 } },
      hovermode: "x unified",
      hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
      yaxis: { title: mob ? "" : "Depotwert (EUR)", tickformat: ",.0f", separatethousands: true, gridcolor: pc.grid, color: pc.font, automargin: true, tickfont: { size: mob ? 9.5 : 12 } },
      xaxis: { gridcolor: pc.grid, color: pc.font, automargin: true, type: "date", range: chartXRange || undefined, tickfont: { size: mob ? 9.5 : 12 } },
      font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font },
      plot_bgcolor: pc.card, paper_bgcolor: "rgba(0,0,0,0)",
    }, { displaylogo: false, responsive: true });

    // ---- Plotly: donut ----
    proPlot("donutChart", [{
      type: "pie", labels: latestSorted.map((r) => r.Bezeichnung), values: latestSorted.map((r) => r.Kurswert),
      hole: 0.62, marker: { colors: latestSorted.map((r) => colorByIsin[r.ISIN]), line: { color: pc.card, width: 3 } },
      textinfo: "percent", textfont: { size: mob ? 10 : 12 }, hovertemplate: "%{label}<br>%{value:,.0f} € (%{percent})<extra></extra>",
    }], {
      height: mob ? 260 : 340, margin: { t: 10, l: 10, r: 10, b: 10 }, showlegend: false, uniformtext: { minsize: 9, mode: "hide" },
      hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
      annotations: [{ text: `<b>${fmtEur(totalNow)}</b><br><span style="font-size:${mob ? 10 : 11}px;color:${pc.font}">Stand ${isoToDisplay(latest.date)}</span>`, x: 0.5, y: 0.5, font: { size: mob ? 13 : 15, color: pc.font }, showarrow: false }],
      font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font }, paper_bgcolor: "rgba(0,0,0,0)",
    }, { displaylogo: false, responsive: true });

    // Legende mit Name, Wert und Anteil (auf dem Handy gibt es kein Hover)
    const donutLegendEl = document.getElementById("donutLegend");
    if (donutLegendEl) {
      donutLegendEl.innerHTML = latestSorted.map((r) =>
        '<div class="legend-row"><span class="dot" style="background:' + colorByIsin[r.ISIN] + '"></span>'
        + '<span class="legend-name">' + escHtml(r.Bezeichnung) + '</span>'
        + '<span class="legend-val">' + fmtEur(r.Kurswert) + '<small>' + (totalNow ? (r.Kurswert / totalNow * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 }) : "0") + ' %</small></span></div>').join("");
    }

    // ---- Plotly: Regionen- & Branchengewichtung ----
    const regionColors = pc.palette.slice(0, 6);
    const regionMax = Math.max(1, ...regionBreakdown.map((r) => r.pct));
    proPlot("regionChart", [{
      type: "bar", orientation: "h",
      x: regionBreakdown.map((r) => r.pct).reverse(),
      y: regionBreakdown.map((r) => r.label).reverse(),
      marker: { color: regionBreakdown.map((_, i) => regionColors[i % regionColors.length]).reverse() },
      text: regionBreakdown.map((r) => r.pct.toFixed(1) + " %").reverse(), textposition: "outside",
      textfont: { size: mob ? 9.5 : 12 },
      cliponaxis: false,
      hovertemplate: "%{y}: %{x:.1f} %<extra></extra>",
    }], {
      height: Math.max(mob ? 190 : 220, regionBreakdown.length * (mob ? 34 : 42)), margin: { t: 10, l: mob ? 108 : 160, r: mob ? 38 : 55, b: 26 },
      bargap: 0.45,
      xaxis: { range: [0, regionMax * 1.3], showgrid: false, showticklabels: false },
      yaxis: { showgrid: false, tickfont: { size: mob ? 10.5 : 12, color: pc.font } },
      hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
      font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font },
      plot_bgcolor: "rgba(0,0,0,0)", paper_bgcolor: "rgba(0,0,0,0)",
    }, { displaylogo: false, responsive: true });

    const sectorMax = Math.max(1, ...sectorBreakdown.map((r) => r.pct));
    proPlot("sectorChart", [{
      type: "bar", orientation: "h",
      x: sectorBreakdown.map((r) => r.pct).reverse(),
      y: sectorBreakdown.map((r) => r.label).reverse(),
      marker: { color: pc.palette[1] },
      text: sectorBreakdown.map((r) => r.pct.toFixed(1) + " %").reverse(), textposition: "outside",
      textfont: { size: mob ? 9.5 : 12 },
      cliponaxis: false,
      hovertemplate: "%{y}: %{x:.1f} %<extra></extra>",
    }], {
      height: Math.max(mob ? 190 : 220, sectorBreakdown.length * (mob ? 26 : 32)), margin: { t: 10, l: mob ? 108 : 160, r: mob ? 38 : 55, b: 26 },
      bargap: 0.45,
      xaxis: { range: [0, sectorMax * 1.3], showgrid: false, showticklabels: false },
      yaxis: { showgrid: false, tickfont: { size: mob ? 10.5 : 12, color: pc.font } },
      hoverlabel: { bgcolor: pc.card, bordercolor: pc.grid, font: { color: pc.font, size: mob ? 10 : 12 } },
      font: { family: "Inter, sans-serif", size: mob ? 10 : 12, color: pc.font },
      plot_bgcolor: "rgba(0,0,0,0)", paper_bgcolor: "rgba(0,0,0,0)",
    }, { displaylogo: false, responsive: true });
    } // Ende: nur rendern wenn Uebersicht-Tab aktiv

    // ---- Event handlers ----
    wireTabs();
    wireSubtabs();
    if (currentDepot === "combined") wireWealthToggles();
    dashboardEl.querySelectorAll("tr.pos-row").forEach((tr) => {
      const open = () => openPositionSheet(tr.getAttribute("data-pos-isin"));
      tr.addEventListener("click", open);
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    setupDepositMonthNav();
    dashboardEl.querySelectorAll(".range-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        chartRange = btn.getAttribute("data-range");
        customRangeFrom = null;
        customRangeTo = null;
        renderDashboard();
      });
    });
    const rangeFromEl = document.getElementById("rangeFrom");
    const rangeToEl = document.getElementById("rangeTo");
    if (rangeFromEl && rangeToEl) {
      const applyCustomRange = () => {
        if (rangeFromEl.value && rangeToEl.value) {
          customRangeFrom = rangeFromEl.value;
          customRangeTo = rangeToEl.value;
          chartRange = "custom";
          renderDashboard();
        }
      };
      rangeFromEl.addEventListener("change", applyCustomRange);
      rangeToEl.addEventListener("change", applyCustomRange);
    }
    dashboardEl.querySelectorAll("[data-del-snap]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const iso = btn.getAttribute("data-del-snap");
        if (!confirm(`Stichtag ${isoToDisplay(iso)} wirklich löschen?`)) return;
        deleteSnapshot(currentDepot, iso);
        renderDashboard();
      });
    });
    dashboardEl.querySelectorAll("[data-del-dep]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-del-dep");
        const remaining = loadDeposits(currentDepot).filter((d) => d.id !== id);
        saveDeposits(currentDepot, remaining);
        if (id.indexOf("acc-") === 0) removeAccountTransactionEverywhere(id.slice(4));
        renderDashboard();
      });
    });
    const resetBtn = document.getElementById("resetAll");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        if (!confirm(`Wirklich ALLE gespeicherten Daten für ${cfg.label} (Depotauszüge + Einzahlungen) löschen? Das kann nicht rückgängig gemacht werden.`)) return;
        for (const iso of isoDates) deleteSnapshot(currentDepot, iso);
        saveDeposits(currentDepot, []);
        renderDashboard();
      });
    }
    const addDepositBtn = document.getElementById("addDepositBtn");
    if (addDepositBtn) {
      addDepositBtn.addEventListener("click", () => {
        const dateVal = document.getElementById("depDate").value;
        const amountVal = parseFloat(document.getElementById("depAmount").value);
        const noteVal = document.getElementById("depNote").value.trim();
        const isinVal = document.getElementById("depIsin").value || null;
        if (!dateVal || !amountVal || amountVal <= 0) {
          alert("Bitte Datum und einen positiven Betrag angeben.");
          return;
        }
        const list = loadDeposits(currentDepot);
        list.push({ id: uid(), date: dateVal, amount: amountVal, note: noteVal, isin: isinVal });
        saveDeposits(currentDepot, list);
        depFilterState.year = dateVal.slice(0, 4); depFilterState.month = dateVal.slice(5, 7); // neue Einzahlung sofort sichtbar
        renderDashboard();
      });
    }
    const savePricesBtn = document.getElementById("savePricesBtn");
    if (savePricesBtn) {
      savePricesBtn.addEventListener("click", () => {
        const prices = loadCurrentPrices(currentDepot);
        dashboardEl.querySelectorAll(".price-input").forEach((input) => {
          const isin = input.getAttribute("data-isin");
          const val = parseFloat(input.value);
          if (isin && val > 0) prices[isin] = val;
        });
        saveCurrentPrices(currentDepot, prices);
        renderDashboard();
      });
    }
    const addManualPosBtn = document.getElementById("addManualPosBtn");
    if (addManualPosBtn) {
      addManualPosBtn.addEventListener("click", () => {
        const isin = document.getElementById("manualIsin").value.trim().toUpperCase();
        const name = document.getElementById("manualName").value.trim();
        const shares = parseFloat(document.getElementById("manualShares").value);
        const price = parseFloat(document.getElementById("manualPrice").value);
        if (!isin || !name || !shares || shares <= 0 || !price || price <= 0) {
          alert("Bitte ISIN, Bezeichnung, Stück und Kurs angeben.");
          return;
        }
        const list = loadManualPositions(currentDepot);
        const existing = list.find((m) => m.ISIN === isin);
        if (existing) {
          const prevCost = existing.Einstand != null ? existing.Einstand : existing.Stueck * existing.Kurs;
          existing.Einstand = prevCost + shares * price;
          existing.Stueck += shares; existing.Kurs = price; existing.Bezeichnung = name || existing.Bezeichnung;
        } else list.push({ ISIN: isin, Bezeichnung: name, Stueck: shares, Kurs: price, Einstand: shares * price });
        saveManualPositions(currentDepot, list);
        // Kurs gleich auch in die "Aktuelle Kurse"-Liste uebernehmen, praktisch fuer kuenftige Hochrechnungen
        const prices = loadCurrentPrices(currentDepot);
        prices[isin] = price;
        saveCurrentPrices(currentDepot, prices);
        renderDashboard();
      });
    }
    dashboardEl.querySelectorAll("[data-del-manual]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const isin = btn.getAttribute("data-del-manual");
        saveManualPositions(currentDepot, loadManualPositions(currentDepot).filter((m) => m.ISIN !== isin));
        renderDashboard();
      });
    });

    // ---- Dropzone (jetzt Teil des Data-Tabs, bei jedem Render neu verknuepft) ----
    const dropzoneEl = document.getElementById("dropzone");
    const fileInputEl = document.getElementById("fileInput");
    if (dropzoneEl && fileInputEl) {
      dropzoneEl.addEventListener("click", () => fileInputEl.click());
      fileInputEl.addEventListener("change", (e) => { handleFiles(e.target.files); fileInputEl.value = ""; });
      ["dragenter", "dragover"].forEach((evt) => dropzoneEl.addEventListener(evt, (e) => { e.preventDefault(); dropzoneEl.classList.add("drag"); }));
      ["dragleave", "drop"].forEach((evt) => dropzoneEl.addEventListener(evt, (e) => { e.preventDefault(); dropzoneEl.classList.remove("drag"); }));
      dropzoneEl.addEventListener("drop", (e) => { if (e.dataTransfer.files && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
    }

    dashboardEl.querySelectorAll(".wa-select").forEach((sel) => {
      sel.addEventListener("change", () => {
        const map = loadWeightAssign();
        const isin = sel.getAttribute("data-isin");
        map[isin] = Object.assign({}, map[isin]);
        map[isin][sel.getAttribute("data-kind")] = sel.value;
        saveWeightAssign(map);
        logStatus("✓ Zuordnung gespeichert.", "success");
      });
    });
    if (currentDepot !== "combined") {
      if (activeTab === "kurse") wireKurseTab(currentDepot, view);
      if (activeTab === "steuer") wireSteuerTab(currentDepot, view);
    }
    makeCardsCollapsible(dashboardEl);
    makeNotesCollapsible(dashboardEl);
  }

  // ============================================================
  // Theme Toggle & Header-Buttons (statisch im Header, ueberleben Re-Renders)
  // ============================================================
  document.querySelectorAll("#themeSwitcher button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const theme = btn.getAttribute("data-theme-value");
      localStorage.setItem("theme", theme);
      applyTheme(theme);
      renderDashboard(); // Charts mit neuen Farben neu zeichnen
    });
  });
  document.getElementById("exportBtnHeader").addEventListener("click", () => runBackupExport());
  const importBtnHeaderEl = document.getElementById("importBtnHeader");
  const importInputHeaderEl = document.getElementById("importInputHeader");
  importBtnHeaderEl.addEventListener("click", () => importInputHeaderEl.click());
  importInputHeaderEl.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    await runBackupImport(file);
    importInputHeaderEl.value = "";
  });
  document.getElementById("exportCsvBtn").addEventListener("click", () => {
    exportFullCsv();
    logStatus("✓ CSV-Export erstellt (alle Depot-Positionen, Einzahlungen und Kontobuchungen).", "success");
  });
  const depotSelectEl = document.getElementById("depotSelect");
  depotSelectEl.value = currentDepot;
  depotSelectEl.addEventListener("change", () => {
    currentDepot = depotSelectEl.value;
    localStorage.setItem("ui:currentDepot", currentDepot);
    if (currentDepot === "combined") activeTab = "overview";
    document.body.scrollTop = 0;
    renderDashboard();
    updateNavPanelActive();
  });

  // ---- Hamburger-Menue (mobil): steuert dieselbe <select>-Logik wie oben, damit keine
  // Geschaeftslogik dupliziert werden muss - ein Klick setzt nur den Wert der bestehenden
  // Auswahl und loest ihr "change"-Event aus. ----
  const hamburgerBtn = document.getElementById("hamburgerBtn");
  const navOverlay = document.getElementById("navOverlay");
  const navPanelClose = document.getElementById("navPanelClose");
  function openNavPanel() { navOverlay.classList.add("open"); updateNavPanelActive(); }
  function closeNavPanel() { navOverlay.classList.remove("open"); }
  function updateNavPanelActive() {
    document.querySelectorAll(".nav-panel-item").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-value") === currentDepot);
    });
  }
  hamburgerBtn.addEventListener("click", openNavPanel);
  navPanelClose.addEventListener("click", closeNavPanel);
  navOverlay.addEventListener("click", (e) => { if (e.target === navOverlay) closeNavPanel(); });
  document.querySelectorAll(".nav-panel-item[data-value]").forEach((btn) => {
    btn.addEventListener("click", () => {
      depotSelectEl.value = btn.getAttribute("data-value");
      depotSelectEl.dispatchEvent(new Event("change"));
      closeNavPanel();
    });
  });
  // Daten-Aktionen im Menue: loesen die (auf dem Handy ausgeblendeten) Kopfzeilen-Buttons aus
  document.querySelectorAll(".nav-panel-item[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      closeNavPanel();
      const target = document.getElementById(btn.getAttribute("data-action"));
      if (target) target.click();
    });
  });
  const modeChipEl = document.getElementById("modeChip");
  if (modeChipEl) modeChipEl.addEventListener("click", openNavPanel);
  updateNavPanelActive();

  // ---- "Nach oben"-Button: erscheint nach etwas Scrollen, scrollt den (auf body
  // verlagerten, siehe Scroll-Containment weiter oben) Scrollbereich sanft nach oben. ----
  const backToTopBtn = document.getElementById("backToTopBtn");
  document.body.addEventListener("scroll", () => {
    backToTopBtn.classList.toggle("visible", document.body.scrollTop > 400);
  });
  backToTopBtn.addEventListener("click", () => {
    document.body.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Bei Groessenaenderung (Bildschirmdrehung, iOS-Adressleiste ein/ausblenden) Charts neu
  // zeichnen, damit sie sich nie "verschoben"/falsch dimensioniert anfuehlen. Debounced,
  // und nur ein Redraw wenn sich die Mobil/Desktop-Schwelle tatsaechlich geaendert hat
  // oder die Breite sich spuerbar veraendert hat.
  let resizeTimer = null;
  let lastWasMobile = isMobile();
  let lastWidth = window.innerWidth;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      // Waehrend ein Formularfeld fokussiert ist (z.B. durch Tastatur-Ein-/Ausblenden oder
      // iOS-Auto-Zoom beim Fokussieren), nicht neu rendern - sonst gehen gerade eingetippte,
      // noch nicht gespeicherte Werte in anderen Feldern desselben Formulars verloren.
      const active = document.activeElement;
      if (active && ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)) return;
      const nowMobile = isMobile();
      const widthChanged = Math.abs(window.innerWidth - lastWidth) > 40;
      if (nowMobile !== lastWasMobile || widthChanged) {
        lastWasMobile = nowMobile;
        lastWidth = window.innerWidth;
        renderDashboard();
      }
    }, 250);
  });
  window.addEventListener("orientationchange", () => {
    setTimeout(() => renderDashboard(), 300);
  });

  // ============================================================
  // Alle Daten zuruecksetzen (mit Bestaetigungsfenster)
  // ============================================================
  // Loescht nur die Schluessel dieser App (nicht den ganzen localStorage - auf GitHub Pages
  // teilen sich alle Projekte desselben Kontos den Speicher). Die Darstellung (Theme) bleibt.
  function resetAllData() {
    const prefixes = ["ing:", "tr:", "acc_", "pricehist:", "accstart:", "ui:", "snapshot:"];
    const exact = ["pricesymbols", "weightassign", "deposits", "currentPrices"];
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
    keys.filter((k) => prefixes.some((p) => k.indexOf(p) === 0) || exact.indexOf(k) >= 0).forEach((k) => localStorage.removeItem(k));
    for (const id of Object.keys(ACCOUNTS)) Object.assign(ACCOUNTS[id], ACCOUNT_DEFAULTS[id]);
    collapsedCards = {};
    currentDepot = "combined";
    activeTab = "overview"; chartTab = "verlauf"; accChartTab = "balance";
    txnFilterState = { query: "", year: todayIsoLocal().slice(0, 4), month: todayIsoLocal().slice(5, 7) };
    depotSelectEl.value = currentDepot;
    updateNavPanelActive();
    document.body.scrollTop = 0;
    renderDashboard();
  }
  const resetModal = document.getElementById("resetModal");
  const resetCheck = document.getElementById("resetConfirmCheck");
  const resetConfirmBtn = document.getElementById("resetConfirmBtn");
  function openResetModal() {
    closeNavPanel();
    resetCheck.checked = false;
    resetConfirmBtn.disabled = true;
    resetModal.classList.add("open");
  }
  function closeResetModal() { resetModal.classList.remove("open"); }
  document.getElementById("resetBtnHeader").addEventListener("click", openResetModal);
  document.getElementById("resetCancelBtn").addEventListener("click", closeResetModal);
  document.getElementById("resetBackupBtn").addEventListener("click", () => { closeResetModal(); runBackupExport(); });
  resetModal.addEventListener("click", (e) => { if (e.target === resetModal) closeResetModal(); });
  resetCheck.addEventListener("change", () => { resetConfirmBtn.disabled = !resetCheck.checked; });
  resetConfirmBtn.addEventListener("click", () => {
    if (!resetCheck.checked) return;
    closeResetModal();
    resetAllData();
    logStatus("✓ Alle gespeicherten Daten wurden gelöscht. Die App ist jetzt leer.", "success");
  });

  document.getElementById("posClose").addEventListener("click", closePositionSheet);
  document.getElementById("posSheet").addEventListener("click", (e) => { if (e.target.id === "posSheet") closePositionSheet(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closePositionSheet(); } });

  // ============================================================
  // Init
  // ============================================================
  dashboardEl.innerHTML = `<div class="card"><div class="empty">Lädt gespeicherte Daten …</div></div>`;
  migrateLegacyDataToIng();
  renderDashboard();
})();

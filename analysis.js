// Works across payments: joins files, follows denials over time and adds up trends. No page code here.
(function () {
  const KINDS = ['charged', 'paid', 'contract', 'patient', 'denied', 'other'];
  const empty = () => Object.fromEntries(KINDS.map((k) => [k, 0]));
  const add = (to, from) => { for (const k of KINDS) to[k] += from[k]; return to; };
  const payerName = (p) => (p.payer || 'Payer not named').trim().replace(/\s+/g, ' ').toUpperCase();
  const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s);
  const time = (s) => Date.parse(`${s}T00:00:00Z`);

  // Adds up reason codes the way the parser does for one file.
  function reasons(payments) {
    const all = new Map();
    for (const p of payments) {
      for (const c of p.claims) {
        const seen = new Set();
        for (const a of [c, ...c.lines].flatMap((x) => x.adjustments)) {
          const key = `${a.code}|${a.category}`;
          if (!all.has(key)) all.set(key, { code: a.code, category: a.category, text: a.text, next: a.next, amount: 0, claims: 0 });
          const r = all.get(key);
          r.amount += a.amount;
          if (!seen.has(key)) { seen.add(key); r.claims++; }
        }
      }
    }
    return [...all.values()];
  }

  // Joins several files. A payment that is in more than one file counts once.
  function merge(files) {
    if (files.length === 1) return { ...files[0].report, repeats: 0 };
    const seen = new Set();
    const payments = [];
    let repeats = 0;
    for (const f of files) {
      const mine = f.report.payments.map((p) => [JSON.stringify(p), p]);
      for (const [key, p] of mine) seen.has(key) ? repeats++ : payments.push(p);
      for (const [key] of mine) seen.add(key);
    }
    payments.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const warnings = files.flatMap((f) => f.report.warnings.map((w) => `${f.name}: ${w}`));
    if (repeats) warnings.push(`${repeats} ${repeats === 1 ? 'payment was' : 'payments were'} in more than one file and counted once.`);
    return { ok: true, error: '', warnings, payments, repeats, reasons: reasons(payments), split: payments.reduce((s, p) => add(s, p.split), empty()) };
  }

  function startOf(date, unit) {
    if (unit === 'month') return date.slice(0, 7) + '-01';
    const t = time(date);
    return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
  }
  function following(start, unit) {
    const d = new Date(time(start));
    unit === 'month' ? d.setUTCMonth(d.getUTCMonth() + 1) : d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }

  // One entry per month or week by payment date, including the empty ones in between.
  function periods(payments, unit) {
    const found = new Map();
    for (const p of payments.filter((x) => isDate(x.date))) {
      const start = startOf(p.date, unit);
      if (!found.has(start)) found.set(start, { start, split: empty(), payments: [] });
      add(found.get(start).split, p.split);
      found.get(start).payments.push(p);
    }
    const starts = [...found.keys()].sort();
    const out = [];
    for (let s = starts[0]; s && s <= starts.at(-1) && out.length < 600; s = following(s, unit)) {
      out.push(found.get(s) || { start: s, split: empty(), payments: [] });
    }
    return out;
  }

  // Denied as a share of billed. Null when reversals leave nothing sensible to divide by.
  const deniedShare = (s) => (s.charged > 0 && s.denied >= 0 && s.denied <= s.charged ? s.denied / s.charged : null);

  function median(list) {
    if (!list.length) return null;
    const s = [...list].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }
  function daysToPay(payments) {
    return median(payments.filter((p) => isDate(p.date)).flatMap((p) => p.claims
      .filter((c) => ['1', '4', '19'].includes(c.status) && isDate(c.date) && c.date <= p.date)
      .map((c) => (time(p.date) - time(c.date)) / 864e5)));
  }

  function byPayer(payments) {
    const all = new Map();
    for (const p of payments) {
      const name = payerName(p);
      if (!all.has(name)) all.set(name, { name, split: empty(), payments: [] });
      add(all.get(name).split, p.split);
      all.get(name).payments.push(p);
    }
    return [...all.values()].map((x) => ({ ...x, share: deniedShare(x.split), days: daysToPay(x.payments) }))
      .sort((a, b) => b.split.charged - a.split.charged);
  }

  // Denied money by reason in two periods, largest increase first.
  function changes(before, after) {
    const all = new Map();
    for (const [side, period] of [['before', before], ['after', after]]) {
      for (const r of reasons(period.payments).filter((x) => x.category === 'denied')) {
        if (!all.has(r.code)) all.set(r.code, { code: r.code, text: r.text, before: 0, after: 0 });
        all.get(r.code)[side] = r.amount;
      }
    }
    return [...all.values()].filter((r) => r.before !== r.after).sort((a, b) => (b.after - b.before) - (a.after - a.before));
  }

  function byService(payments) {
    const all = new Map();
    for (const l of payments.flatMap((p) => p.claims.flatMap((c) => c.lines))) {
      const denied = l.adjustments.filter((a) => a.category === 'denied').reduce((n, a) => n + a.amount, 0);
      const s = all.get(l.code) || { code: l.code, charged: 0, denied: 0, times: 0 };
      s.charged += l.charged;
      s.denied += denied;
      if (denied > 0) s.times++;
      all.set(l.code, s);
    }
    return [...all.values()].filter((s) => s.denied > 0).sort((a, b) => b.denied - a.denied);
  }

  // The same payer and service, allowed at less than its usual amount. Only plain first-payer lines count:
  // nothing denied, no other payer involved, no multiple-procedure cut and not limited by your own charge.
  function belowUsual(payments) {
    const all = new Map();
    for (const p of payments) {
      for (const c of p.claims) {
        if (!['1', '19'].includes(c.status) || c.adjustments.length) continue;
        for (const l of c.lines) {
          const units = Number(l.units);
          const sum = (test) => l.adjustments.filter(test).reduce((n, a) => n + a.amount, 0);
          const cut = sum((a) => a.code === '253');
          if (!(units > 0) || l.paid < 0 || l.adjustments.some((a) => a.category === 'denied' || a.category === 'other' || a.code === '59')) continue;
          if (sum((a) => a.category === 'contract') - cut <= 0) continue;
          const key = `${payerName(p)}|${l.code}`;
          if (!all.has(key)) all.set(key, { payer: payerName(p), code: l.code, lines: [] });
          all.get(key).lines.push({ claim: c, units, allowed: Math.round((l.paid + sum((a) => a.category === 'patient') + cut) / units) });
        }
      }
    }
    const out = [];
    for (const s of all.values()) {
      const counts = new Map();
      for (const l of s.lines) counts.set(l.allowed, (counts.get(l.allowed) || 0) + 1);
      const [usual, times] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      if (times < 3 || times * 2 <= s.lines.length) continue;
      const low = s.lines.filter((l) => l.allowed < usual * 0.99).sort((a, b) => a.allowed - b.allowed);
      if (low.length) {
        out.push({ payer: s.payer, code: s.code, usual, lowest: low[0].allowed, times: low.length, of: s.lines.length,
          claim: low[0].claim, gap: low.reduce((n, l) => n + (usual - l.allowed) * l.units, 0) });
      }
    }
    return out.sort((a, b) => b.gap - a.gap);
  }

  window.Analysis = { merge, reasons, periods, deniedShare, daysToPay, byPayer, changes, byService, belowUsual, payerName, isDate };
})();

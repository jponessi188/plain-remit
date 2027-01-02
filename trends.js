// Draws the Trends screen. The page hands in its own helpers, so everything from a file is set as text.
(function () {
  const A = window.Analysis;
  const PARTS = [['paid', 'Paid'], ['contract', 'Contract write-off'], ['patient', 'Patient’s share'], ['denied', 'Denied'], ['other', 'Other']];
  const ROWS = 10;
  const choice = { payer: '', unit: 'month' };

  const percent = (x) => (x === null ? 'n/a' : x > 0 && x < 0.01 ? '<1%' : x > 0.99 && x < 1 ? '>99%' : `${Math.round(x * 100)}%`);
  const day = (s, options) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });
  const label = (s, unit) => (unit === 'month' ? day(s, { month: 'short', year: 'numeric' }) : `week of ${day(s, { month: 'short', day: 'numeric', year: 'numeric' })}`);
  const tick = (s, unit, first) => (unit === 'month'
    ? day(s, first || s.slice(5, 7) === '01' ? { month: 'short', year: 'numeric' } : { month: 'short' })
    : day(s, { month: 'short', day: 'numeric' }));

  // A round number at or above the largest value, for the top of the scale.
  function ceiling(x) {
    const step = 10 ** Math.floor(Math.log10(x));
    return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((n) => n * step).find((n) => n >= x * 0.999);
  }

  // Always starts on months. In weeks, two payers paying on different days can look like a trend.
  function start() {
    choice.unit = 'month';
    choice.payer = '';
  }

  function draw(root, all, ui) {
    const { el, money, many, openClaim, openMonths, name } = ui;
    const payments = choice.payer ? all.filter((p) => A.payerName(p) === choice.payer) : all;
    const list = A.periods(payments, choice.unit);
    const undated = payments.filter((p) => !A.isDate(p.date)).length;
    const redraw = (focus) => { draw(root, all, ui); document.getElementById(focus)?.focus(); };

    const select = (id, name, value, options, set) => el('label', {}, `${name} `, (() => {
      const s = el('select', { id, onchange: (e) => { set(e.target.value); redraw(id); } },
        ...options.map(([v, text]) => el('option', { value: v, selected: v === value }, text)));
      return s;
    })());
    const payers = A.byPayer(all);
    const filters = el('div', { class: 'tools' },
      select('by-payer', 'Payer', choice.payer, [['', 'All payers'], ...payers.map((p) => [p.name, p.name])], (v) => { choice.payer = v; }),
      select('by-unit', 'Group by', choice.unit, [['month', 'Month'], ['week', 'Week']], (v) => { choice.unit = v; }));

    const table = (heads, rows, more) => {
      const body = el('tbody', {}, ...rows.slice(0, ROWS).map((r) => el('tr', {}, ...r.map((v, i) => el('td', { class: heads[i][1] || '', }, v)))));
      const t = el('div', { class: 'scroll', tabIndex: 0, role: 'group', ariaLabel: more }, el('table', { class: 'plain' },
        el('thead', {}, el('tr', {}, ...heads.map(([h, c]) => el('th', { scope: 'col', class: c || '' }, h)))), body));
      if (rows.length <= ROWS) return [t];
      const b = el('button', { type: 'button', class: 'quiet' }, `Show all ${rows.length}`);
      b.onclick = () => { body.append(...rows.slice(ROWS).map((r) => el('tr', {}, ...r.map((v, i) => el('td', { class: heads[i][1] || '' }, v))))); b.remove(); };
      return [t, b];
    };
    const part = (title, note, ...kids) => el('section', { class: 'part' }, el('h3', {}, title), note ? el('p', { class: 'source' }, note) : null, ...kids);

    // Columns on one scale. Each column can be pointed at or reached with Tab, and the table below repeats every value.
    function chart(name, top, marks, tip, describe, format) {
      const box = el('div', { class: 'tip', hidden: true });
      const plot = el('div', { class: 'plot' }, ...[1, 0.5, 0].map((f) => {
        const g = el('div', { class: 'grid' }, el('span', {}, format(top * f)));
        g.style.bottom = `${f * 100}%`;
        return g;
      }));
      list.forEach((p, i) => {
        const col = el('div', { class: 'col', tabIndex: 0, role: 'img', ariaLabel: describe(p) }, ...marks(p));
        const on = () => {
          box.replaceChildren(el('strong', {}, label(p.start, choice.unit)), ...tip(p));
          box.hidden = false;
          // Beside the column, on whichever side has room, so it never covers the bar.
          const right = col.offsetLeft + col.offsetWidth / 2 + 20;
          const left = col.offsetLeft + col.offsetWidth / 2 - 20 - box.offsetWidth;
          const best = right + box.offsetWidth <= plot.offsetWidth || left < 0 ? right : left;
          box.style.left = `${Math.max(0, Math.min(best, plot.offsetWidth - box.offsetWidth))}px`;
        };
        col.addEventListener('pointerenter', on);
        col.addEventListener('focus', on);
        for (const e of ['pointerleave', 'blur']) col.addEventListener(e, () => { box.hidden = true; });
        plot.append(col);
      });
      const axis = el('div', { class: 'axis', ariaHidden: 'true' }, ...list.map((p, i) => el('span', {}, tick(p.start, choice.unit, i === 0))));
      plot.append(box);
      const inner = el('div', { class: 'chart' }, plot, axis);
      inner.style.minWidth = `${list.length * 2.6 + 4}rem`;
      return el('div', { class: 'frame', role: 'group', ariaLabel: name }, inner);
    }
    const bar = (kind, size, text) => {
      const b = el('i', { class: kind }, text ? el('b', {}, text) : null);
      b.style.height = `${size * 100}%`;
      return b;
    };
    const line = (kind, value, name) => el('span', {}, kind ? el('i', { class: kind }) : null, el('b', {}, value), ` ${name}`);

    const content = [];
    const review = window.Worklist.review({ payments });
    const last = list.at(-1);
    const prior = list.slice(0, -1).filter((p) => p.payments.length).at(-1);
    const total = payments.reduce((n, p) => n + p.split.denied, 0);
    const days = A.daysToPay(payments);

    // Headline figures.
    const facts = [];
    if (last) {
      const now = A.deniedShare(last.split);
      const was = prior ? A.deniedShare(prior.split) : null;
      const moved = now !== null && was !== null ? Math.round(now * 100) - Math.round(was * 100) : null;
      facts.push([percent(now), `of billed money was denied, ${label(last.start, choice.unit)}`,
        moved === null ? '' : moved === 0 ? `Same as ${label(prior.start, choice.unit)}` : `${moved > 0 ? 'Up' : 'Down'} ${many(Math.abs(moved), 'point', 'points')} from ${label(prior.start, choice.unit)}`]);
    }
    if (days !== null) facts.push([many(days, 'day', 'days'), 'from service to payment', 'Half took longer, half were quicker']);
    const known = review.rows.length + review.covered.length;
    if (known) facts.push([`${review.covered.length} of ${known}`, 'denials were paid later', `${money(review.covered.reduce((n, x) => n + x.amount, 0))} first denied, out of ${money(total)}`]);
    content.push(el('dl', { class: 'facts' }, ...facts.map(([v, k, note]) => el('div', {}, el('dd', {}, v), el('dt', {}, k), note ? el('dd', { class: 'note' }, note) : null))));

    if (list.length < 2) {
      content.push(el('div', { class: 'nudge' }, el('p', {}, el('strong', {}, 'Open files from two or more months to see a trend.'),
        ' Choose several files at once, or use “Add files”. They stay on this computer, and nothing is kept after you close the page.'),
        el('button', { type: 'button', class: 'quiet', onclick: openMonths }, 'Try six made-up months')));
    } else {
      const shares = list.map((p) => A.deniedShare(p.split));
      const peak = Math.max(...shares.map((x) => x || 0));
      const topShare = Math.min(1, peak > 0 ? ceiling(peak) : 0.1);
      content.push(part('How much of your billing is denied', 'Denied money as a share of billed money, by payment date. The latest one may not be complete yet.',
        chart('Denied share', topShare,
          (p) => { const s = A.deniedShare(p.split); return s === null ? [] : [bar('denied', s / topShare, list.length <= 12 || s === peak ? percent(s) : '')]; },
          (p) => [line('', percent(A.deniedShare(p.split)), 'denied'), line('', money(p.split.denied), `of ${money(p.split.charged)}`)],
          (p) => `${label(p.start, choice.unit)}: ${percent(A.deniedShare(p.split))} denied, ${money(p.split.denied)} of ${money(p.split.charged)}`, percent)));

      const used = PARTS.filter(([k]) => list.some((p) => p.split[k] > 0));
      const height = (p) => used.reduce((n, [k]) => n + Math.max(0, p.split[k]), 0);
      const topMoney = ceiling(Math.max(...list.map(height), 100));
      const short = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
      content.push(part('Where the billed money went', '',
        el('ul', { class: 'legend' }, ...used.map(([k, name]) => el('li', {}, el('i', { class: k }), name))),
        chart('Where the billed money went', topMoney,
          (p) => used.filter(([k]) => p.split[k] > 0).reverse().map(([k]) => bar(k, p.split[k] / topMoney)),
          (p) => used.map(([k, name]) => line(k, money(p.split[k]), name)),
          (p) => `${label(p.start, choice.unit)}: ${used.map(([k, name]) => `${name} ${money(p.split[k])}`).join(', ')}`, (x) => short.format(x / 100)),
        ...table([[choice.unit === 'month' ? 'Month' : 'Week', 'when'], ['Billed', 'num'], ...used.map(([, name]) => [name, 'num']), ['Denied share', 'num']],
          [...list].reverse().map((p) => [label(p.start, choice.unit), money(p.split.charged), ...used.map(([k]) => money(p.split[k])), percent(A.deniedShare(p.split))]), 'Every figure in the charts')));

      const moved = prior ? A.changes(prior, last) : [];
      if (moved.length) {
        content.push(part(`What changed since ${label(prior.start, choice.unit)}`, 'Denied money by reason, with the largest increases first.',
          ...table([['Reason'], [label(prior.start, choice.unit), 'num'], [label(last.start, choice.unit), 'num'], ['Change', 'num']],
            moved.map((r) => [el('span', {}, r.text, el('span', { class: 'code' }, `Reason code ${r.code}`)), money(r.before), money(r.after), `${r.after > r.before ? '+' : ''}${money(r.after - r.before)}`]), 'Changes by reason')));
      }
    }

    const low = A.belowUsual(payments);
    if (low.length) {
      content.push(part('Payments below the usual rate', 'The same payer allowed less than it usually does for the same service. There can be a good reason, such as a new fee schedule or a different provider, so check your contract first.',
        ...table([['Service'], ['Payer'], ['Usual', 'num'], ['Lowest', 'num'], ['How often', 'num'], ['Difference', 'num'], ['Example']],
          low.map((x) => [x.code, x.payer, money(x.usual), money(x.lowest), `${x.times} of ${x.of}`, money(x.gap),
            el('button', { type: 'button', class: 'link', onclick: () => openClaim(x.claim) }, 'Open claim')]), 'Payments below the usual rate')));
    }
    if (!choice.payer && payers.length > 1) {
      content.push(part('Payers compared', '', ...table([['Payer'], ['Billed', 'num'], ['Paid', 'num'], ['Denied', 'num'], ['Denied share', 'num'], ['Service to payment', 'num']],
        payers.map((p) => [p.name, money(p.split.charged), money(p.split.paid), money(p.split.denied), percent(p.share), p.days === null ? 'n/a' : many(p.days, 'day', 'days')]), 'Payers compared')));
    }
    const services = A.byService(payments);
    if (services.length) {
      content.push(part('Services denied most', '', ...table([['Service'], ['Denied', 'num'], ['Billed', 'num'], ['Times denied', 'num']],
        services.map((s) => [s.code, money(s.denied), money(s.charged), s.times.toLocaleString('en-US')]), 'Services denied most')));
    }
    content.push(el('p', { class: 'source' }, 'A claim that was denied and sent again counts as billed each time.'
      + (undated ? ` ${many(undated, 'payment has', 'payments have')} no usable date and ${undated === 1 ? 'is' : 'are'} not in the charts.` : '')));
    root.replaceChildren(filters, el('p', { class: 'on-paper' }, `${choice.payer || 'All payers'}, from ${name}`), ...content);
  }

  window.Trends = { start, draw };
})();

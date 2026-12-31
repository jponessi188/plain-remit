(function () {
  const $ = (id) => document.getElementById(id);
  const PAGE = 200;
  const KINDS = [
    ['paid', 'Paid on claims'], ['contract', 'Contract write-off'], ['patient', 'Patient’s share'],
    ['denied', 'Denied'], ['other', 'Other'],
  ];
  const ORDER = { denied: 0, other: 1, patient: 2, contract: 3 };
  const state = { report: null, code: '', kind: '', shown: PAGE };

  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const money = (cents) => usd.format(cents / 100);
  const many = (n, one, more) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

  // Every value from the file goes in as text, never as HTML.
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) k === 'class' ? (n.className = v) : (n[k] = v);
    n.append(...kids.filter((k) => k !== null && k !== ''));
    return n;
  }

  function problem(text) {
    $('report').hidden = true;
    $('another').hidden = true;
    $('start').hidden = false;
    $('problem').textContent = text;
    $('problem').hidden = false;
  }

  async function open(buffer, name) {
    let report;
    try {
      report = await window.Remit.read(buffer);
    } catch (e) {
      console.error(e);
      return problem('This file could not be read. Download it again from the payer or clearinghouse and retry.');
    }
    if (!report.ok) return problem(report.error);
    state.report = report;
    state.code = '';
    state.shown = PAGE;
    $('find').value = '';
    $('show').value = 'all';
    $('problem').hidden = true;
    $('start').hidden = true;
    $('report').hidden = false;
    $('another').hidden = false;
    overview(report, name);
    claims();
    $('headline').focus();
    window.scrollTo(0, 0);
  }

  function overview(r, name) {
    const s = r.split;
    const count = r.payments.reduce((n, p) => n + p.claims.length, 0);
    $('headline').textContent = `Of ${money(s.charged)} billed, insurance paid ${money(s.paid)}`;
    $('source').textContent = `${many(count, 'claim', 'claims')} in ${many(r.payments.length, 'payment', 'payments')}, from ${name}`;
    $('warnings').replaceChildren(...r.warnings.map((w) => el('li', {}, w)));
    $('bar').replaceChildren(...KINDS.filter(([k]) => s[k] > 0).map(([k]) => {
      const part = el('span', { class: k });
      part.style.flexGrow = s[k];
      return part;
    }));
    $('split').replaceChildren(...KINDS.filter(([k]) => s[k] !== 0).map(([k, label]) =>
      el('div', {}, el('i', { class: k }), el('dt', {}, label), el('dd', {}, money(s[k])))));
    const reasons = [...r.reasons].sort((a, b) => ORDER[a.category] - ORDER[b.category] || b.amount - a.amount);
    $('reasons').replaceChildren(...reasons.map((x) => el('tr', {},
      el('td', { class: 'num' }, money(x.amount)),
      el('td', { class: 'num' }, x.claims.toLocaleString('en-US')),
      el('td', {}, el('span', { class: `mark ${x.category}` }), x.text, el('span', { class: 'code' }, `Reason code ${x.code}`)),
      el('td', {}, x.next),
      el('td', {}, el('button', { type: 'button', class: 'link', ariaLabel: `Show claims with reason code ${x.code}`, onclick: () => byReason(x) }, 'Show claims')))));
    if (!reasons.length) $('reasons').replaceChildren(el('tr', {}, el('td', { colSpan: 5 }, 'Nothing was held back in this file.')));
  }

  function byReason(x) {
    state.code = x.code;
    state.kind = x.category;
    state.shown = PAGE;
    claims();
    $('claims-title').focus({ preventScroll: true });
    $('claims-title').scrollIntoView();
  }

  function matches(c, find, show) {
    if (show === 'denied' && c.split.denied === 0) return false;
    if (show === 'gap' && c.gap === 0) return false;
    if (find && !`${c.patient} ${c.account} ${c.payer_claim}`.toLowerCase().includes(find)) return false;
    return !state.code || [c, ...c.lines].some((x) => x.adjustments.some((a) => a.code === state.code && a.category === state.kind));
  }

  function claims() {
    const find = $('find').value.trim().toLowerCase();
    const show = $('show').value;
    const filtered = Boolean(find || state.code || show !== 'all');
    let left = state.shown;
    let total = 0;
    const cards = [];
    for (const p of state.report.payments) {
      const hits = p.claims.filter((c) => matches(c, find, show));
      total += hits.length;
      const some = hits.slice(0, left);
      left -= some.length;
      if (some.length || (!filtered && !p.claims.length)) cards.push(payment(p, some));
    }
    $('payments').replaceChildren(...(cards.length ? cards : [el('p', { class: 'none' }, 'No claims match. Clear the search or choose “All claims”.')]));
    $('count').textContent = many(total, 'claim', 'claims');
    $('more').hidden = total <= state.shown;
    $('clear').hidden = !state.code;
    $('clear').textContent = `Stop showing only reason code ${state.code}`;
  }

  function payment(p, list) {
    const facts = [p.method, p.date, p.trace && `number ${p.trace}`].filter(Boolean).join(', ');
    const whole = p.provider_adjustments.map((a) =>
      el('li', {}, `${a.text}: ${money(-a.amount)}${a.reference ? ` (reference ${a.reference})` : ''}`));
    return el('article', { class: 'payment' },
      el('header', {},
        el('div', {}, el('h3', {}, p.payer || 'Payer not named'), el('p', {}, facts)),
        el('div', {}, el('p', { class: 'total' }, money(p.amount)), el('p', {}, p.payee ? `to ${p.payee}` : ''))),
      whole.length ? el('ul', { class: 'whole' }, ...whole) : null,
      ...list.map(claim));
  }

  function claim(c) {
    const d = el('details', {}, el('summary', {},
      el('span', {}, el('strong', {}, c.patient || 'Patient not named'), el('small', {}, `Account ${c.account}`)),
      el('span', {}, c.date),
      el('span', { class: c.status === '4' ? 'bad' : '' }, c.status_text, c.gap !== 0 ? el('small', { class: 'bad' }, `Does not add up: off by ${money(c.gap)}`) : null),
      el('span', { class: 'num' }, money(c.split.charged), el('small', {}, 'billed')),
      el('span', { class: 'num' }, money(c.split.paid), el('small', {}, 'paid'))));
    // Built on first open, so a large file does not slow the page.
    d.addEventListener('toggle', () => { if (d.open && d.children.length === 1) d.append(inside(c)); });
    return d;
  }

  function inside(c) {
    const rows = [];
    if (c.adjustments.length || c.remarks.length) rows.push(line('Whole claim', '', c));
    for (const l of c.lines) {
      const units = l.units === '1' ? '' : `, ${l.units} units`;
      rows.push(line(l.code, `Billed ${money(l.charged)}, paid ${money(l.paid)}${units}`, l));
    }
    if (!rows.length) rows.push(el('p', {}, 'The payer sent no line details for this claim.'));
    return el('div', { class: 'inside' }, ...rows,
      c.payer_claim ? el('p', { class: 'code' }, `Payer’s claim number ${c.payer_claim}`) : null);
  }

  function line(title, facts, x) {
    return el('div', { class: 'line' }, el('strong', {}, title), el('div', {},
      facts ? el('p', {}, facts) : null,
      el('ul', {}, ...x.adjustments.map((a) => el('li', {},
        el('span', { class: `mark ${a.category}` }), `${money(a.amount)}: ${a.text}`,
        el('span', { class: 'code' }, `Code ${a.group}-${a.code}. ${a.next}`)))),
      x.remarks.length ? el('p', { class: 'code' }, `Remark codes: ${x.remarks.join(', ')}`) : null));
  }

  async function take(file) {
    if (file) open(await file.arrayBuffer(), file.name);
  }

  $('choose').onclick = () => $('file').click();
  $('another').onclick = () => $('file').click();
  $('file').onchange = async (e) => { await take(e.target.files[0]); e.target.value = ''; };
  $('sample').onclick = () => open(new TextEncoder().encode(window.REMIT_SAMPLE).buffer, 'the made-up sample');
  $('find').oninput = $('show').onchange = () => { state.shown = PAGE; claims(); };
  $('clear').onclick = () => { state.code = ''; claims(); };
  $('more').onclick = () => { state.shown += PAGE; claims(); };

  // The whole window accepts a drop, so a near miss does not make the browser open the file.
  addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over'); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
  addEventListener('drop', (e) => {
    e.preventDefault();
    $('drop').classList.remove('over');
    if (e.dataTransfer.files.length > 1) return problem('Drop one file at a time.');
    take(e.dataTransfer.files[0]);
  });
})();

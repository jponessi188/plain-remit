(function () {
  const $ = (id) => document.getElementById(id);
  const PAGE = 200;
  const KINDS = [
    ['paid', 'Paid on claims'], ['contract', 'Contract write-off'], ['patient', 'Patient’s share'],
    ['denied', 'Denied'], ['other', 'Other'],
  ];
  const ORDER = { denied: 0, other: 1, patient: 2, contract: 3 };
  const VIEWS = ['overview', 'trends', 'denials', 'claims'];
  const state = { files: [], report: null, review: null, name: '', code: '', kind: '', shown: PAGE, rows: [], rowsShown: PAGE, payer: new Map(), picked: null };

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

  // A file that cannot be read never closes the report that is already open.
  function problem(text) {
    const box = $('problem');
    if (state.report) $('main').prepend(box); else $('start').append(box);
    box.textContent = text;
    box.hidden = false;
    $('main').scrollTo(0, 0);
  }

  // Reads one or more files, each { name, buffer }. `adding` keeps the files that are already open.
  async function open(list, adding = false, called = '') {
    const good = [];
    const bad = [];
    for (const f of list) {
      let report;
      try {
        report = await window.Remit.read(await f.buffer);
      } catch (e) {
        console.error(e);
        report = { ok: false, error: 'This file could not be read. Download it again from the payer or clearinghouse and retry.' };
      }
      report.ok ? good.push({ name: f.name, report }) : bad.push({ name: f.name, error: report.error });
    }
    if (good.length) load([...(adding ? state.files : []), ...good], called);
    if (bad.length) {
      problem(list.length === 1 ? bad[0].error
        : `${many(bad.length, 'file was', 'files were')} not opened. ${bad.slice(0, 5).map((b) => `${b.name}: ${b.error}`).join(' ')}${bad.length > 5 ? ' And more.' : ''}`);
    }
  }

  function load(files, called) {
    const report = window.Analysis.merge(files);
    const name = called || (files.length === 1 ? files[0].name : `${files.length} files`);
    Object.assign(state, { files, report, name, code: '', shown: PAGE, rowsShown: PAGE, picked: null });
    state.review = window.Worklist.review(report);
    state.rows = state.review.rows;
    state.payer = new Map(report.payments.flatMap((p) => p.claims.map((c) => [c, p])));
    $('find').value = '';
    $('show').value = 'all';
    for (const id of ['problem', 'start']) $(id).hidden = true;
    for (const id of ['report', 'nav', 'opened']) $(id).hidden = false;
    document.body.classList.add('app');
    $('file-name').textContent = name;
    $('claims-n').textContent = state.payer.size.toLocaleString('en-US');
    overview(report, name);
    window.Trends.start();
    trends();
    work();
    claims();
    history.replaceState({ view: 'overview' }, '');
    show('overview');
  }

  // Shows one part of the report. `detail` matters on phones, where a claim replaces the list.
  function show(view, detail = false) {
    for (const v of VIEWS) $(v).hidden = v !== view;
    for (const b of $('nav').children) b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    document.body.classList.toggle('reading', detail);
    $('main').scrollTo(0, 0);
    window.scrollTo(0, 0);
    $(detail ? 'detail' : { overview: 'headline', trends: 'trends-title', denials: 'denials-title', claims: 'claims-title' }[view]).focus({ preventScroll: true });
  }

  // Each move goes in the browser history, so Back works as people expect.
  function go(view, detail = false) {
    history.pushState({ view, detail }, '');
    show(view, detail);
  }

  // The billed amount as a check, torn into pieces sized to their share.
  function torn(s) {
    const parts = KINDS.filter(([k]) => s[k] > 0);
    const whole = parts.reduce((n, [k]) => n + s[k], 0);
    return parts.map(([k]) => {
      const share = (s[k] / whole) * 100;
      const text = share < 1 ? '<1%' : share > 99 && share < 100 ? '>99%' : `${Math.round(share)}%`;
      const piece = el('span', { class: `piece ${k}` }, el('i', {}, el('b', {}, text)));
      piece.style.flexGrow = share;
      return piece;
    });
  }

  const amounts = (s) => KINDS.filter(([k]) => s[k] !== 0).map(([k, label]) =>
    el('div', {}, el('i', { class: k }), el('dt', {}, label), el('dd', {}, money(s[k]))));

  function overview(r, name) {
    const s = r.split;
    const count = r.payments.reduce((n, p) => n + p.claims.length, 0);
    $('headline').textContent = `Of ${money(s.charged)} billed, insurance paid ${money(s.paid)}`;
    $('source').textContent = `${many(count, 'claim', 'claims')} in ${many(r.payments.length, 'payment', 'payments')}, from ${name}`;
    $('warnings').replaceChildren(...r.warnings.map((w) => el('li', {}, w)));
    $('bar').replaceChildren(...torn(s));
    $('split').replaceChildren(...amounts(s));
    const reasons = [...r.reasons].sort((a, b) => ORDER[a.category] - ORDER[b.category] || b.amount - a.amount);
    $('reasons').replaceChildren(...reasons.map((x) => el('tr', {},
      el('td', { class: 'num' }, money(x.amount)),
      el('td', { class: 'num' }, x.claims.toLocaleString('en-US')),
      el('td', {}, el('span', { class: `mark ${x.category}` }), x.text, el('span', { class: 'code' }, `Reason code ${x.code}`)),
      el('td', {}, x.next),
      el('td', {}, el('button', { type: 'button', class: 'link', ariaLabel: `Show claims with reason code ${x.code}`, onclick: () => byReason(x) }, 'Show claims')))));
    if (!reasons.length) $('reasons').replaceChildren(el('tr', {}, el('td', { colSpan: 5 }, 'Nothing was held back in this file.')));
  }

  const trends = () => window.Trends.draw($('trends-body'), state.report.payments, { el, money, many, openClaim, openMonths, name: state.name });
  function openMonths() {
    return open(window.REMIT_MONTHS.map(([name, text]) => ({ name, buffer: new TextEncoder().encode(text).buffer })), false, 'six made-up months').then(() => go('trends'));
  }

  function work() {
    const rows = state.rows;
    const unknown = rows.filter((x) => !x.listed).length;
    $('denials-n').textContent = rows.length.toLocaleString('en-US');
    $('work').hidden = !rows.length;
    $('work-sum').textContent = !rows.length ? 'Nothing was denied in this file.'
      : `${many(rows.length, 'item', 'items')} on ${many(new Set(rows.map((x) => x.claim)).size, 'claim', 'claims')}, `
      + `${money(rows.reduce((a, x) => a + x.amount, 0))} in all, with the largest claims first.`
      + (unknown ? ` ${many(unknown, 'item has', 'items have')} a code this page cannot explain.` : '')
      + (state.review.covered.length ? ` Left out: ${many(state.review.covered.length, 'denial', 'denials')} that a later payment covered.` : '');
    $('work-rows').replaceChildren(...rows.slice(0, state.rowsShown).map((x) => el('tr', {},
      el('td', { class: 'num' }, money(x.amount)),
      el('td', {}, el('button', { type: 'button', class: 'link', onclick: () => openClaim(x.claim) }, x.patient || 'Patient not named'), el('span', { class: 'code' }, `Account ${x.account}`)),
      el('td', {}, x.service, el('span', { class: 'code' }, x.date)),
      el('td', {}, x.reason, el('span', { class: 'code' }, `Code ${x.code}`), x.remarks ? el('span', { class: 'code' }, x.remarks) : null),
      el('td', {}, x.next))));
    $('work-more').hidden = rows.length <= state.rowsShown;
  }

  // Opens one claim from elsewhere, with any search or filter cleared so it is in the list.
  function openClaim(c) {
    $('find').value = '';
    $('show').value = 'all';
    state.code = '';
    let before = 0;
    for (const p of state.report.payments) {
      const i = p.claims.indexOf(c);
      if (i >= 0) { before += i; break; }
      before += p.claims.length;
    }
    state.shown = Math.ceil((before + 1) / PAGE) * PAGE;
    state.picked = c;
    claims();
    go('claims', true);
    document.querySelector('.pick[aria-current]')?.scrollIntoView({ block: 'center' });
  }

  function save() {
    const file = new Blob([window.Worklist.xlsx(state.rows)],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = el('a', { href: URL.createObjectURL(file), download: `denials ${state.name.replace(/\.[^.]*$/, '')}.xlsx` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function printList() {
    const rows = state.rows;
    $('sheet').replaceChildren(el('h1', {}, 'Denials to work'), el('p', {}, `${$('work-sum').textContent} From ${state.name}.`),
      el('table', {}, el('thead', {}, el('tr', {}, ...['Patient and account', 'Payer', 'Service', 'Denied', 'Why', 'What to do'].map((t) => el('th', { scope: 'col' }, t)))),
        el('tbody', {}, ...rows.map((x) => el('tr', {},
          el('td', {}, x.patient || 'Patient not named', el('small', {}, x.account)),
          el('td', {}, x.payer, x.payer_claim ? el('small', {}, `Claim ${x.payer_claim}`) : null),
          el('td', {}, x.service, el('small', {}, x.date)),
          el('td', { class: 'num' }, money(x.amount)),
          el('td', {}, `${x.reason} `, el('span', { class: 'keep' }, `(${x.code})`), x.remarks ? el('small', {}, x.remarks) : null),
          el('td', {}, x.next))))));
    document.body.classList.add('printing');
    window.print();
  }
  addEventListener('afterprint', () => { document.body.classList.remove('printing'); $('sheet').replaceChildren(); });

  function byReason(x) {
    state.code = x.code;
    state.kind = x.category;
    state.shown = PAGE;
    state.picked = null;
    claims();
    go('claims');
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
    const visible = [];
    let left = state.shown;
    let total = 0;
    const cards = [];
    for (const p of state.report.payments) {
      const hits = p.claims.filter((c) => matches(c, find, show));
      total += hits.length;
      const some = hits.slice(0, left);
      left -= some.length;
      visible.push(...some);
      if (some.length || (!filtered && !p.claims.length)) cards.push(payment(p, some));
    }
    if (!visible.includes(state.picked)) state.picked = visible[0] || null;
    $('payments').replaceChildren(...(cards.length ? cards : [el('p', { class: 'none' }, 'No claims match. Clear the search or choose “All claims”.')]));
    $('count').textContent = many(total, 'claim', 'claims');
    $('more').hidden = total <= state.shown;
    $('clear').hidden = !state.code;
    pick(state.picked);
    $('clear').textContent = `Stop showing only reason code ${state.code}`;
  }

  function payment(p, list) {
    const facts = [p.method, p.date, p.trace && `number ${p.trace}`].filter(Boolean).join(', ');
    const whole = p.provider_adjustments.map((a) =>
      el('li', {}, `${a.text}: ${money(-a.amount)}${a.reference ? ` (reference ${a.reference})` : ''}`));
    return el('section', { class: 'payment' },
      el('header', {},
        el('div', {}, el('h3', {}, p.payer || 'Payer not named'), el('p', { class: 'total' }, money(p.amount))),
        el('p', {}, facts),
        p.payee ? el('p', {}, `to ${p.payee}`) : null,
        whole.length ? el('ul', {}, ...whole) : null),
      ...list.map(row));
  }

  const rowOf = new WeakMap();
  function row(c) {
    const denied = c.status === '4';
    const b = el('button', { type: 'button', class: 'pick', onclick: () => { pick(c); go('claims', true); } },
      el('strong', {}, c.patient || 'Patient not named'), el('span', { class: 'num' }, `${money(c.split.paid)} paid`),
      el('small', {}, `Account ${c.account}`), el('small', { class: `num ${denied ? 'bad' : ''}` }, c.status_text),
      c.gap !== 0 ? el('small', { class: 'bad' }, `Does not add up: off by ${money(c.gap)}`) : null);
    b.claim = c;
    rowOf.set(c, b);
    return b;
  }

  function pick(c) {
    document.querySelector('.pick[aria-current]')?.removeAttribute('aria-current');
    state.picked = c;
    if (!c) return $('detail').replaceChildren(el('p', { class: 'none' }, 'Choose a claim to see its details.'));
    rowOf.get(c)?.setAttribute('aria-current', 'true');
    const p = state.payer.get(c);
    $('detail').replaceChildren(...[
      el('button', { type: 'button', class: 'quiet back', onclick: () => history.back() }, 'Back to the list'),
      el('h2', {}, c.patient || 'Patient not named'),
      el('p', { class: 'source' }, [`Account ${c.account}`, c.date && `service on ${c.date}`, p.payer].filter(Boolean).join(', ')),
      el('p', { class: 'state' }, el('strong', { class: c.status === '4' ? 'bad' : '' }, c.status_text), `, ${money(c.split.charged)} billed`),
      c.gap !== 0 ? el('p', { class: 'bad' }, `Does not add up: off by ${money(c.gap)}`) : null,
      el('div', { class: 'bar', ariaHidden: 'true' }, ...torn(c.split)),
      el('dl', { class: 'split' }, ...amounts(c.split)),
      inside(c),
    ].filter(Boolean));
    $('detail').scrollTo(0, 0);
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
      x.remarks.length ? el('ul', {}, ...x.remarks.map((r) => el('li', {}, r.text, el('span', { class: 'code' }, `Remark code ${r.code}`)))) : null));
  }

  const take = (files, adding) => files.length && open([...files].map((f) => {
    const buffer = f.arrayBuffer();
    buffer.catch(() => {}); // open() reports it
    return { name: f.name, buffer };
  }), adding);

  let adding = false;
  const choose = (more) => () => { adding = more; $('file').click(); };
  $('choose').onclick = $('another').onclick = choose(false);
  $('add').onclick = choose(true);
  $('file').onchange = async (e) => { const more = adding; adding = false; await take([...e.target.files], more); e.target.value = ''; };
  $('sample').onclick = () => open([{ name: 'the made-up sample', buffer: new TextEncoder().encode(window.REMIT_SAMPLE).buffer }]);
  $('save').onclick = save;
  $('print').onclick = printList;
  $('work-more').onclick = () => { state.rowsShown += PAGE; work(); };
  $('find').oninput = $('show').onchange = () => { state.shown = PAGE; claims(); };
  $('clear').onclick = () => { state.code = ''; claims(); };
  $('more').onclick = () => { state.shown += PAGE; claims(); };
  for (const b of $('nav').children) b.onclick = () => go(b.dataset.view);
  addEventListener('popstate', (e) => { if (state.report) show(e.state?.view || 'overview', e.state?.detail); });

  // Up and down move through the claims without leaving the list.
  $('list').addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !e.target.claim) return;
    e.preventDefault();
    const all = [...document.querySelectorAll('.pick')];
    const next = all[all.indexOf(e.target) + step];
    if (!next) return;
    pick(next.claim);
    next.focus();
  });

  // The whole window accepts a drop, so a near miss does not make the browser open the file.
  const over = (on) => document.body.classList.toggle('over', on);
  addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) over(false); });
  addEventListener('drop', (e) => {
    e.preventDefault();
    over(false);
    take([...e.dataTransfer.files]);
  });
})();

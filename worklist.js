// The denial list, and a small Excel file writer. Everything is made in the browser; nothing is sent.
(function () {
  // Where one service stands with one payer. Used to follow a denial through later payments.
  const trail = (p, c, x) => [p.payer, c.account, x === c ? '' : x.code, x.date || c.date].join('|');

  // The latest payment date on which each service was paid, and was denied.
  function history(report) {
    const paid = new Map();
    const denied = new Map();
    const later = (map, key, date) => { if (!(map.get(key) >= date)) map.set(key, date); };
    for (const p of report.payments) {
      for (const c of p.claims) {
        if (c.reversal || !c.account || !p.date) continue;
        for (const x of [c, ...c.lines]) {
          if ((x === c ? c.split.paid : x.paid) > 0) later(paid, trail(p, c, x), p.date);
          if (x.adjustments.some(refused)) later(denied, trail(p, c, x), p.date);
        }
      }
    }
    return { paid, denied };
  }

  const refused = (a) => a.amount > 0 && (a.category === 'denied' || !a.listed);

  // Money the payer refused, plus money held back under a code we cannot explain, since it may be a denial.
  // Left out: reversals, denials a later payment covered, and earlier copies of a denial that was repeated.
  function review(report) {
    const { paid, denied } = history(report);
    const claims = [];
    const covered = [];
    let repeated = 0;
    for (const p of report.payments) {
      for (const c of p.claims) {
        if (c.reversal) continue;
        const found = [];
        for (const x of [c, ...c.lines]) {
          const remarks = x === c ? c.remarks : [...x.remarks, ...c.remarks];
          const key = trail(p, c, x);
          for (const a of x.adjustments) {
            if (!refused(a)) continue;
            const item = {
              claim: c, patient: c.patient, account: c.account, payer: p.payer, date: x.date || c.date,
              service: x === c ? 'Whole claim' : x.code, amount: a.amount, reason: a.text, next: a.next,
              code: `${a.group}-${a.code}`, listed: a.listed,
              remarks: remarks.map((r) => `${r.code}: ${r.text}`).join(' '),
              payer_claim: c.payer_claim, trace: p.trace, paid_on: p.date,
            };
            if (c.account && p.date && denied.get(key) > p.date) repeated++;
            else if (c.account && p.date && paid.get(key) > p.date) covered.push(item);
            else found.push(item);
          }
        }
        if (found.length) claims.push([found.reduce((n, r) => n + r.amount, 0), found.sort((a, b) => b.amount - a.amount)]);
      }
    }
    return { rows: claims.sort((a, b) => b[0] - a[0]).flatMap((c) => c[1]), covered, repeated };
  }
  const rows = (report) => review(report).rows;

  const COLUMNS = [
    ['Patient', 'patient', 24], ['Account', 'account', 16], ['Payer', 'payer', 26], ['Service date', 'date', 13],
    ['Service', 'service', 13], ['Denied amount', 'amount', 15], ['Why', 'reason', 44], ['What to do', 'next', 48],
    ['Reason code', 'code', 13], ['Remarks from the payer', 'remarks', 60], ['Payer’s claim number', 'payer_claim', 22],
    ['Payment number', 'trace', 18], ['Payment date', 'paid_on', 13],
  ];

  // Characters that are not allowed in XML are dropped, or Excel would refuse the file.
  const xml = (s) => String(s).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Text cells, never formulas or numbers, so account 000123 keeps its zeros.
  const text = (s, style) => `<c t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(s)}</t></is></c>`;

  function sheet(list) {
    const last = `M${list.length + 1}`;
    const body = list.map((r) => `<row>${COLUMNS.map(([, key]) =>
      (key === 'amount' ? `<c s="2"><v>${(r.amount / 100).toFixed(2)}</v></c>` : text(r[key], 1))).join('')}</row>`);
    return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + `<cols>${COLUMNS.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c[2]}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData><row>${COLUMNS.map((c) => text(c[0], 3)).join('')}</row>${body.join('')}</sheetData>`
      + `<autoFilter ref="A1:${last}"/><pageSetup orientation="landscape"/></worksheet>`;
  }

  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG = 'http://schemas.openxmlformats.org/package/2006';
  const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const FIXED = {
    '[Content_Types].xml': `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Denials to work" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    // Cell styles: 0 plain, 1 wrapped text, 2 money, 3 heading.
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf numFmtId="49" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="164" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };

  const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  function crc(bytes) {
    let c = -1;
    for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }

  // An Excel file is a zip of XML parts. They are stored without compression to keep this short.
  function zip(parts) {
    const enc = new TextEncoder();
    const out = [];
    const index = [];
    let at = 0;
    const header = (sizes) => {
      const v = new DataView(new ArrayBuffer(sizes.reduce((a, [n]) => a + n, 0)));
      let i = 0;
      for (const [n, x] of sizes) { n === 2 ? v.setUint16(i, x, true) : v.setUint32(i, x, true); i += n; }
      return new Uint8Array(v.buffer);
    };
    for (const [path, body] of Object.entries(parts)) {
      const name = enc.encode(path);
      const data = enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`);
      // Version, flags, method, time, date (1 January 1980), checksum, sizes, name length, extra length.
      const about = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 33], [4, crc(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      const local = header([[4, 0x04034b50], ...about]);
      index.push(header([[4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name);
      out.push(local, name, data);
      at += local.length + name.length + data.length;
    }
    const size = index.reduce((a, x) => a + x.length, 0);
    const n = Object.keys(parts).length;
    const all = [...out, ...index, header([[4, 0x06054b50], [2, 0], [2, 0], [2, n], [2, n], [4, size], [4, at], [2, 0]])];
    const file = new Uint8Array(all.reduce((a, x) => a + x.length, 0));
    let i = 0;
    for (const x of all) { file.set(x, i); i += x.length; }
    return file;
  }

  const xlsx = (list) => zip({ ...FIXED, 'xl/worksheets/sheet1.xml': sheet(list) });
  window.Worklist = { rows, review, xlsx };
})();

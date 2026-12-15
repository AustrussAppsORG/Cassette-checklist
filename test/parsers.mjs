/**
 * test/parsers.mjs — runs the app's REAL parsers against every PDF in samples/
 * ---------------------------------------------------------------------------
 * The point of this harness is that it doesn't reimplement anything. It pulls
 * the parser functions straight out of cassette-checklist.html and runs them
 * in Node against the same pdf.js version the tablet loads from the CDN, so a
 * pass here means the tablet will behave the same way.
 *
 *   node test/parsers.mjs                  # every PDF in samples/
 *   node test/parsers.mjs cut              # only files whose name contains "cut"
 *   node test/parsers.mjs --annotate       # also write marked-up copies to test/out/
 *
 * Add every sheet that misparses to samples/ and leave it there permanently.
 * That's what stops a fix for one layout quietly breaking the others.
 */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
const PDFLib = require('pdf-lib');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'cassette-checklist.html');
const SAMPLES = path.join(ROOT, 'samples');
const OUT = path.join(ROOT, 'test', 'out');

const args = process.argv.slice(2);
const wantAnnotate = args.includes('--annotate');
const filter = args.filter(a => !a.startsWith('--'))[0] || '';

/* ---------------------------------------------------------------------------
   Extract the parser half of the app's inline JS.
   Everything before the "APP STATE" banner is pure logic with no DOM in it;
   everything after touches document/localStorage and belongs to test/ui.mjs.
   If that banner is ever renamed, this is the one line to update.
   ------------------------------------------------------------------------- */
function loadParsers(){
  const src = fs.readFileSync(APP, 'utf8');
  const firstScript = src.split('<script>')[1];
  if(!firstScript) throw new Error('No inline <script> found in ' + APP);
  const marker = '/* =========================================================================\n   APP STATE';
  const idx = firstScript.indexOf(marker);
  if(idx === -1) throw new Error('APP STATE banner not found: update the marker in test/parsers.mjs');
  let code = firstScript.slice(0, idx);
  // The worker path is a browser-only concern and would 404 here.
  code = code.replace(/pdfjsLib\.GlobalWorkerOptions[\s\S]*?;\n/, '');

  const ctx = {
    pdfjsLib, PDFLib,
    localStorage: { getItem(){ return null; }, setItem(){}, removeItem(){} },
    document: { getElementById(){ return {}; } },
    navigator: {}, fetch
  };
  const fn = new Function(...Object.keys(ctx), code + `
    return { CONFIG, loadPdf, extractCutList, buildDrawingIndex,
             annotateCutListPdf, annotateDrawingsPdf, classifyAttachments, extractTags,
             markupKeywords, parseMarkupKeywords,
             cassetteLabelList, cassetteLabelLayout, cassetteLabelZpl, cassetteBatchZpl, labelJob, drawingRef, rotateLayout,
             normalisePrinterHost, printerPostUrl, shiftZpl, testLabelZpl, labelChecks };`);
  return fn(...Object.values(ctx));
}

const api = loadParsers();
const bytes = f => new Uint8Array(fs.readFileSync(f));

/* --------------------------------------------------------- pinned answers */
// [page, mark, qty] per sample. E1 page 15 draws a second small cassette over
// the title block, whose SR118 label used to be read as the mark. D1 prints
// real quantities in its MARK/QTY table (C113 is 11 off one drawing).
const EXPECT = {
  // Page 17 is twelve cassettes, CA1016 to CA1027, listed under a "MARK:"
  // 20pt to the right of the list.
  '25411-LGS-E1-270 [C] BUILDING E - PRODUCTION - CASSETTES.pdf': [[1, 'CA1000', 1], [15, 'CA1014', 1], [17, 'CA1016 / CA1017 / CA1018 / CA1019 / CA1020 / CA1021 / CA1022 / CA1023 / CA1024 / CA1025 / CA1026 / CA1027', 12], [28, 'CA1038', 1]],
  '25363-LGS-D1-270 [A] ZONE D1 - Cassettes.pdf': [[1, 'C100', 1], [2, 'C101', 5], [14, 'C113', 11]],
  // Pages 5 and 12 are three cassettes each: "MARK:" then CA1004 (1x)...
  '25411-LGS-F1-270 [B] ZONE F1 - PRODUCTION - CASSETTES.pdf': [[1, 'CA1000', 1], [5, 'CA1004 / CA1005 / CA1006', 3], [12, 'CA1013 / CA1014 / CA1015', 3]],
  '25403-LGS-A1-270 [B] ZONE A1 - PRODUCTION - C250 CASSETTES.pdf': [[1, 'CA1000', 1]],
  // MARK: / QTY: top left, title block copied from a wall template.
  '24438-LGS-V1-270 [B] ZONE V1 - PRODUCTION - C250 Cassettes.pdf': [[1, 'CA1000', 1], [2, 'CA1001', 7], [7, 'CA1006', 10]]
};

/* ------------------------------------------------------------------ report */
let failures = 0;
function fail(msg){ failures++; console.log('  FAIL: ' + msg); }

async function checkCutList(file){
  const pdf = await api.loadPdf(bytes(file));
  const { header, rows } = await api.extractCutList(pdf);
  console.log('  header:', JSON.stringify(header));
  if(!rows.length){
    fail('no rows parsed (the app would fall back to one tick per page)');
    return;
  }
  console.table(rows.map(r => ({
    key: r.key, rev: r.rev, desc: r.desc, material: r.material, size: r.size,
    qty: r.qty, length: r.lengthMm, finish: r.finish, page: r.page
  })));
  const pieces = rows.reduce((a, r) => a + r.qty, 0);
  const metres = rows.reduce((a, r) => a + r.qty * r.lengthMm, 0) / 1000;
  console.log('  ' + rows.length + ' marks, ' + pieces + ' pieces, ' + metres.toFixed(2) + ' linear m');

  rows.forEach(r => {
    if(!r.qty || r.qty < 1) fail(r.key + ': qty missing or zero');
    if(!r.lengthMm) fail(r.key + ': length missing');
    if(!r.desc) fail(r.key + ': description missing');
    if(r.qty > 500) fail(r.key + ': qty ' + r.qty + ' looks like a misread column');
    if(r.lengthMm > 30000) fail(r.key + ': length ' + r.lengthMm + 'mm looks like a misread column');
  });
  const keys = rows.map(r => r.key);
  if(new Set(keys).size !== keys.length) fail('duplicate row keys: counts would collide');

  if(wantAnnotate){
    const counts = {};
    rows.forEach((r, i) => { counts[r.key] = i % 2 ? Math.max(1, r.qty - 1) : r.qty; });
    const out = path.join(OUT, path.basename(file, '.pdf') + '.annotated.pdf');
    fs.writeFileSync(out, await api.annotateCutListPdf(bytes(file), rows, counts));
    console.log('  wrote ' + path.relative(ROOT, out) + ' (odd rows part-counted, even rows complete)');
  }
}

async function checkDrawings(file){
  const pdf = await api.loadPdf(bytes(file));
  const pages = await api.buildDrawingIndex(pdf);
  console.table(pages.map(p => ({
    page: p.page, mark: p.mark, qty: p.qty, length: p.lengthMm,
    kg: p.weightKg, unitKg: p.unitWeightKg, template: p.template,
    note: p.note, tags: (p.tags || []).join(', ')
  })));
  // A page with no text layer (scanned or flattened) can't be identified by
  // any strategy; the app shows it with qty 1 and a hint instead.
  const noText = pages.filter(p => p.noText);
  const unidentified = pages.filter(p => !p.mark && !p.noText);
  console.log('  ' + pages.length + ' pages, ' + (pages.length - unidentified.length - noText.length) + ' identified' +
              (noText.length ? ', ' + noText.length + ' with no text layer (expected: shown as-is, qty 1)' : ''));
  if(unidentified.length){
    fail(unidentified.length + ' page(s) with no mark: ' + unidentified.map(p => p.page).join(', ') +
         ' (they still work, but show as "Page N" instead of the mark)');
  }
  const keys = pages.map(p => p.key);
  if(new Set(keys).size !== keys.length) fail('duplicate page keys: counts would collide');
  pages.forEach(p => { if(!p.qty || p.qty < 1) fail('page ' + p.page + ': qty missing'); });
  // A whole cassette weighs hundreds of kg. A single-digit or teens "weight"
  // means the TOTAL row's member count was read instead of its WT value.
  pages.filter(p => p.template === 'cassette').forEach(p => {
    if(p.weightKg == null || p.weightKg < 50) fail('page ' + p.page + ' (' + p.mark + '): cassette weight ' + p.weightKg + ' kg looks like a misread');
  });
  // Known answers from real sheets. Each was wrong once; keep them pinned.
  (EXPECT[path.basename(file)] || []).forEach(([page, mark, qty]) => {
    const p = pages.find(x => x.page === page);
    if(!p || p.mark !== mark || p.qty !== qty)
      fail('page ' + page + ': expected ' + mark + ' x' + qty + ', got ' + (p ? p.mark + ' x' + p.qty : 'nothing'));
  });

  if(wantAnnotate){
    const counts = {};
    pages.forEach((p, i) => { counts[p.key] = i % 3 === 0 ? Math.max(1, p.qty - 1) : p.qty; });
    const out = path.join(OUT, path.basename(file, '.pdf') + '.annotated.pdf');
    fs.writeFileSync(out, await api.annotateDrawingsPdf(bytes(file), pages, counts));
    console.log('  wrote ' + path.relative(ROOT, out));
  }
}

/* -------------------------------------------------------------------- main */
if(!fs.existsSync(SAMPLES)){
  console.error('No samples/ folder. Put real production PDFs in ' + path.relative(ROOT, SAMPLES) + ' first.');
  process.exit(1);
}
if(wantAnnotate) fs.mkdirSync(OUT, { recursive: true });

const files = fs.readdirSync(SAMPLES)
  .filter(f => f.toLowerCase().endsWith('.pdf'))
  .filter(f => !filter || f.toLowerCase().includes(filter.toLowerCase()))
  .sort();

if(!files.length){
  console.error('No PDFs in samples/' + (filter ? ' matching "' + filter + '"' : ''));
  process.exit(1);
}

// Route each file exactly the way the app does, by filename, so a file that
// opens as drawings on the tablet is tested as drawings here.
for(const f of files){
  const full = path.join(SAMPLES, f);
  // Files the app hides from the list (e.g. Detailer reports) stay in
  // samples/ but aren't parsed, since no operator ever opens them.
  if(!api.classifyAttachments([{ name: f }]).length){
    console.log('\n=== ' + f + '  [hidden in app, skipped]');
    continue;
  }
  const kind = api.CONFIG.CUTLIST_NAME_RE.test(f) ? 'cutlist' : 'drawings';
  console.log('\n=== ' + f + '  [' + kind + ']');
  try{
    if(kind === 'cutlist') await checkCutList(full);
    else await checkDrawings(full);
  }catch(e){
    fail('threw: ' + e.message);
  }
}

// Save Progress versions the original attachment, and the next open finds its
// way back to the clean drawing through PDF keywords. Check that note survives
// a real pdf-lib write and pdf.js read on a real marked-up sample.
{
  const f = files.find(n => !api.CONFIG.CUTLIST_NAME_RE.test(n) && api.classifyAttachments([{ name: n }]).length);
  console.log('\n=== markup note round-trip  [' + f + ']');
  try{
    const src = bytes(path.join(SAMPLES, f));
    const pages = await api.buildDrawingIndex(await api.loadPdf(src.slice()));
    const marked = await api.annotateDrawingsPdf(src.slice(), pages, { [pages[0].key]: 1 });
    const doc = await PDFLib.PDFDocument.load(marked);
    doc.setKeywords(api.markupKeywords({ sourceId: '123456', skipId: '789' }));
    const meta = await (await api.loadPdf(await doc.save())).getMetadata();
    const note = api.parseMarkupKeywords(meta.info && meta.info.Keywords);
    console.log('  read back: ' + JSON.stringify(note));
    if(!note || note.sourceId !== '123456' || note.skipId !== '789') fail('markup note did not survive pdf-lib -> pdf.js');
    const plain = await (await api.loadPdf(src.slice())).getMetadata();
    if(api.parseMarkupKeywords(plain.info && plain.info.Keywords)) fail('an untouched drawing reads as a markup');
  }catch(e){ fail('markup round-trip threw: ' + e.message); }
}

// Cassette labels, from the real drawings: one label per physical cassette,
// everything on the 100 x 150 mm label, and the logo sent once per zone.
{
  console.log('\n=== cassette labels (100 x 150 mm stock, landscape, 203 dpi)');
  const cfg = { widthMm: 100, heightMm: 150, dpi: 203 };
  const job = api.labelJob({ zone: '25363 - Calderwood - D1', workOrderId: 'W-14587',
    permalink: 'https://app.smartsheet.com/sheets/8417646009601924?rowId=1426283039555460' });
  const want = { 'D1 - Cassettes': [21, 43], 'BUILDING E': [39, 39], 'ZONE F1': [24, 24], 'ZONE A1': [30, 30], 'ZONE V1': [8, 31] };
  for(const f of files.filter(n => !api.CONFIG.CUTLIST_NAME_RE.test(n))){
    const key = Object.keys(want).find(k => f.includes(k));
    if(!key) continue;
    const pages = await api.buildDrawingIndex(await api.loadPdf(bytes(path.join(SAMPLES, f))));
    const sum = api.cassetteLabelList([{ name: f, kind: 'drawings' }], { [f]: { kind: 'drawings', pages } });
    console.log('  ' + api.drawingRef(f) + ': ' + sum.list.length + ' marks, ' + sum.labels + ' labels');
    if(sum.list.length !== want[key][0] || sum.labels !== want[key][1])
      fail(f + ': expected ' + want[key][0] + ' marks / ' + want[key][1] + ' labels');
    // What the confirm sheet will say. Smartsheet's counts as of Dec 2026.
    const ssCount = { 'D1 - Cassettes': 21, 'BUILDING E': 42, 'ZONE F1': 24, 'ZONE A1': 30, 'ZONE V1': 8 }[key];
    const checks = api.labelChecks(sum, { cassetteCount: ssCount });
    checks.forEach(c => console.log('    ' + (c.ok ? 'ok ' : '!! ') + c.text));
    const wantChecks = {
      'ZONE F1': ['ok Matches Smartsheet: 24 cassettes', 'ok Page 5 is 3 cassettes: CA1004, CA1005, CA1006', 'ok Page 12 is 3 cassettes: CA1013, CA1014, CA1015'],
      'BUILDING E': ['!! Smartsheet says 42 cassettes, the drawings add up to 39',
        'ok Page 17 is 12 cassettes: CA1016, CA1017, CA1018, CA1019, CA1020, CA1021, CA1022, CA1023, CA1024, CA1025, CA1026, CA1027']
    }[key];
    if(wantChecks && JSON.stringify(checks.map(c => (c.ok ? 'ok ' : '!! ') + c.text)) !== JSON.stringify(wantChecks)) fail(key + ': checks not as expected');
    if(key === 'ZONE F1'){
      const ca1005 = sum.list.find(c => c.mark === 'CA1005');
      if(!ca1005 || ca1005.page !== 5 || ca1005.qty !== 1 || ca1005.weightKg !== 264.6) fail('CA1005 (page 5, second of three) not labelled 1 off at 264.6 kg');
    }
    // Each label carries one cassette's weight, not the mark's total.
    const ca1001 = key === 'ZONE V1' && sum.list.find(c => c.mark === 'CA1001');
    if(ca1001 && ca1001.weightKg !== 194.7) fail('CA1001 label weight ' + ca1001.weightKg + ', not 194.7 kg each');
    sum.list.forEach(c => {
      const L = api.cassetteLabelLayout(c, job, cfg);
      if(L.w !== 1199 || L.h !== 799) fail('label is ' + L.w + ' x ' + L.h + ' dots, not 150 x 100 mm landscape');
      const R = api.rotateLayout(L);
      if(R.w !== 799 || R.h !== 1199) fail('turned label is ' + R.w + ' x ' + R.h + ' dots, not 100 x 150 mm stock');
      // Turned text runs down the stock: its box is size across, w down.
      const box = (it, rot) => {
        if(it.t === 'qr') return [it.x, it.y, it.mag * it.modules, it.mag * it.modules];
        if(it.t === 'text') return rot ? [it.x, it.y, it.size, it.w] : [it.x, it.y, it.w, it.size];
        return [it.x, it.y, it.w, it.h];
      };
      [L, R].forEach(X => X.items.forEach(it => {
        const [x, y, w, h] = box(it, X.rot);
        if(x < 0 || y < 0 || x + w > X.w || y + h > X.h) fail(c.mark + ': ' + it.t + ' "' + (it.text || '') + '" runs off the label');
      }));
      // Nothing overlaps on the landscape label, except the logo on its bar.
      const solid = L.items.filter(it => it.t !== 'rect' || it.y > 0).filter(it => !it.inv && it.t !== 'bits');
      solid.forEach((a, i) => solid.slice(i + 1).forEach(b => {
        const [ax, ay, aw, ah] = box(a), [bx, by, bw, bh] = box(b);
        if(ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah) fail(c.mark + ': "' + (a.text || a.t) + '" overlaps "' + (b.text || b.t) + '"');
      }));
      const texts = L.items.filter(it => it.t === 'text').map(it => it.text);
      if(!texts.includes(c.mark)) fail(c.mark + ': mark missing');
      const markSize = L.items.find(it => it.text === c.mark).size;
      if(markSize < 380) fail(c.mark + ': mark only ' + markSize + ' dots tall');
      const mk = L.items.find(it => it.text === c.mark);
      if(mk.sw > mk.size || mk.sw * String(c.mark).length * 0.56 > L.w - 48) fail(c.mark + ': mark too wide for the label');
      if(c.weightKg && !texts.some(t => / KG$/.test(t))) fail(c.mark + ': weight missing');
      if(texts.some(t => /^(DWG|PAGE|WORK ORDER)$/.test(t) || t === job.workOrderId)) fail(c.mark + ': drawing, page or work order still on the label');
      const z = api.cassetteLabelZpl(c, job, cfg);
      if(!z.includes('^PW799^LL1199') || !z.includes('^A0R,') || z.includes('^A0N,')) fail(c.mark + ': not printed turned for the 100 mm stock');
      if(!new RegExp('\\^PQ' + c.qty + '\\^XZ$').test(api.cassetteLabelZpl(c, job, cfg))) fail(c.mark + ': not printed ' + c.qty + ' times');
    });
    const parts = api.cassetteBatchZpl(sum.list, job, cfg);
    const kb = parts.reduce((a, z) => a + z.length, 0) / 1024;
    console.log('  batch: ' + parts.length + ' sends, ' + kb.toFixed(1) + ' KB over Bluetooth');
    if(!parts[0].startsWith('~DGR:CSCLOGO.GRF,')) fail('logo not stored once at the start');
    if(parts.slice(1).some(z => z.includes('^GFA') || !z.includes('^XGR:CSCLOGO.GRF'))) fail('a label resends the logo instead of recalling it');
    if(parts.length !== sum.list.length + 1) fail('expected one send per mark plus the logo');
  }
  [['192.168.1.50', 'http://192.168.1.50/pstprnt'], [' http://192.168.1.50/ ', 'http://192.168.1.50/pstprnt'],
   ['192.168.1.50:8080', 'http://192.168.1.50:8080/pstprnt'], ['https://zt411-cassette.local/index.html', 'http://zt411-cassette.local/pstprnt'],
   ['', '']].forEach(([typed, url]) => {
    if(api.printerPostUrl(typed) !== url) fail('printer address "' + typed + '" gave ' + api.printerPostUrl(typed) + ', not ' + url);
  });
  // Shift across: every ^FO moves, the print width grows to keep the far side.
  {
    const z0 = api.cassetteLabelZpl({ mark: 'CA1014', qty: 1, weightKg: 378.7 }, job, cfg);
    const z10 = api.cassetteLabelZpl({ mark: 'CA1014', qty: 1, weightKg: 378.7 }, job, Object.assign({}, cfg, { shiftMm: 10 }));
    const xs = z => [...z.matchAll(/\^FO(\d+),/g)].map(m => +m[1]);
    if(!z10.includes('^PW879^LL1199')) fail('10 mm shift: print width not widened to 879 dots');
    if(xs(z10).some((x, i) => x !== xs(z0)[i] + 80)) fail('10 mm shift: not every field moved 80 dots');
    const zm = api.shiftZpl('^XA^PW799^FO24,0^FS^FO200,0^FS^XZ', { shiftMm: -5, dpi: 203 });
    if(zm !== '^XA^PW799^FO0,0^FS^FO160,0^FS^XZ') fail('negative shift gave ' + zm);
    const t = api.testLabelZpl({ widthMm: 100, heightMm: 150, dpi: 203, shiftMm: 0 });
    if((t.match(/\^GB/g) || []).length !== 12) fail('test label ruler: expected 11 ticks and the box');
  }
  {
    // The other checks, on made-up lists.
    const list = [{ mark: 'CA1000', qty: 1, page: 1 }, { mark: 'CA1002', qty: 1, page: 2 }, { mark: 'CA1002', qty: 1, page: 3 }, { mark: 'CA1003', qty: 2, page: 4, note: 'QTY 3 on the sheet, but the marks listed add up to 2' }];
    const got = api.labelChecks({ list, labels: 5 }, {}).map(c => c.text);
    const want = ['No drawing found for CA1001', 'On more than one page: CA1002 (pages 2, 3)', 'Page 4: QTY 3 on the sheet, but the marks listed add up to 2'];
    if(JSON.stringify(got) !== JSON.stringify(want)) fail('labelChecks gave ' + JSON.stringify(got));
  }
  const d = api.drawingRef('25411-LGS-E1-270 [C] BUILDING E - PRODUCTION - CASSETTES.pdf');
  if(d !== 'LGS-E1-270 [C]') fail('drawingRef gave ' + d);
}

console.log('\n' + files.length + ' file(s) checked, ' + failures + ' problem(s).');
process.exit(failures ? 1 : 0);

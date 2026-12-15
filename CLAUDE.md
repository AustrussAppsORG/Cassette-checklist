# Austruss Cassette Checklist

Single-file HTML tablet app for the Austruss cassette bay. Runs on Samsung
tablets in Chrome, installed via Add to Home Screen. No build step, no
framework, no bundler: `cassette-checklist.html` is one self-contained file
with its CSS and JS inline, edited in place and served as-is from GitHub Pages
(`index.html` just forwards to it).

It was copied from `structural-checklist.html` in
[AustrussAppsORG/Structural-Checklist](https://github.com/AustrussAppsORG/Structural-Checklist)
and deliberately keeps its design system, Worker plumbing, versioning and
gesture code. A fix worth making in one is usually worth porting to the
other, but they are separate files on purpose: don't merge them. The first
commit in this repo is the untouched copy, so `git diff` from it shows
exactly what's cassette-specific.

The Cloudflare Worker (`smartsheet-proxy-worker.js`) lives in the Structural
repo and is shared. It's generic (`/api/*`, `/download`, `/upload`), so this
app needs no Worker changes. Same Worker URL, same `APP_KEY`.

## Hard-won constraints. Do not rediscover these.

These cost real debugging time. Treat them as settled.

- **Smartsheet sends no CORS headers.** The browser can never call
  `api.smartsheet.com` directly. Everything goes through the Cloudflare Worker
  in `smartsheet-proxy-worker.js`, which holds the Smartsheet token as a
  secret. A separate `APP_KEY` guards the Worker, so leaking its URL alone
  doesn't hand out Smartsheet access.
- **Attachment uploads are raw bytes** with exact `Content-Type`,
  `Content-Length` and `Content-Disposition` headers. Not multipart, not JSON,
  not base64. The Worker sets these; don't reshape the body.
- **Attachment downloads go through the Worker's `/download`**, which resolves
  the pre-signed URL and fetches the bytes in the same request. That URL
  expires in 60 seconds and the client must never see it. Don't send an
  Authorization header when fetching a pre-signed URL; it can break it.
- **Re-resolve an attachment's live ID immediately before writing to it.** A
  version bump changes the ID, so one fetched earlier is already stale. See
  `resolveLiveAttachment`.
- **Read cell `value`, not `displayValue`** — except contact-list columns
  (Designer), where `displayValue` is the person's name and `value` is their
  email, and multi-picklists (Types of Items, Finishes), where `displayValue`
  holds the comma-joined text and `value` is null.
- **Match Smartsheet columns by title, never by hardcoded column ID.**
- **Supabase does send proper CORS headers**, so session logging and issue
  notes go direct from the browser. Only Smartsheet needs the Worker.
- **Never use localStorage as the source of truth for anything that matters.**
  It holds connection details, printer settings, per-job progress and the
  active session only.
  Real state goes to Smartsheet or Supabase.

## Smartsheet specifics (cassette app)

- Report: `Cassette - Work Orders`, ID `3465456548532100`, over the Work Order
  sheet `8417646009601924`. Already filtered to Work Order Type = Cassettes
  server-side, so there's no client-side type filter. Jobs render in the
  report's own row order. Rows marked Complete go under the Jobs
  screen's Completed tab (Current shows the rest). Search filters the tab
  you're on and offers a one-tap jump when the other tab has matches.
- Columns read, by title: Primary, Complete, Project & Zone Number, Designer,
  Scheduled Start Date, Scheduled End Date, Work Record URL,
  C_No. Of Cassettes, C_No. of Cassette Drawings, C_Cassettes Total Weight
  (kg), C_Max. Cassette Dimension (mm), C_Purlin Work Order ID,
  C_Bridging Work Order ID.
- Several of those are formulas that read `#INVALID DATA TYPE` or
  `ENTER NO. CASSETTES PER DAY` until the scheduler fills in
  C_No. Cassettes Per Day. `cellText`/`cellNumber` drop anything starting
  with `#` so the job card shows nothing rather than the error.
- `C_No. Of Cassettes` is entered by hand and isn't always right: 25363 D1
  says 21, but its drawings print quantities that add up to 43 (C113 alone is
  11 off). The app counts from the drawings, not that column.
- Attachments: everything except names starting with `Cover Page`,
  `Pack Label` or `Mapping`, names containing `Detailer - Report`, names
  containing `Yard List` (the purlin yard list is the yard's pick list, not
  the bay's), and the app's own `IN PROGRESS:` uploads. Cassette drawings are
  the `-270` files. Cut list routing (`CUTLIST_NAME_RE`) is kept from the
  Structural app in case a cut length sheet is ever attached, but no cassette
  job has one today.

## Supabase

Project `vrhapkrtbxcccmbnjkco`, shared with the LGS and Structural apps;
tables are separate.

| Table | Used by |
|---|---|
| `session_log`, `frame_issues` | LGS app. Leave alone. |
| `ss_session_log`, `ss_issues` | Structural app. Leave alone. |
| `cs_session_log`, `cs_issues` | Cassette app. DDL in `sql/cs_tables.sql`. |

RLS restricts the anon (publishable) key to select and insert. The publishable
key is hardcoded in the HTML by design; that's what it's for. The Worker's
`APP_KEY` is **not** in the repo and must never be committed: it's entered on
the tablet's Settings screen and lives in localStorage.

localStorage keys are prefixed `csc_` (Structural uses `ssc_`, LGS `fc_`), so
all three can be installed on one tablet without collision. Connection details
fall back to `ssc_` then `fc_`, so the key doesn't have to be typed again.

## Cassette drawing layouts

Three layouts seen so far, all in `samples/`:

- **Austruss title block** (25363 D1): MARK / QTY / LENGTH table top-left,
  read by `strategyStructuralTable`. The QTY is real and often above 1. No
  weight on the sheet.
- **FRAMECAD cassette production** (25411 E1 and F1, 25403 A1): read by
  `strategyCassetteFramecad`, which runs before `strategyFramecadDetailer`.
  It recognises the sheet by a DRAWING NAME line containing "CASSETTE" (it
  varies: "CASSETTE PRODUCTION", "C250 CASSETTES", "Cassette Production").
  The mark is the title-block line just above `DRAWN:`. Anchoring there, and
  not on DRAWING NAME, matters: some sheets draw a small second cassette over
  the title block (E1 page 15), and its `SR118` label used to win. Weight is
  the WT value on the TOTAL row of the MEMBERS table, found from the MEMBERS
  heading, because some sheets also show a clipped copy of a members table
  off the left edge with its own WT header. These sheets print no quantity,
  so each page is 1.

- **MARK: / QTY: sheets** (24438 Leppington V1): "MARK: CA1001" and
  "QTY: 7" printed top left, read by `strategyCassetteMarkQty`, which runs
  first of all. Their title block is a copy of a wall template ("90mm NLB
  WALL PRODUCTION", LGS-V1-202), so it's ignored; without this strategy the
  detailer one picked a member (BR101) as the mark. The QTY is real. The
  MEMBERS TOTAL is one cassette's weight (`membersTotalWeight`, shared with
  the FRAMECAD strategy), so the page weight is that times QTY.

- **Several cassettes on one drawing**: "MARK:" with a list under it,
  `CA1004 (1x)`, `CA1005 (1x)`, `CA1006 (1x)` (F1 pages 5 and 12; E1
  page 17 is twelve, CA1016 to CA1027, indented 20pt from "MARK:").
  `readMarkList` reads lines under MARK: (or run on after it) and
  `strategyCassetteMarkQty` sets `marks` on the page; the page's mark reads
  "CA1004 / CA1005 / CA1006" and its qty is their total. The MEMBERS TOTAL
  is one cassette's weight. Labels: one run per listed mark.
- **Pick which labels** on the confirm sheet: a row per mark, all ticked
  to start; tap to leave one out, -/+ for fewer of a mark that's several
  off, All / None. The chosen count goes as `copies` (`^PQ`); the label
  still prints the mark's real QTY.
- **Checks before printing** (`labelChecks`, on the confirm sheet): the
  label total against Smartsheet's C_No. Of Cassettes, gaps in the mark
  numbers, a mark on two pages, which pages are several cassettes, and a
  QTY: that disagrees with the list. Warnings, not stops: that column is
  typed by hand. Before the mark lists were read, E1 printed 28 labels and
  the gap check would have shown CA1017 to CA1027 missing.

`test/parsers.mjs` pins known answers per sample (`EXPECT`) and fails any
FRAMECAD cassette page under 50 kg, which is what a misread member count looks
like.

## Cassette labels

**Print cassette labels for this zone** on the Files screen prints one label
per physical cassette for the whole job: it reads every drawing set (the same
clean version counting uses), shows a summary (labels, marks, any pages it
couldn't read), and prints on one more tap. A mark that's 11 off gets 11
labels (`^PQ11`, sent once).

- The engine is ported **verbatim** from `AustrussAppsORG/purlin-queue`
  (`layoutZpl`, `layoutHtml`, `logoBox`, `labelTopBar`, `fitHeadLine`,
  `roomFor`, the Bluetooth `Printer`, the print-dialog fallback, the bundled
  qrcode-generator). Read its CLAUDE.md "Printing" section: its rules apply
  here. Only `LABEL_TEXT` (7 mm) and `LABEL_HEAD` (9 mm) are bigger.
- Labels are **100 x 150 mm stock read landscape** (the bay's spec, Dec
  2026). `cassetteLabelLayout` draws them 150 x 100 (`landscapeCfg`): black
  bar with the logo and "25363 - CALDERWOOD - D1", the mark as big as fits
  (up to 55 mm), a rule, then along the bottom the weight big, qty off and
  length small, and a small QR (the job's Smartsheet row, `getRowPermalink`)
  in the corner. No drawing, page or work order: the bay asked for less.
- The stock still feeds 100 mm wide, so `rotateLayout` turns the layout a
  quarter turn for the Zebra (`^PW799 ^LL1199`, text as `^A0R`, the logo
  bitmap turned too). The print dialog gets the landscape layout and a
  150 x 100 mm page. ^FO on a rotated ^FB field is its box's top-left; if a
  real print ever comes out shifted, that's the place to look.
- The mark is drawn taller than it's wide (`sw`, font 0's width, under
  `size`, its height, up to `CASSETTE_MARK_STRETCH` x): across 150 mm a
  6-character mark runs out of width long before height. `layoutZpl` sends
  `^A0R,size,sw`; `layoutHtml` squeezes it with scaleX.
- The weight is sized to 85% of its width: `fitFont` is
  tuned to the Zebra's condensed font 0, and the print dialog's Arial is wider.
- **Shift across** (Settings, Label size; `shiftMm` in `csc_label_cfg`,
  default 10 mm). The first real prints came out about 1 cm off along the
  100 mm side. `shiftZpl` moves every `^FO` by that many dots and widens
  `^PW` to match, rather than using `^LS` (stored in the printer, so it would
  leak into other apps' labels) or `^LH` (can't go negative). The test label
  has a ruler across the top, a tick every 10 mm numbered in cm, so one test
  print shows how far off it still is. + is right as you read the test label.
- A whole zone goes as one batch (`cassetteBatchZpl`): the logo bitmap is
  stored on the printer once (`~DGR:CSCLOGO.GRF`) and recalled with `^XG` on
  every label. That keeps a zone to roughly 20 to 35 KB over Bluetooth.
- **Same origin as Purlin Queue.** Both apps are served from
  `austrussappsorg.github.io`, so Chrome's remembered Bluetooth devices
  include the purlin printer (loaded with 102 x 48 mm labels). The app stores
  the id of the printer it picked (`csc_printer_id`) and only ever reconnects
  to that one; with none stored it asks. Pinned in `test/ui.mjs`.
- **Network printing (Wi-Fi or cable).** The bay's ZT411 is on the network,
  so Settings has a third print method, Network, with the printer's IP
  (`csc_printer_ip`, cleaned by `normalisePrinterHost`). `sendNetwork` POSTs
  the whole zone batch in one request to `http://IP/pstprnt` (the Zebra's raw
  ZPL endpoint) with `mode:'no-cors'` and `targetAddressSpace:'local'`
  (Chrome's Local Network Access: the tablet asks once to allow it). The
  response is opaque, so "sent" means the request left, not that it printed.
  If Chrome blocks an https page calling an http printer, fall back to the
  print dialog with the Zebra Print Service app. Pinned in `test/ui.mjs`.
- `test/parsers.mjs` builds the real labels from every sample: the label
  count per zone, every box inside the label both ways round, nothing
  overlapping, `^A0R` on the turned label, `^PQ` per mark, and the logo
  sent once.

## PDF parsing

Uses pdf.js 3.11.174 (loaded from cdnjs) to read the text layer, and pdf-lib
1.17.1 to write marked-up copies.

- **Always work in viewport coordinates.** `getPageItems` converts every item
  through `page.getViewport().convertToViewportPoint`. The cut length sheets
  are stored with a 90 degree page rotation, so raw `transform[4]/[5]` has x
  and y swapped. Raw coordinates are kept alongside, but only for pdf-lib,
  which works in unrotated PDF space.
- **Cluster rows with a Y tolerance (4pt), never exact equality.** Cells in one
  row of the Excel-exported cut sheet sit 1 to 2pt apart on different
  baselines. Exact matching splits a single row into two.
- **Columns are anchored by header X position**, and each word is assigned to
  the nearest header to its left. That's what survives `5060 mm` arriving as
  two separate text items.
- Drawing identity is a **strategy list, first match wins**. Add to it; don't
  rewrite the existing entries, each is tuned to a real export:
  1. `strategyStructuralTable` — Austruss structural title block, the
     MARK / QTY / LENGTH (mm) / WEIGHT (kg) table, one data row under the header.
  2. `strategyGirder` — FRAMECAD Structure girder trusses,
     `Quantity Required = 2 Mark as GI903`.
  3. `strategyFramecadDetailer` — FRAMECAD Detailer welded LGS panels: the mark
     sits in the title-block column directly above the `DRAWING NAME` label,
     with the office phone number (`02 4860 1400`) as a fallback anchor.
  4. `strategyTitleBlockBelow` — Austruss LGS title block, where the mark sits
     directly **below** the `DRAWING NAME` label. Covers welded LGS panels and
     girder pages without a `Quantity Required` line. Those girder pages say
     `DOUBLE GIRDER — 2× GI1000`, but each page is one truss of the pair, so
     quantity is 1 per page.
  5. `strategyMarkAs` — FRAMECAD Structure beams and wall panels that say
     `Mark as B101` with no `Quantity Required`; quantity 1 per page.
  The structural MARK cell is shown exactly as printed, including ranges
  (`P102-106`), suffixes (`B9215(RHS)`, `CB15050 (L)`) and section-style marks
  on small fabricated parts (`RHS-150X50X3.0_BP`). These are still drawings
  and are counted like any other.
  A page no strategy identifies still works: it's labelled `Page N` with a
  quantity of 1. A page with **no text layer at all** (scanned or flattened)
  gets the same, plus a hint to tap + when complete; the parser harness
  reports these as expected rather than as failures.
- Nothing is keyed off the filename beyond cut list vs drawings, so a file like
  `Combined Structural.pdf` is handled page by page like any other.

## Counting model

Every cut list mark and every drawing page has a quantity and a count, capped
at that quantity. Done means count equals quantity; anything between shows
amber. Cut list marks with quantity 1 are a single tap; above 1 they get a
compact plus/minus so a part-cut mark reads 2/4. Drawing pages use the larger
counter in the panel over the sheet.

Counts are stored per work order row and **per attachment name**, so a new
version of a file keeps its progress.

Save Progress uploads the marked-up copy of every opened file with at least
one count as a **new version of the original attachment**, same name, never a
fresh duplicate. (It used to upload a separate `IN PROGRESS: <name>.pdf`; those
older uploads stay hidden.) Start Job snapshots the counts; the next Save
Progress logs the delta to `cs_session_log` and clears the session. Start Job on
its own writes nothing.

**Never count against the app's own markup.** Parsing it reads the stamps back
as text, and the next save stacks new marks on old ones. So opening a file
always goes back to a clean drawing version:

- App saves always come from the Worker token's Smartsheet account
  (`/users/me`); designers upload revisions from their own logins. That's how
  `pickWorkingVersion` tells the two apart in the version history
  (`/sheets/{id}/attachments/{id}/versions`, via the Worker's `/api`
  passthrough, so the Worker needs no extra route).
- Each markup carries PDF keywords: `austruss-csc-markup csc-source:<id>
  [csc-skip:<id>]`, naming the clean version it was drawn from and any newer
  revision the team chose not to switch to. `cleanOf` follows that note as a
  safety net whenever the history can't be trusted.
- A designer version newer than the last save gets a NEW REVISION badge in the
  file list, and opening the file asks: keep counting on the version you
  started, or switch. Counts are keyed by mark, so they carry over either way.

## Known gaps

- A cut sheet that parses to zero rows falls back to one tick per page. Those
  page ticks do **not** roll up into the job-wide totals. Pinned by a test in
  `test/ui.mjs`; if you fix it, that expectation moves from 3 to 4.
- Uploads all show as authored by whoever the Worker's token belongs to, not
  the operator holding the tablet. Matches how the apps were scoped (one shared
  login), but it's a real limitation if upload history ever needs to name a
  person.
- Smartsheet's API caps uploads at 30MB.
- If whoever owns the Worker's Smartsheet token also uploads drawings from that
  same login, the app will take those uploads for its own saves and skip them
  as working versions. Designers must upload from their own accounts.

## Testing

Run both before and after any change. They take seconds and they have already
caught real bugs.

```bash
npm install                      # pdfjs-dist@3.11.174, pdf-lib@1.17.1, jsdom
node test/parsers.mjs            # real parsers against every PDF in samples/
node test/parsers.mjs cut        # only filenames containing "cut"
node test/parsers.mjs --annotate # also write marked-up PDFs to test/out/
node test/ui.mjs                 # boots the app in jsdom and clicks through it
```

`test/parsers.mjs` pulls the parser functions straight out of the HTML rather
than reimplementing them, so it can't drift from the app. It splits the inline
script at the `APP STATE` banner comment: everything above is DOM-free logic.
**If you rename that banner, update the marker in the harness.**

`test/ui.mjs` runs the app's real inline JS in jsdom with pdf.js and pdf-lib
stubbed, and asserts on wiring the parser tests can't see: element ids,
listeners, rendering, progress arithmetic. It exposes internals via an
`Object.assign(window, {...})` list at the bottom of the file; if you rename an
exported name, update that list too.

**`samples/` is the most valuable thing in this repo.** Every production PDF
that has ever been tested against lives there, including ones that misparse.
Adding a sheet there is how a new layout gets supported without silently
breaking the layouts that already work. Never delete from it.

## Conventions

- One file per app, CSS and JS inline. Don't extract to separate files, don't
  introduce a build step, don't add a framework.
- Comments explain **why**, especially where the code looks odd but is
  deliberate (the pinch anchoring, the Y tolerance, the viewport conversion).
  Keep them when editing nearby code.
- Touch targets are large. `--tap: 56px`, counters are 56 to 64px. This is used
  in a workshop, sometimes with gloves.
- The design system is the Austruss palette already in the `:root` block.
  Orange `#F26B22`, charcoal `#262524`. Don't restyle.
- Commit before any large edit so there's a clean diff to review and revert to.

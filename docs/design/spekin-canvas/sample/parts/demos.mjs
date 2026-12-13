// Sample data for the demo projects other than Meranti Yard (owner, 13 Dec 2026: every demo card opens its
// own project). Fictional; same world as meranti-yard.mjs and intake.mjs. Each demo uses the SAME stage
// layout as Meranti Yard (S35); only the data below differs. Ids match INTAKE_PROJECTS.
// Shape per demo:
//   PROJECT, STAGES, USAGE      as in meranti-yard.mjs
//   design                      what the Design stage draws: board, frames, mini dashboard, chat, inspector
// Stage marks use the tones of INTAKE_PROJECTS: ok, half, ring, warn, bad.

const STAGE_NAMES = [
  ['planning', '01', 'Planning'],
  ['spec', '02', 'Specification'],
  ['design', '03', 'Design'],
  ['frontend', '04', 'Frontend'],
  ['backend', '05', 'Backend'],
  ['integration', '06', 'Integration'],
  ['testing', '07', 'Testing'],
  ['deploy', '08', 'Deployment'],
];
const stages = (rows) => STAGE_NAMES.map(([id, n, name], i) => ({ id, n, name, st: rows[i][0], text: rows[i][1] }));

export const DEMO_PROJECTS = {
  'kenari-fleet': {
    PROJECT: { name: 'Kenari Fleet', product: 'Vessel schedule board', increment: 'Inc. 1 · First release', spec: 'r6', user: 'Dimas (sample)', initials: 'DM' },
    STAGES: stages([
      ['ok', 'Ready · 5 of 5'], ['ok', 'Ready · r6'], ['ok', 'Ready · 4 accepted'], ['half', 'In progress · 2 of 6'],
      ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'],
    ]),
    USAGE: { source: 'Hosted', used: 860, cap: 5000 },
    design: {
      board: 'Schedule flows', boardSub: '5 frames · 1 reference',
      frames: {
        f01: { id: 'F-01', name: 'Fleet overview', rev: 'r3', st: 'accepted' },
        f03: { id: 'F-03', name: 'Voyage timeline', rev: 'r5', st: 'accepted' },
        f04: { id: 'F-04', name: 'Clash drawer', rev: 'r1', st: 'draft' },
        alt: { id: 'F-03', name: 'alternatives', takes: 3 },
        ref: { id: 'REF-01', name: 'Port call sheet', kind: 'PNG · imported' },
      },
      mini: {
        unit: 'days · sample', cols: ['Vessel', 'Planned', 'Actual', 'Slip'],
        kpis: [['Vessels', '9'], ['Voyages', '23'], ['Slip', '+1.4 d', 'neg'], ['Clashes', '2']],
        rows: [
          ['KF-01 Kenari Satu', '12', '13', '+1 d', 'bad'],
          ['KF-02 Kenari Dua', '9', '9', '0 d', 'ok'],
          ['KF-03 Supply Lima', '6', '8', '+2 d', 'bad'],
          ['KF-04 Tug Tiga', '4', '4', '0 d', 'ok'],
        ],
        drawer: { title: 'Clashes · 2', items: [['KF-03 Supply Lima', 'Berth 2 · 14 Dec'], ['KF-01 Kenari Satu', 'Berth 1 · 16 Dec']] },
      },
      reqs: [
        { id: 'R-FLT-004', t: 'One row per vessel, voyages on a timeline', sub: 'Accepted in spec r6', pill: ['ok', 'Accepted'] },
        { id: 'R-FLT-006', t: 'Flag two vessels on one berth', sub: 'Accepted in spec r6', pill: ['ok', 'Accepted'] },
        { id: 'R-FLT-009', t: 'Warn when a voyage slips more than 1 day', sub: 'Proposal from chat, not in spec', pill: ['acc', 'Proposal'] },
      ],
      ctx: [['frame', 'F-03 Voyage timeline', 'r5'], ['doc', 'DESIGN.md', 'r2'], ['req', 'R-FLT-006', 'r6'], ['image', 'REF-01 Port call sheet', 'r1']],
      chat: {
        ask: 'Add a clash drawer to the voyage timeline for berths booked twice.',
        reply: ['Drew ', 'F-04 Clash drawer', ' as a draft. F-03 stays accepted at r5. One gap found.'],
        card: { id: 'R-FLT-006', t: 'Flag two vessels on one berth', bd: 'Mark both voyages when two vessels hold the same berth on the same day.', rev: 'Accepted r6', src: 'Source: brief §1 · REF-01' },
        gap: { t: 'No empty state when no berth clashes', bd: 'Proposed: show “No berth clashes this week”.' },
      },
      inspector: { pill: 'Accepted r5', edited: 'Frame · Design stage · edited 09:15 by Dimas (sample)', task: ['T-104', 'Build voyage timeline', 'Frontend · in progress', ['acc', 'Active']], ac: ['AC-006.1', 'Berth clashes flagged'] },
      ready: { tone: 'ok', label: 'Ready', text: 'F-04 draft waits for review. F-01 and F-03 are accepted; Frontend is building from them.' },
    },
  },
  'bakau-permits': {
    PROJECT: { name: 'Bakau Permits', product: 'Permit tracker', increment: 'Inc. 3 · Renewal reminders', spec: 'r22', user: 'Rina (sample)', initials: 'RS' },
    STAGES: stages([
      ['ok', 'Ready · 7 of 7'], ['ok', 'Ready · r22'], ['ok', 'Ready · 6 accepted'], ['ok', 'Ready · 9 of 9'],
      ['ok', 'Ready · 4 contracts'], ['half', 'In progress · 2 of 5'], ['half', 'In progress · 12 of 18'], ['ring', 'Not started'],
    ]),
    USAGE: { source: 'Hosted', used: 3120, cap: 5000 },
    design: {
      board: 'Renewal flows', boardSub: '5 frames · 1 reference',
      frames: {
        f01: { id: 'F-01', name: 'Permit register', rev: 'r7', st: 'accepted' },
        f03: { id: 'F-03', name: 'Expiry table', rev: 'r9', st: 'accepted' },
        f04: { id: 'F-04', name: 'Reminder drawer', rev: 'r2', st: 'draft' },
        alt: { id: 'F-03', name: 'alternatives', takes: 3 },
        ref: { id: 'REF-04', name: 'Agency permit letter', kind: 'PDF page · imported' },
      },
      mini: {
        unit: 'days left · sample', cols: ['Permit', 'Issued', 'Expires', 'Left'],
        kpis: [['Permits', '48'], ['Due 30 d', '6'], ['Overdue', '1', 'neg'], ['Reminders', '11']],
        rows: [
          ['BP-07 Hot work', 'Jan', 'Dec', '9 d', 'bad'],
          ['BP-12 Crane lift', 'Mar', 'Mar', '92 d', 'ok'],
          ['BP-15 Discharge', 'Feb', 'Jan', '21 d', 'bad'],
          ['BP-21 Night work', 'Jun', 'Jun', '180 d', 'ok'],
        ],
        drawer: { title: 'Reminders · 2', items: [['BP-07 Hot work', '9 days · agency form ready'], ['BP-15 Discharge', '21 days · lab report due']] },
      },
      reqs: [
        { id: 'R-PRM-031', t: 'Remind the owner 30 days before expiry', sub: 'Accepted in spec r22', pill: ['ok', 'Accepted'] },
        { id: 'R-PRM-033', t: 'Attach the agency letter to each permit', sub: 'Accepted in spec r22', pill: ['ok', 'Accepted'] },
        { id: 'R-PRM-036', t: 'Second reminder at 7 days', sub: 'Proposal from chat, not in spec', pill: ['acc', 'Proposal'] },
      ],
      ctx: [['frame', 'F-03 Expiry table', 'r9'], ['doc', 'DESIGN.md', 'r4'], ['req', 'R-PRM-031', 'r22'], ['image', 'REF-04 Agency permit letter', 'r1']],
      chat: {
        ask: 'Add a reminder drawer to the expiry table for permits due in 30 days.',
        reply: ['Drew ', 'F-04 Reminder drawer', ' as a draft. F-03 stays accepted at r9. One gap found.'],
        card: { id: 'R-PRM-031', t: 'Remind the owner 30 days before expiry', bd: 'Send the permit owner a reminder when a permit has 30 days or fewer left.', rev: 'Accepted r22', src: 'Source: brief §3 · REF-04' },
        gap: { t: 'No empty state when nothing is due', bd: 'Proposed: show “No permit due in the next 30 days”.' },
      },
      inspector: { pill: 'Accepted r9', edited: 'Frame · Design stage · edited yesterday by Rina (sample)', task: ['T-318', 'Build expiry table', 'Frontend · done', ['ok', 'Done']], ac: ['AC-031.1', 'Due permits listed first'] },
      ready: { tone: 'ok', label: 'Ready', text: 'F-04 draft waits for review. Six frames are accepted and built; Integration is wiring the reminders.' },
    },
  },
  'pelita-clinic': {
    PROJECT: { name: 'Pelita Clinic', product: 'Booking portal', increment: 'Inc. 1 · Slots and reminders', spec: 'r4', user: 'Ayu (sample)', initials: 'AY' },
    STAGES: stages([
      ['ok', 'Ready · 4 of 4'], ['ok', 'Ready · r4'], ['half', 'In progress · 2 to review'], ['ring', 'Not started'],
      ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'],
    ]),
    USAGE: { source: 'Hosted', used: 410, cap: 5000 },
    design: {
      board: 'Booking flows', boardSub: '5 frames · 1 reference',
      frames: {
        f01: { id: 'F-01', name: 'Clinic week', rev: 'r2', st: 'accepted' },
        f03: { id: 'F-03', name: 'Slot picker', rev: 'r3', st: 'accepted' },
        f04: { id: 'F-04', name: 'Reminder drawer', rev: 'r1', st: 'draft' },
        alt: { id: 'F-03', name: 'alternatives', takes: 3 },
        ref: { id: 'REF-01', name: 'Paper booking book', kind: 'JPEG · imported' },
      },
      mini: {
        unit: 'slots · sample', cols: ['Doctor', 'Open', 'Booked', 'Fill'],
        kpis: [['Slots', '120'], ['Booked', '94'], ['No-shows', '7', 'neg'], ['Reminders', '38']],
        rows: [
          ['dr. Sari · General', '32', '30', '94%', 'bad'],
          ['dr. Budi · Dental', '24', '17', '71%', 'ok'],
          ['dr. Wulan · Child', '28', '27', '96%', 'bad'],
          ['Nurse · Vaccines', '36', '20', '56%', 'ok'],
        ],
        drawer: { title: 'Reminders · 2', items: [['Tomorrow 08:00', '14 patients · SMS'], ['Tomorrow 13:00', '9 patients · WhatsApp']] },
      },
      reqs: [
        { id: 'R-BKG-002', t: 'Patients pick a free slot per doctor', sub: 'Accepted in spec r4', pill: ['ok', 'Accepted'] },
        { id: 'R-BKG-005', t: 'Send a reminder the day before', sub: 'Accepted in spec r4', pill: ['ok', 'Accepted'] },
        { id: 'R-BKG-008', t: 'Offer the next free slot after a no-show', sub: 'Proposal from chat, not in spec', pill: ['acc', 'Proposal'] },
      ],
      ctx: [['frame', 'F-03 Slot picker', 'r3'], ['doc', 'DESIGN.md', 'r1'], ['req', 'R-BKG-005', 'r4'], ['image', 'REF-01 Paper booking book', 'r1']],
      chat: {
        ask: 'Add a reminder drawer to the slot picker for tomorrow’s bookings.',
        reply: ['Drew ', 'F-04 Reminder drawer', ' as a draft. F-03 stays accepted at r3. One gap found.'],
        card: { id: 'R-BKG-005', t: 'Send a reminder the day before', bd: 'Remind each booked patient by SMS or WhatsApp the day before the visit.', rev: 'Accepted r4', src: 'Source: brief §2 · REF-01' },
        gap: { t: 'No empty state when a day has no bookings', bd: 'Proposed: show “No bookings for tomorrow yet”.' },
      },
      inspector: { pill: 'Accepted r3', edited: 'Frame · Design stage · edited 19 Nov by Ayu (sample)', task: ['T-021', 'Build slot picker', 'Frontend · not started', ['mute', 'Open']], ac: ['AC-005.1', 'Reminder sent the day before'] },
      ready: { tone: 'warn', label: '2 to review', text: 'F-04 draft and 1 gap card wait for review. Nothing is accepted until you review it.' },
    },
  },
  'rawa-warehouse': {
    PROJECT: { name: 'Rawa Warehouse', product: 'Stock count app', increment: 'Inc. 2 · Cycle counts', spec: 'r11', user: 'Dimas (sample)', initials: 'DM' },
    STAGES: stages([
      ['ok', 'Ready · 6 of 6'], ['ok', 'Ready · r11'], ['ok', 'Ready · 5 accepted'], ['ok', 'Ready · 7 of 7'],
      ['warn', 'Needs review · 1'], ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'],
    ]),
    USAGE: { source: 'Hosted', used: 2270, cap: 5000 },
    design: {
      board: 'Count flows', boardSub: '5 frames · 1 reference',
      frames: {
        f01: { id: 'F-01', name: 'Bin overview', rev: 'r4', st: 'accepted' },
        f03: { id: 'F-03', name: 'Count sheet', rev: 'r6', st: 'accepted' },
        f04: { id: 'F-04', name: 'Recount drawer', rev: 'r1', st: 'draft' },
        alt: { id: 'F-03', name: 'alternatives', takes: 3 },
        ref: { id: 'REF-03', name: 'Bin label photo', kind: 'JPEG · imported' },
      },
      mini: {
        unit: 'units · sample', cols: ['Bin', 'System', 'Counted', 'Diff'],
        kpis: [['Bins', '640'], ['Counted', '212'], ['Diff', '−0.8%', 'neg'], ['Recounts', '3']],
        rows: [
          ['A-04 Cement 50 kg', '420', '402', '−18', 'bad'],
          ['A-07 Rebar 12 mm', '1,200', '1,200', '0', 'ok'],
          ['B-02 Paint 20 L', '86', '79', '−7', 'bad'],
          ['C-11 Bolts M16', '3,400', '3,410', '+10', 'ok'],
        ],
        drawer: { title: 'Recounts · 2', items: [['A-04 Cement 50 kg', '−18 · 2nd count due'], ['B-02 Paint 20 L', '−7 · supervisor check']] },
      },
      reqs: [
        { id: 'R-STK-012', t: 'Count by bin, one line per item', sub: 'Accepted in spec r11', pill: ['ok', 'Accepted'] },
        { id: 'R-STK-014', t: 'Ask for a recount over 2% difference', sub: 'Accepted in spec r11', pill: ['ok', 'Accepted'] },
        { id: 'R-STK-017', t: 'Supervisor signs off each recount', sub: 'Proposal from chat, not in spec', pill: ['acc', 'Proposal'] },
      ],
      ctx: [['frame', 'F-03 Count sheet', 'r6'], ['doc', 'DESIGN.md', 'r3'], ['req', 'R-STK-014', 'r11'], ['image', 'REF-03 Bin label photo', 'r1']],
      chat: {
        ask: 'Add a recount drawer to the count sheet for bins more than 2% off.',
        reply: ['Drew ', 'F-04 Recount drawer', ' as a draft. F-03 stays accepted at r6. One gap found.'],
        card: { id: 'R-STK-014', t: 'Ask for a recount over 2% difference', bd: 'Ask for a second count when a bin differs from the system by more than 2%.', rev: 'Accepted r11', src: 'Source: brief §2 · REF-03' },
        gap: { t: 'No empty state when every bin matches', bd: 'Proposed: show “Every counted bin matches the system”.' },
      },
      inspector: { pill: 'Accepted r6', edited: 'Frame · Design stage · edited 17 Nov by Dimas (sample)', task: ['T-140', 'Build count sheet', 'Frontend · done', ['ok', 'Done']], ac: ['AC-014.1', 'Recount asked over 2%'] },
      ready: { tone: 'ok', label: 'Ready', text: 'F-04 draft waits for review. The count sheet is built; Backend has one contract to review.' },
    },
  },
  'tembaga-quote': {
    PROJECT: { name: 'Tembaga Quote', product: 'Quote builder', increment: 'Inc. 1 · Price lists', spec: 'r3', user: 'Rina (sample)', initials: 'RS' },
    STAGES: stages([
      ['ok', 'Ready · 5 of 5'], ['half', 'In progress · r3 draft'], ['ring', 'Not started'], ['ring', 'Not started'],
      ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'],
    ]),
    USAGE: { source: 'Hosted', used: 190, cap: 5000 },
    design: {
      board: 'Quote flows', boardSub: '5 frames · 1 reference',
      frames: {
        f01: { id: 'F-01', name: 'Quote list', rev: 'r1', st: 'accepted' },
        f03: { id: 'F-03', name: 'Line items', rev: 'r2', st: 'accepted' },
        f04: { id: 'F-04', name: 'Discount drawer', rev: 'r1', st: 'draft' },
        alt: { id: 'F-03', name: 'alternatives', takes: 3 },
        ref: { id: 'REF-01', name: 'Supplier price list', kind: 'XLSX page · imported' },
      },
      mini: {
        unit: 'IDR m · sample', cols: ['Item', 'List', 'Quoted', 'Margin'],
        kpis: [['Quotes', '14'], ['Value', '2,480'], ['Low margin', '2', 'neg'], ['Lists', '3']],
        rows: [
          ['Cable 4×95 mm²', '186', '171', '8%', 'bad'],
          ['Busbar 1,200 A', '420', '462', '18%', 'ok'],
          ['Panel MCC-02', '310', '298', '6%', 'bad'],
          ['Cable tray 300', '64', '72', '21%', 'ok'],
        ],
        drawer: { title: 'Low margin · 2', items: [['Panel MCC-02', '6% · below 10% floor'], ['Cable 4×95 mm²', '8% · below 10% floor']] },
      },
      reqs: [
        { id: 'R-QTE-003', t: 'Price each line from the current list', sub: 'Accepted in spec r3', pill: ['ok', 'Accepted'] },
        { id: 'R-QTE-005', t: 'Warn below a 10% margin', sub: 'Accepted in spec r3', pill: ['ok', 'Accepted'] },
        { id: 'R-QTE-007', t: 'Manager approves any discount over 5%', sub: 'Proposal from chat, not in spec', pill: ['acc', 'Proposal'] },
      ],
      ctx: [['frame', 'F-03 Line items', 'r2'], ['doc', 'DESIGN.md', 'r1'], ['req', 'R-QTE-005', 'r3'], ['image', 'REF-01 Supplier price list', 'r1']],
      chat: {
        ask: 'Add a discount drawer to the line items for lines under a 10% margin.',
        reply: ['Drew ', 'F-04 Discount drawer', ' as a draft. F-03 stays accepted at r2. One gap found.'],
        card: { id: 'R-QTE-005', t: 'Warn below a 10% margin', bd: 'Mark a quote line when its margin falls below 10% of the quoted price.', rev: 'Accepted r3', src: 'Source: brief §2 · REF-01' },
        gap: { t: 'No empty state when every line clears the floor', bd: 'Proposed: show “Every line is above the 10% floor”.' },
      },
      inspector: { pill: 'Accepted r2', edited: 'Frame · Design stage · edited 14 Nov by Rina (sample)', task: ['T-009', 'Build line items', 'Frontend · not started', ['mute', 'Open']], ac: ['AC-005.1', 'Low-margin lines flagged'] },
      ready: { tone: 'warn', label: 'Waits for spec', text: 'Design waits for spec r3 to be accepted. F-04 draft and 1 gap card wait for review.' },
    },
  },
  'sagu-field': {
    PROJECT: { name: 'Sagu Field Notes', product: 'Inspection forms', increment: 'Inc. 1 · Offline forms', spec: 'r1', user: 'Ayu (sample)', initials: 'AY' },
    STAGES: stages([
      ['half', 'In progress · 3 of 6'], ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'],
      ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'], ['ring', 'Not started'],
    ]),
    USAGE: { source: 'Hosted', used: 60, cap: 5000 },
    design: {
      board: 'Inspection flows', boardSub: '5 frames · 1 reference',
      frames: {
        f01: { id: 'F-01', name: 'Site list', rev: 'r1', st: 'accepted' },
        f03: { id: 'F-03', name: 'Checklist form', rev: 'r1', st: 'accepted' },
        f04: { id: 'F-04', name: 'Sync drawer', rev: 'r1', st: 'draft' },
        alt: { id: 'F-03', name: 'alternatives', takes: 3 },
        ref: { id: 'REF-01', name: 'Paper checklist scan', kind: 'PNG · imported' },
      },
      mini: {
        unit: 'checks · sample', cols: ['Site', 'Items', 'Done', 'Open'],
        kpis: [['Sites', '12'], ['Forms', '31'], ['Not synced', '4', 'neg'], ['Photos', '86']],
        rows: [
          ['Sagu Utara · Tank 2', '24', '19', '5', 'bad'],
          ['Sagu Utara · Pump 1', '18', '18', '0', 'ok'],
          ['Sagu Selatan · Jetty', '30', '22', '8', 'bad'],
          ['Sagu Selatan · Gate', '12', '12', '0', 'ok'],
        ],
        drawer: { title: 'Not synced · 2', items: [['Tank 2 checklist', 'Saved offline · 09:40'], ['Jetty checklist', 'Saved offline · 11:05']] },
      },
      reqs: [
        { id: 'R-FLD-001', t: 'Fill a checklist with no signal', sub: 'Draft in planning', pill: ['acc', 'Draft'] },
        { id: 'R-FLD-002', t: 'Sync when the phone is back online', sub: 'Draft in planning', pill: ['acc', 'Draft'] },
        { id: 'R-FLD-004', t: 'One photo per failed item', sub: 'Proposal from chat, not in spec', pill: ['acc', 'Proposal'] },
      ],
      ctx: [['frame', 'F-03 Checklist form', 'r1'], ['doc', 'DESIGN.md', 'r1'], ['req', 'R-FLD-002', 'r1'], ['image', 'REF-01 Paper checklist scan', 'r1']],
      chat: {
        ask: 'Add a sync drawer to the checklist form for forms saved offline.',
        reply: ['Drew ', 'F-04 Sync drawer', ' as a draft. F-03 stays at r1. One gap found.'],
        card: { id: 'R-FLD-002', t: 'Sync when the phone is back online', bd: 'Keep each finished form on the phone and send it when a signal returns.', rev: 'Draft r1', src: 'Source: brief §1 · REF-01' },
        gap: { t: 'No empty state when everything is synced', bd: 'Proposed: show “Every form is synced”.' },
      },
      inspector: { pill: 'Draft r1', edited: 'Frame · Design stage · edited 11 Nov by Ayu (sample)', task: ['T-003', 'Build checklist form', 'Frontend · not started', ['mute', 'Open']], ac: ['AC-002.1', 'Offline form syncs later'] },
      ready: { tone: 'warn', label: 'Waits for planning', text: 'Design waits for Planning and the spec. These frames are early sketches; nothing is accepted yet.' },
    },
  },
};

// Every fictional project id the app draws: Meranti Yard first, its live twin, then each demo card. The one list of
// demo ids (item 92): the tailnet gate's samples-only scope and spekin-core's SAMPLE_PROJECTS (checked against the
// fixture by a Rust test) both read it.
export const SAMPLE_PROJECT_IDS = ['meranti-yard', 'meranti-live', ...Object.keys(DEMO_PROJECTS)];

// ---- Every other stage (13 Dec 2026, follow-up): each demo's own Planning, Specification, Backend and Testing data,
// in the same shapes as Meranti Yard's GAPA_*, BACKEND, CTX_BACKEND, GAPD_REVIEW and GAPD_CTX. A demo's `sample`
// replaces those exports; its `text` replaces the words the boards write in place. `stageData` builds both from a
// short brief so the six demos stay small and alike in shape.
function stageData(b) {
  const by = b.person;
  const [r1, r2, r3, r4, r5] = b.reqs;
  const build = b.build;
  return {
    sample: {
      GAPA_LOG: [
        { id: 'D-001', q: 'Q-01', qt: 'Who reads it first?', dec: b.reader[0], alts: b.reader[1], by, at: b.day + ' 09:01', how: 'Accepted recommendation', kind: 'Interview', field: 'Problem' },
        { id: 'D-002', q: 'Q-02', qt: 'How long should this take?', dec: b.appetite[0], alts: b.appetite[1], by, at: b.day + ' 09:03', how: 'Edited recommendation', kind: 'Interview', field: 'Appetite' },
        { id: 'D-003', q: 'Q-03', qt: b.rule.qt, dec: b.rule.dec, alts: b.rule.alts, by, at: b.day + ' 09:06', how: 'Accepted recommendation', kind: 'Interview', field: 'Solution' },
      ],
      GAPA_OPEN: [{ id: 'OQ-01', q: 'Q-04', qt: b.open.qt, at: b.day + ' 09:08', where: 'Spec section 2, open questions' }],
      GAPA_KIT: { id: 'D-004', q: 'PLAN-01', qt: 'Which design kit does the plan use?', dec: 'yravg UI (default)', alts: ['shadcn/ui as shipped', 'A custom kit'], by, at: b.day + ' 11:20', how: 'Accepted default', kind: 'Kit' },
      GAPA_NOBASIS: { text: b.nobasis, where: 'Spec section 3, Detailed layer', note: 'No decision-log entry and no pack source. Confirm or remove.' },
      CTX_BACKEND: [['server', 'API contract · ' + b.api.topic, 'r2'], ['db', 'Entity ' + b.api.entity, 'r1'], ['req', r1[0], b.spec]],
      BACKEND: {
        contract: { name: 'API contract: ' + b.api.topic, rev: 'r2' },
        endpoints: [
          ['GET', b.api.paths[0], r1[0], 'Viewer', ['warn', 'Needs review']],
          ['POST', b.api.paths[1], r4[0], 'Editor', ['acc', 'Proposal']],
          ['GET', b.api.paths[2], r2[0], 'Viewer', ['ok', 'Accepted']],
        ],
        entity: b.api.fields,
        ready: [['ok', 'Entities', 'Accepted r1'], ['warn', 'API contract', 'Needs review'], ['bad', 'Auth and permissions', 'Missing'], ['mute', 'Migration proposal 0007', 'Draft'], ['bad', 'Rollback notes', 'Missing'], ['mute', 'Evidence for pinned build', 'None yet']],
        checks: [['off', b.api.checks[0], ['mute', 'Untested']], ['on', b.api.checks[1], ['ok', 'Passed · fixture']], ['off', b.api.checks[2], ['bad', 'No evidence']]],
      },
      GAPD_REVIEW: {
        rev: b.spec, build: build + ' · branch ' + b.branch, at: b.day + ' 10:52', reviewer: 'Independent review run RUN-0418',
        evidence: [
          ['repo', 'Repository snapshot', b.branch + ' @ 7c2e4a9', 'ok', 'Read'],
          ['server', 'Pinned build', build, 'ok', 'Read'],
          ['check', 'Test run', '27 passed · 2 failed · 3 not run', 'warn', 'Partial'],
          ['doc', 'Standards set', 'SD-01 to SD-09 (accepted)', 'ok', 'Read'],
        ],
        missing: [['E2E run on ' + build, 'Not uploaded. ' + r4[0] + ' cannot be shown met.'], ['Security scan report', 'Not connected. Authorization risk stays open.']],
        spec: [
          [r1[0], r1[1], 'met', 'T-212 · AC passed on ' + build],
          [r2[0], r2[1], 'met', 'Both criteria passed'],
          [r3[0], r3[1], 'unmet', b.unmet],
          [r4[0], r4[1], 'missing', 'No run on ' + build],
          [r5[0], r5[1], 'untested', 'No test defined'],
        ],
        specCounts: { met: 2, unmet: 1, untested: 1, missing: 1 },
        std: [
          ['SD-03', 'Accessible names on icon buttons', 'passed', 'Checked on 12 controls'],
          ['SD-05', b.std[0], 'failed', b.std[1]],
          ['SD-07', 'Contrast of status text', 'passed', 'Checked on 6 states'],
          ['SD-08', 'Secrets by name only', 'untested', 'No scan connected'],
        ],
        stdCounts: { passed: 2, failed: 1, untested: 1, missing: 0 },
        findings: [
          ['FND-01', r3[0], b.unmet.replace(/^[^:]*: /, ''), 'High', b.screen, 'Unmet', 'bad'],
          ['FND-02', 'SD-05', b.std[2], 'Medium', b.screen, 'Failed', 'bad'],
          ['FND-03', r4[0], 'No evidence on ' + build, 'High', b.rule.area, 'Evidence missing', 'mute'],
          ['FND-04', r5[0], 'No test for the empty state', 'Low', b.screen, 'Untested', 'warn'],
        ],
        risk: [
          ['Authorization and security', 'warn', b.risk.auth, 'Decide: ' + b.decide[0].toLowerCase()],
          ['Reversibility', 'ok', b.risk.undo, 'No decision needed'],
          ['Data and tenant exposure', 'ok', 'Rules read from spec ' + b.spec + ', per project.', 'No decision needed'],
          ['External effects', b.risk.external[0], b.risk.external[1], 'No decision needed'],
          ['Migration', 'warn', 'Migration 0007 adds a table; no rollback script yet.', 'Decide: rollback plan'],
          ['Monetary impact', 'bad', b.risk.money, 'Decide: block release?'],
        ],
        proposals: [['T-231', b.fix[0], r3[0], 'FND-01'], ['T-232', b.fix[1], 'SD-05', 'FND-02'], ['T-233', 'Add a test for the empty state', r5[0], 'FND-04']],
      },
      GAPD_CTX: [['doc', 'Spec ' + b.spec, b.spec], ['req', r1[0], b.spec], ['server', build, 'pinned']],
      SKL_GLOSS: b.terms.map(([en, id, def], i) => [en, id, def, i < 2 ? 'proposed' : 'accepted']),
    },
    text: {
      planning: { ask: b.rule.why, reply: 'D-003 (' + b.day + ' 09:06): you accepted ' + b.rule.short + ' from four answers offered. It answers Q-03 and feeds the pitch Solution.', card: b.rule.dec, oq: [b.open.name, 'Skipped at Q-04'] },
      spec: { ask: 'Which skills should I use to write the spec for ' + b.api.topic + '?', grill: '/grill ' + b.grill, terms: b.terms.slice(0, 2).map(([en, id]) => [en, id]), adr: b.adr, own: b.words },
      backend: {
        ask: 'Check this contract against the new rule: ' + b.rule.dec.charAt(0).toLowerCase() + b.rule.dec.slice(1) + '.',
        reply: 'The GET endpoint reads the rule from spec ' + b.spec + ', so it follows it. Two criteria lack evidence.',
        tabs: ['API contract · ' + b.api.topic, 'Entity ' + b.api.entity],
        banner: 'Spec ' + b.spec + ' changed ' + r1[0] + ' (' + b.api.change + '). 2 endpoints and 1 test are linked.',
        desc: b.api.desc,
        entity: 'Entity ' + b.api.entity + ' · r1 accepted',
        change: 'Spec ' + b.spec + ' changed ' + r1[0] + ' (' + b.api.change + '). The contract and 1 test were marked for review; the earlier revision and its evidence are kept.',
      },
      testing: {
        build,
        ask: 'Review ' + build + ' against spec ' + b.spec + '.',
        reply: ['Read 3 of 4 inputs. ', '1 requirement unmet, 1 untested, 1 without evidence.', ' I could not read an end-to-end run, so ' + r4[0] + ' is not shown as met.'],
        fnd: { scope: 'Standards finding · Medium · ' + b.screen, ev: [['E-114', b.ev[0], build + ' · ' + b.day + ' 11:20'], ['E-115', b.ev[1], b.ev[2]]], follow: b.fix[1] },
        decisions: [[b.decide[0], 'Authorization · owner: ' + by], ['Rollback plan for migration 0007', 'Migration · owner: ' + by], [b.decide[1], 'Monetary impact · owner: ' + by]],
      },
    },
  };
}

const STAGES_OF = {
  'kenari-fleet': stageData({
    person: 'Dimas (sample)', day: '2 Dec', spec: 'r6', build: 'build 0108', branch: 'inc-1-timeline', screen: 'Voyage timeline',
    reader: ['Fleet planner', ['Harbour master', 'Ship manager', 'Charterer']], appetite: ['3 weeks, one small team', ['2 weeks', '8 weeks']],
    rule: { qt: 'When do two voyages clash?', dec: 'Two vessels on one berth on the same day', alts: ['Within 6 hours', 'Same tide window', 'Set per berth'], short: 'same-day berth clashes', why: 'Why did we pick same-day clashes?', area: 'Slip warning' },
    open: { qt: 'Where do actual arrival times come from?', name: 'Actual arrival source' },
    nobasis: 'Clash emails go to the harbour master',
    reqs: [['R-FLT-006', 'Flag two vessels on one berth'], ['R-FLT-004', 'One row per vessel, voyages on a timeline'], ['R-FLT-007', 'Export the week plan'], ['R-FLT-009', 'Warn when a voyage slips more than 1 day'], ['R-FLT-011', 'Empty state when no berth clashes']],
    unmet: 'AC-007.2 failed: PDF drops the berth column',
    std: ['Times shown in port local time', 'ETA column shows UTC', 'ETA shown in UTC, not port time'],
    api: {
      topic: 'berth clashes', entity: 'BerthClash', change: 'same tide window → same day',
      paths: ['/fleets/{id}/berth-clashes', '/berth-clashes/{id}/resolve', '/vessels/{id}/voyages'],
      fields: [['id', 'uuid'], ['berth', 'Berth 1 … Berth 4'], ['vessel_a', 'KF-01 … KF-09'], ['vessel_b', 'KF-01 … KF-09'], ['day', 'date, port local'], ['resolved_by', 'user id, nullable']],
      checks: ['Clash raised for two vessels on Berth 2', 'Clash rule read from accepted spec r6', 'No clash for KF-04 alone on Berth 3'],
      desc: 'Read-only endpoints for the voyage timeline and clash drawer, plus one resolve action. The clash rule comes from the accepted spec revision, never from the client.',
    },
    risk: { auth: 'Resolve route has no role check in the contract.', undo: 'Clashes are read-only; resolve can be undone.', external: ['ok', 'No message is sent to the port.'], money: 'A missed clash could hold KF-03 at anchor for 2 days.' },
    decide: ['Who may resolve a clash?', 'Block release over the missed Berth 2 clash?'],
    fix: ['Keep the berth column in the PDF', 'Show ETA in port local time'],
    ev: ['Screenshot of ETA column', 'Rendered DOM of timeline', 'UTC in 4 of 4 rows'],
    grill: 'Clash drawer for berths booked twice', terms: [['ETA', 'perkiraan tiba', 'When a vessel is expected at the berth.'], ['Berth', 'tambatan', 'One place at the quay a vessel ties up.'], ['Voyage', 'pelayaran', 'One trip from port to port.'], ['Slip', 'keterlambatan', 'Actual arrival minus planned arrival.']], adr: 'Clash rule is set per berth',
    words: { title: 'Kenari fleet words', desc: 'Our own wording for vessel plans: ETA, berth, voyage, in English and Bahasa.' },
  }),
  'bakau-permits': stageData({
    person: 'Rina (sample)', day: '28 Nov', spec: 'r22', build: 'build 0377', branch: 'inc-3-reminders', screen: 'Expiry table',
    reader: ['Permit officer', ['Site manager', 'HSE lead', 'Legal']], appetite: ['2 weeks, one small team', ['1 week', '5 weeks']],
    rule: { qt: 'When does the first reminder go out?', dec: '30 days before expiry', alts: ['14 days', '60 days', 'Set per permit type'], short: '30 days', why: 'Why did we pick 30 days?', area: 'Second reminder' },
    open: { qt: 'Who renews a permit when the owner is away?', name: 'Stand-in renewer' },
    nobasis: 'Reminders are also sent to the site manager',
    reqs: [['R-PRM-031', 'Remind the owner 30 days before expiry'], ['R-PRM-033', 'Attach the agency letter to each permit'], ['R-PRM-034', 'Export the permit register'], ['R-PRM-036', 'Second reminder at 7 days'], ['R-PRM-038', 'Empty state when nothing is due']],
    unmet: 'AC-034.1 failed: CSV drops the expiry date',
    std: ['Dates shown as day month year', 'Expiry column shows month/day', 'Expiry shown month first'],
    api: {
      topic: 'permit reminders', entity: 'PermitReminder', change: '14 days → 30 days',
      paths: ['/sites/{id}/permit-reminders', '/permit-reminders/{id}/snooze', '/permits/{id}/letters'],
      fields: [['id', 'uuid'], ['permit_id', 'BP-01 … BP-48'], ['expires_on', 'date'], ['days_left', 'int'], ['rule_rev', 'spec revision, e.g. r22'], ['snoozed_by', 'user id, nullable']],
      checks: ['Reminder sent 30 days before expiry', 'Lead time read from accepted spec r22', 'No reminder for BP-21 at 180 days'],
      desc: 'Read-only endpoints for the expiry table and reminder drawer, plus one snooze action. Lead times come from the accepted spec revision, never from the client.',
    },
    risk: { auth: 'Snooze route has no role check in the contract.', undo: 'Reminders are read-only; snooze can be undone.', external: ['warn', 'A reminder e-mail goes to the permit owner.'], money: 'A missed hot-work renewal could stop the site for a day.' },
    decide: ['Who may snooze a reminder?', 'Block release over the missed BP-07 reminder?'],
    fix: ['Keep the expiry date in the CSV', 'Show dates as day month year'],
    ev: ['Screenshot of Expires column', 'Rendered DOM of expiry table', 'Month first in 4 of 4 rows'],
    grill: 'Reminder drawer for permits due in 30 days', terms: [['Permit', 'izin', 'Written leave from an agency to do one kind of work.'], ['Renewal', 'perpanjangan', 'A new permit before the old one expires.'], ['Issuer', 'penerbit', 'The agency that signs the permit.'], ['Expiry', 'masa berlaku', 'The last day the permit is valid.']], adr: 'Lead time is set per permit type',
    words: { title: 'Bakau permit words', desc: 'Our own wording for permits: issuer, expiry, renewal, in English and Bahasa.' },
  }),
  'pelita-clinic': stageData({
    person: 'Ayu (sample)', day: '19 Nov', spec: 'r4', build: 'build 0041', branch: 'inc-1-slots', screen: 'Slot picker',
    reader: ['Front desk', ['Doctor', 'Clinic owner', 'Patient']], appetite: ['2 weeks, one small team', ['1 week', '4 weeks']],
    rule: { qt: 'When does a patient get a reminder?', dec: 'The day before the visit', alts: ['2 hours before', '2 days before', 'Patient chooses'], short: 'the day before', why: 'Why did we pick the day before?', area: 'No-show rebooking' },
    open: { qt: 'Which channel do patients prefer?', name: 'Reminder channel' },
    nobasis: 'Doctors see the no-show count per patient',
    reqs: [['R-BKG-005', 'Send a reminder the day before'], ['R-BKG-002', 'Patients pick a free slot per doctor'], ['R-BKG-006', 'Print the day list'], ['R-BKG-008', 'Offer the next free slot after a no-show'], ['R-BKG-010', 'Empty state when a day has no bookings']],
    unmet: 'AC-006.1 failed: print drops the phone column',
    std: ['Times shown in 24-hour clock', 'Slot list shows am/pm', 'Slot times in am/pm'],
    api: {
      topic: 'booking reminders', entity: 'BookingReminder', change: '2 days → the day before',
      paths: ['/clinics/{id}/reminders', '/bookings/{id}/rebook', '/doctors/{id}/slots'],
      fields: [['id', 'uuid'], ['booking_id', 'BK-0001 …'], ['send_at', 'datetime, clinic local'], ['channel', 'SMS or WhatsApp'], ['rule_rev', 'spec revision, e.g. r4'], ['sent_by', 'system or user id']],
      checks: ['Reminder sent the day before at 08:00', 'Timing read from accepted spec r4', 'No reminder for a cancelled booking'],
      desc: 'Read-only endpoints for the slot picker and reminder drawer, plus one rebook action. Timing comes from the accepted spec revision, never from the client.',
    },
    risk: { auth: 'Rebook route has no role check in the contract.', undo: 'Reminders are read-only; a rebook can be undone.', external: ['warn', 'An SMS or WhatsApp message goes to the patient.'], money: 'A wrong reminder day could leave 14 slots empty.' },
    decide: ['Who may rebook a patient?', 'Block release over the wrong-day reminder?'],
    fix: ['Keep the phone column in the day list', 'Show slot times in 24-hour clock'],
    ev: ['Screenshot of slot list', 'Rendered DOM of slot picker', 'am/pm in 4 of 4 rows'],
    grill: 'Reminder drawer for tomorrow’s bookings', terms: [['Slot', 'jadwal', 'One bookable time with one doctor.'], ['No-show', 'tidak hadir', 'A booked patient who did not come.'], ['Visit', 'kunjungan', 'One patient seen in one slot.'], ['Reminder', 'pengingat', 'A message sent before the visit.']], adr: 'Reminder time is set per clinic',
    words: { title: 'Pelita clinic words', desc: 'Our own wording for bookings: slot, visit, no-show, in English and Bahasa.' },
  }),
  'rawa-warehouse': stageData({
    person: 'Dimas (sample)', day: '17 Nov', spec: 'r11', build: 'build 0256', branch: 'inc-2-cycle-counts', screen: 'Count sheet',
    reader: ['Stock controller', ['Warehouse lead', 'Purchasing', 'Finance']], appetite: ['3 weeks, one small team', ['1 week', '6 weeks']],
    rule: { qt: 'When does a bin need a recount?', dec: 'Difference over 2% of system stock', alts: ['Over 1%', 'Over 5%', 'Set per item class'], short: '2%', why: 'Why did we pick 2%?', area: 'Supervisor sign-off' },
    open: { qt: 'Who signs off a recount at night?', name: 'Night sign-off' },
    nobasis: 'Recount sheets print automatically',
    reqs: [['R-STK-014', 'Ask for a recount over 2% difference'], ['R-STK-012', 'Count by bin, one line per item'], ['R-STK-015', 'Export the count sheet'], ['R-STK-017', 'Supervisor signs off each recount'], ['R-STK-019', 'Empty state when every bin matches']],
    unmet: 'AC-015.1 failed: CSV drops the bin column',
    std: ['Quantities shown with thousands separators', 'System column shows 3400', 'Quantities without separators'],
    api: {
      topic: 'recount requests', entity: 'RecountRequest', change: '5% → 2%',
      paths: ['/warehouses/{id}/recounts', '/recounts/{id}/sign-off', '/bins/{id}/lines'],
      fields: [['id', 'uuid'], ['bin', 'A-01 … C-40'], ['diff_pct', 'decimal(5,2)'], ['counted_by', 'user id'], ['rule_rev', 'spec revision, e.g. r11'], ['signed_by', 'user id, nullable']],
      checks: ['Recount asked for A-04 at −4.3%', 'Threshold read from accepted spec r11', 'No recount for C-11 at +0.3%'],
      desc: 'Read-only endpoints for the count sheet and recount drawer, plus one sign-off action. The threshold comes from the accepted spec revision, never from the client.',
    },
    risk: { auth: 'Sign-off route has no role check in the contract.', undo: 'Recounts are read-only; a sign-off can be undone.', external: ['ok', 'Nothing is sent to the ERP.'], money: 'A missed recount could hide 18 bags of cement short on A-04.' },
    decide: ['Who may sign off a recount?', 'Block release over the missed A-04 recount?'],
    fix: ['Keep the bin column in the CSV', 'Show quantities with separators'],
    ev: ['Screenshot of System column', 'Rendered DOM of count sheet', 'No separator in 4 of 4 rows'],
    grill: 'Recount drawer for bins more than 2% off', terms: [['Bin', 'rak', 'One shelf place that holds one item.'], ['Cycle count', 'hitung berkala', 'Counting part of the stock each week.'], ['Recount', 'hitung ulang', 'A second count when the first is off.'], ['Diff', 'selisih', 'Counted minus system stock for a bin.']], adr: 'Recount threshold is set per item class',
    words: { title: 'Rawa stock words', desc: 'Our own wording for stock counts: bin, cycle count, recount, in English and Bahasa.' },
  }),
  'tembaga-quote': stageData({
    person: 'Rina (sample)', day: '14 Nov', spec: 'r3', build: 'build 0012', branch: 'inc-1-price-lists', screen: 'Line items',
    reader: ['Sales engineer', ['Sales manager', 'Estimator', 'Customer']], appetite: ['2 weeks, one small team', ['1 week', '4 weeks']],
    rule: { qt: 'When is a quote line too cheap?', dec: 'Margin below 10% of the quoted price', alts: ['Below 5%', 'Below 15%', 'Set per product group'], short: '10%', why: 'Why did we pick 10%?', area: 'Discount approval' },
    open: { qt: 'Which price list wins when two overlap?', name: 'Price list order' },
    nobasis: 'Quotes over IDR 1,000 m need a director',
    reqs: [['R-QTE-005', 'Warn below a 10% margin'], ['R-QTE-003', 'Price each line from the current list'], ['R-QTE-006', 'Export the quote as PDF'], ['R-QTE-007', 'Manager approves any discount over 5%'], ['R-QTE-009', 'Empty state when every line clears the floor']],
    unmet: 'AC-006.1 failed: PDF drops the unit column',
    std: ['Money shown in IDR with separators', 'Quoted column shows 462000000', 'Amounts without separators'],
    api: {
      topic: 'margin warnings', entity: 'MarginWarning', change: '5% → 10%',
      paths: ['/quotes/{id}/margin-warnings', '/discounts/{id}/approve', '/price-lists/{id}/items'],
      fields: [['id', 'uuid'], ['quote_line', 'QL-001 …'], ['margin_pct', 'decimal(5,2)'], ['price_list', 'PL-01 … PL-03'], ['rule_rev', 'spec revision, e.g. r3'], ['approved_by', 'user id, nullable']],
      checks: ['Warning raised for Panel MCC-02 at 6%', 'Margin floor read from accepted spec r3', 'No warning for Busbar at 18%'],
      desc: 'Read-only endpoints for the line items and discount drawer, plus one approve action. The margin floor comes from the accepted spec revision, never from the client.',
    },
    risk: { auth: 'Approve route has no role check in the contract.', undo: 'Warnings are read-only; an approval can be undone.', external: ['warn', 'A sent quote reaches the customer.'], money: 'A missed warning could send Panel MCC-02 at a 6% margin.' },
    decide: ['Who may approve a discount?', 'Block release over the missed MCC-02 warning?'],
    fix: ['Keep the unit column in the PDF', 'Show money in IDR with separators'],
    ev: ['Screenshot of Quoted column', 'Rendered DOM of line items', 'No separator in 4 of 4 rows'],
    grill: 'Discount drawer for lines under a 10% margin', terms: [['Margin', 'marjin', 'Quoted price minus cost, over quoted price.'], ['Price list', 'daftar harga', 'The supplier prices valid for a period.'], ['Discount', 'potongan', 'Money off the list price on one line.'], ['Quote line', 'baris penawaran', 'One item with its quantity and price.']], adr: 'Margin floor is set per product group',
    words: { title: 'Tembaga quote words', desc: 'Our own wording for quotes: list price, margin, discount, in English and Bahasa.' },
  }),
  'sagu-field': stageData({
    person: 'Ayu (sample)', day: '11 Nov', spec: 'r1', build: 'build 0003', branch: 'inc-1-offline-forms', screen: 'Checklist form',
    reader: ['Field inspector', ['Site supervisor', 'HSE lead', 'Client']], appetite: ['3 weeks, one small team', ['2 weeks', '6 weeks']],
    rule: { qt: 'When does a saved form sync?', dec: 'As soon as the phone has a signal', alts: ['Every hour', 'At the end of the shift', 'Only on Wi-Fi'], short: 'sync on signal', why: 'Why did we pick sync on signal?', area: 'Photo per failed item' },
    open: { qt: 'How long may a form stay unsynced?', name: 'Unsynced limit' },
    nobasis: 'Failed items notify the site supervisor',
    reqs: [['R-FLD-002', 'Sync when the phone is back online'], ['R-FLD-001', 'Fill a checklist with no signal'], ['R-FLD-003', 'Export a finished form as PDF'], ['R-FLD-004', 'One photo per failed item'], ['R-FLD-006', 'Empty state when everything is synced']],
    unmet: 'AC-003.1 failed: PDF drops the photo links',
    std: ['Large touch targets on the phone', 'Checkbox is 28 px', 'Checkboxes smaller than 44 px'],
    api: {
      topic: 'form sync', entity: 'FormSync', change: 'end of shift → on signal',
      paths: ['/sites/{id}/forms', '/forms/{id}/sync', '/checklists/{id}/items'],
      fields: [['id', 'uuid'], ['form_id', 'FM-0001 …'], ['saved_at', 'datetime, phone local'], ['synced_at', 'datetime, nullable'], ['rule_rev', 'spec revision, e.g. r1'], ['device', 'phone id']],
      checks: ['Form syncs within a minute of signal', 'Sync rule read from spec r1', 'No sync for a form still in draft'],
      desc: 'Read-only endpoints for the checklist form and sync drawer, plus one sync action. The sync rule comes from the spec revision, never from the client.',
    },
    risk: { auth: 'Sync route has no device check in the contract.', undo: 'A synced form can be reopened as a draft.', external: ['ok', 'Nothing is sent to the client.'], money: 'A lost Tank 2 form could repeat a day of inspection.' },
    decide: ['Which devices may sync forms?', 'Block release over the lost Tank 2 form?'],
    fix: ['Keep photo links in the PDF', 'Make checkboxes 44 px'],
    ev: ['Screenshot of checklist on a phone', 'Rendered DOM of checklist', '28 px in 24 of 24 items'],
    grill: 'Sync drawer for forms saved offline', terms: [['Checklist', 'daftar periksa', 'The items an inspector checks at one place.'], ['Sync', 'sinkron', 'Sending a saved form when there is a signal.'], ['Finding', 'temuan', 'A failed item with its photo.'], ['Site', 'lokasi', 'One place inspectors visit.']], adr: 'Sync rule is set per site',
    words: { title: 'Sagu field words', desc: 'Our own wording for inspections: checklist, finding, sync, in English and Bahasa.' },
  }),
};
for (const [id, extra] of Object.entries(STAGES_OF)) Object.assign(DEMO_PROJECTS[id], extra);

// ---- Every sub-view (13 Dec 2026, item 92 follow-up): pitch, tickets, spec depth, records, export, delivery views,
// canvas step, design system, usage and the inbox draw Meranti Yard's datasets in shapes that each demo shares. A
// demo's `vocab` names its own words for each Meranti word; the app maps every Meranti string of a sub-view through it
// (apps/web/src/shell/demo-words.ts), so the shapes stay the same and no Meranti artifact shows in a demo. Longest
// words win; a capitalised Meranti word takes the capitalised demo word; `units` are the four rows that stand in for
// packages P-01 to P-04.
function vocab(v) {
  return {
    id: v.id, name: v.name, prefix: v.prefix, build: v.build, branch: v.branch, entity: v.entity, page: v.page, units: v.units,
    words: v.words,
  };
}
const VOCAB_OF = {
  'kenari-fleet': vocab({
    id: 'kenari-fleet', name: 'Kenari Fleet', prefix: 'R-FLT', build: 'build 0108', branch: 'inc-1-timeline', entity: 'BerthClash', page: 'VoyageTimeline',
    units: [['KF-01', 'Kenari Satu'], ['KF-02', 'Kenari Dua'], ['KF-03', 'Supply Lima'], ['KF-04', 'Tug Tiga']],
    words: [
      ['cost variance dashboard', 'voyage slip board'], ['variance table', 'voyage timeline'], ['cost lines', 'voyages'], ['cost line', 'voyage'],
      ['variances', 'slips'], ['variance', 'slip'], ['budgets', 'plans'], ['budget', 'plan'], ['forecasts', 'ETAs'], ['forecasting', 'tracking'], ['forecast', 'ETA'],
      ['packages', 'vessels'], ['package', 'vessel'], ['alerts', 'clashes'], ['alert', 'clash'], ['overruns', 'delays'], ['overrun', 'delay'],
      ['EAC', 'ETA'], ['spend', 'sailing days'], ['yard', 'fleet'], ['cost words', 'fleet words'],
    ],
  }),
  'bakau-permits': vocab({
    id: 'bakau-permits', name: 'Bakau Permits', prefix: 'R-PRM', build: 'build 0377', branch: 'inc-3-reminders', entity: 'PermitReminder', page: 'ExpiryTable',
    units: [['BP-07', 'Hot work'], ['BP-12', 'Crane lift'], ['BP-15', 'Discharge'], ['BP-21', 'Night work']],
    words: [
      ['cost variance dashboard', 'permit expiry register'], ['variance table', 'expiry table'], ['cost lines', 'conditions'], ['cost line', 'condition'],
      ['variances', 'expiries'], ['variance', 'expiry'], ['budgets', 'terms'], ['budget', 'term'], ['forecasts', 'renewals'], ['forecasting', 'tracking'], ['forecast', 'renewal'],
      ['packages', 'permits'], ['package', 'permit'], ['alerts', 'reminders'], ['alert', 'reminder'], ['overruns', 'lapses'], ['overrun', 'lapse'],
      ['EAC', 'due date'], ['spend', 'fees'], ['yard', 'site'], ['cost words', 'permit words'],
    ],
  }),
  'pelita-clinic': vocab({
    id: 'pelita-clinic', name: 'Pelita Clinic', prefix: 'R-BKG', build: 'build 0041', branch: 'inc-1-slots', entity: 'BookingReminder', page: 'SlotPicker',
    units: [['DR-01', 'dr. Sari'], ['DR-02', 'dr. Budi'], ['DR-03', 'dr. Wulan'], ['NS-01', 'Vaccines']],
    words: [
      ['cost variance dashboard', 'clinic booking board'], ['variance table', 'slot picker'], ['cost lines', 'slots'], ['cost line', 'slot'],
      ['variances', 'fill rates'], ['variance', 'fill rate'], ['budgets', 'capacities'], ['budget', 'capacity'], ['forecasts', 'bookings'], ['forecasting', 'booking'], ['forecast', 'booking'],
      ['packages', 'doctors'], ['package', 'doctor'], ['alerts', 'reminders'], ['alert', 'reminder'], ['overruns', 'no-shows'], ['overrun', 'no-show'],
      ['EAC', 'fill rate'], ['spend', 'visits'], ['yard', 'clinic'], ['cost words', 'clinic words'],
    ],
  }),
  'rawa-warehouse': vocab({
    id: 'rawa-warehouse', name: 'Rawa Warehouse', prefix: 'R-STK', build: 'build 0256', branch: 'inc-2-cycle-counts', entity: 'RecountRequest', page: 'CountSheet',
    units: [['A-04', 'Cement 50 kg'], ['A-07', 'Rebar 12 mm'], ['B-02', 'Paint 20 L'], ['C-11', 'Bolts M16']],
    words: [
      ['cost variance dashboard', 'stock count board'], ['variance table', 'count sheet'], ['cost lines', 'item lines'], ['cost line', 'item line'],
      ['variances', 'differences'], ['variance', 'difference'], ['budgets', 'system counts'], ['budget', 'system count'], ['forecasts', 'counts'], ['forecasting', 'counting'], ['forecast', 'count'],
      ['packages', 'bins'], ['package', 'bin'], ['alerts', 'recounts'], ['alert', 'recount'], ['overruns', 'shortfalls'], ['overrun', 'shortfall'],
      ['EAC', 'stock value'], ['spend', 'stock'], ['yard', 'warehouse'], ['cost words', 'stock words'],
    ],
  }),
  'tembaga-quote': vocab({
    id: 'tembaga-quote', name: 'Tembaga Quote', prefix: 'R-QTE', build: 'build 0012', branch: 'inc-1-price-lists', entity: 'MarginWarning', page: 'LineItems',
    units: [['QL-01', 'Cable 4×95 mm²'], ['QL-02', 'Busbar 1,200 A'], ['QL-03', 'Panel MCC-02'], ['QL-04', 'Cable tray 300']],
    words: [
      ['cost variance dashboard', 'quote margin board'], ['variance table', 'line items'], ['cost lines', 'price lines'], ['cost line', 'price line'],
      ['variances', 'margins'], ['variance', 'margin'], ['budgets', 'list prices'], ['budget', 'list price'], ['forecasts', 'quoted prices'], ['forecasting', 'quoting'], ['forecast', 'quoted price'],
      ['packages', 'quote lines'], ['package', 'quote line'], ['alerts', 'warnings'], ['alert', 'warning'], ['overruns', 'discounts'], ['overrun', 'discount'],
      ['EAC', 'quoted total'], ['spend', 'value'], ['yard', 'sales desk'], ['cost words', 'quote words'],
    ],
  }),
  'sagu-field': vocab({
    id: 'sagu-field', name: 'Sagu Field Notes', prefix: 'R-FLD', build: 'build 0003', branch: 'inc-1-offline-forms', entity: 'FormSync', page: 'ChecklistForm',
    units: [['SU-02', 'Tank 2'], ['SU-01', 'Pump 1'], ['SS-01', 'Jetty'], ['SS-02', 'Gate']],
    words: [
      ['cost variance dashboard', 'field inspection board'], ['variance table', 'checklist form'], ['cost lines', 'check items'], ['cost line', 'check item'],
      ['variances', 'open items'], ['variance', 'open item'], ['budgets', 'checklists'], ['budget', 'checklist'], ['forecasts', 'findings'], ['forecasting', 'checking'], ['forecast', 'finding'],
      ['packages', 'sites'], ['package', 'site'], ['alerts', 'flags'], ['alert', 'flag'], ['overruns', 'misses'], ['overrun', 'miss'],
      ['EAC', 'completion'], ['spend', 'time on site'], ['yard', 'field'], ['cost words', 'field words'],
    ],
  }),
};
// The Design stage's own board, frames and reference name the same tabs inside every Design panel.
for (const [id, v] of Object.entries(VOCAB_OF)) {
  const d = DEMO_PROJECTS[id].design;
  DEMO_PROJECTS[id].vocab = { ...v, board: d.board, frames: [d.frames.f01.name, d.frames.f03.name, d.frames.f04.name], ref: d.frames.ref.id + ' ' + d.frames.ref.name };
}

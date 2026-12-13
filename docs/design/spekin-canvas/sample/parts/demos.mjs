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

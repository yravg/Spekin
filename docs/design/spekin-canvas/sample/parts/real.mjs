// Real projects (S60 to S63): one sample for the boards (boards-real.mjs) and the app. Fictional Meranti Yard only.
// Stage maps are [tone, text] per stage id; ST() in the board and stagesFrom() in the app apply them over STAGES.
export const REAL_CONTRACTS = [
    ['C-01', 'Variance list renders every cost package', 'Met', 'ok', 3, '9c41e07 · 12 Dec, 16:40 · 4.1 s'],
    ['C-02', 'Filters keep their state after reload', 'Met', 'ok', 2, '9c41e07 · 12 Dec, 16:40 · 2.7 s'],
    ['C-03', 'Package detail opens from a row', 'Met', 'ok', 2, '9c41e07 · 12 Dec, 16:40 · 3.0 s'],
    ['C-04', 'Alert banner shows above a 3% overrun', 'Failing', 'bad', 3, '4f2a91c · 13 Dec, 09:58 · 5.6 s'],
    ['C-05', 'Export button downloads the filtered rows', 'Stale', 'warn', 2, 'contract changed after its last run'],
  ];
export const REAL_RELEASES = [['v1.2', '11 Dec 2026 · a1b2c3d', 'Variance alerts at 3%; export of filtered rows'], ['v1.1', '2 Dec 2026 · 77e0b15', 'Package detail panel'], ['v1.0', '24 Nov 2026 · 0c9d3aa', 'First release: variance list and filters']];
export const REAL_SPEC = [['1', 'Problem and users', 'Project controls lead reads it first; cost engineers update it weekly.'], ['2', 'Open questions', 'OQ-01: who signs off a package over 3%?'], ['3', 'Variance alerts', 'R-DASH-014: flag a package whose cost runs over 3% of its budget.'], ['4', 'Export', 'Only the filtered rows; CSV and XLSX.']];
export const REAL_TICKETS = [['T-07', 'Alert banner at 3%', 'In progress', 'warn'], ['T-08', 'Export filtered rows', 'In review', 'acc'], ['T-05', 'Package detail panel', 'Done', 'ok'], ['T-06', 'Filters keep state', 'Done', 'ok'], ['T-09', 'Sign-off over 3%', 'To do', 'mute']];
export const REAL_EXPORT = [['spec.md', 'r3 · accepted', true], ['decisions.md', 'r2 · accepted', true], ['pitch.md', 'r1 · accepted', true], ['prd.md', 'r1 · accepted', true], ['F-03 Alert banner', 'draft · not accepted', false]];
/** [e-mail, role, last sign-in, tone, status, access]; access is item 92's scope: full, or samples (read-only sample projects). */
export const REAL_PEOPLE = [['You (owner)', 'owner', 'This computer · now', 'ok', 'Owner', 'full'], ['rina@meranti.example', 'member', 'iPhone · 12 Dec, 21:04', 'ok', 'Active', 'full'], ['budi@meranti.example', 'member', 'never signed in', 'mute', 'Code not used yet', 'full'], ['tono@meranti.example', 'member', 'locked 15 min · 5 wrong codes', 'warn', 'Locked', 'full'], ['sari@meranti.example', 'member', 'paused by you, 10 Dec', 'mute', 'Paused', 'full']];
/** Item 92: the person the owner adds as "Samples only" in the S62 samples state. */
export const REAL_SAMPLES_PERSON = 'review@meranti.example';
export const REAL_ANSWERS = [['Q-01', 'Who reads the dashboard first?', 'The project controls lead', 'D-001'], ['Q-02', 'How often is cost updated?', 'Weekly, Monday', 'D-002'], ['Q-03', 'When is a package flagged?', 'Over 3% of its budget', 'D-003'], ['Q-04', 'Who signs off an overrun?', 'Skipped', 'OQ-01']];
export const REAL_IDEA = 'A cost variance dashboard for the yard’s project controls team';
export const REAL_PRD = [['1', 'Problem', 'Cost overruns on yard packages are found a month late, in the closing report.'], ['2', 'Users', 'Project controls lead (reads first, D-001); cost engineers (update weekly, D-002).'], ['3', 'Goals and success', 'A package over 3% of budget is flagged within a week (D-003).'], ['4', 'Scope', 'Variance list, package detail, alerts, export of filtered rows (D-005).'], ['5', 'Open questions', 'OQ-01: who signs off an overrun?']];
export const REAL_LATER = { frontend: ['ring', 'Not started'], backend: ['ring', 'Not started'], integration: ['ring', 'Not started'], testing: ['ring', 'Not started'], deploy: ['ring', 'Not started'] };
export const REAL_STAGES_BUILD = {
    planning: ['ok', 'Ready · PRD r1'], spec: ['ok', 'Accepted r3'], design: ['ok', '2 frames accepted'],
    frontend: ['half', '3 of 5 contracts met'], backend: ['half', '2 of 4 met'], integration: ['ring', 'Not started · no contracts'],
    testing: ['warn', '1 check failing'], deploy: ['ring', 'No release yet'],
  };
export const REAL_STAGES_LIVE = {
    planning: ['ok', 'Ready · PRD r1'], spec: ['ok', 'Accepted r3'], design: ['ok', '2 frames accepted'],
    frontend: ['ok', '5 of 5 met'], backend: ['ok', '4 of 4 met'], integration: ['ok', '2 of 2 met'],
    testing: ['ok', 'All checks pass'], deploy: ['ok', 'v1.2 · site up'],
  };
export const REAL_STAGES_PLAN0 = { ...REAL_LATER, planning: ['half', 'Interview · 0 of 12'], spec: ['ring', 'Waits on the PRD'], design: ['ring', 'Not started'] };
export const REAL_STAGES_PLAN5 = { ...REAL_LATER, planning: ['half', 'Interview · 5 of 12'], spec: ['ring', 'Waits on the PRD'], design: ['ring', 'Not started'] };
export const REAL_STAGES_PLANP = { ...REAL_LATER, planning: ['half', 'PRD r1 to accept'], spec: ['ring', 'Waits on the PRD'], design: ['ring', 'Not started'] };
export const REAL_STAGES_PLANA = { ...REAL_LATER, planning: ['ok', 'Ready · PRD r1'], spec: ['half', 'Draft from PRD r1'], design: ['ring', 'Not started'] };
export const REAL_TICKET_DETAILS = {
  'T-07': { what: 'Show a banner on a package whose cost runs over 3% of its budget.', acceptance: [['ok', 'Hidden at 2.9%'], ['bad', 'Shown at 3.1%'], ['ok', 'Threshold read from spec r3']], contract: 'C-04 · 1 check failing' },
  'T-08': { what: 'Export only the rows the filters show, as CSV and XLSX.', acceptance: [['ok', 'CSV has the filtered rows'], ['half', 'XLSX keeps the number formats']], contract: 'C-05 · evidence stale' },
  'T-05': { what: 'Open a package from its row, with its cost lines.', acceptance: [['ok', 'Opens from a row'], ['ok', 'Shows the cost lines']], contract: 'C-03 · met' },
  'T-06': { what: 'Filters keep their state after a reload.', acceptance: [['ok', 'Filters survive a reload']], contract: 'C-02 · met' },
  'T-09': { what: 'Ask who signs off a package over 3%.', acceptance: [['ring', 'Waits on OQ-01']], contract: 'No contract yet' },
};
export const REAL_EXPORT_READY = { file: 'spekin-export-meranti-yard-r3.zip', files: 4, size: '38 KB' };

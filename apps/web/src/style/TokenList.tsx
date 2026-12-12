import type { DesignTokenView, DraftChoice, TokenState } from '@spekin/contracts';

// The tokens of a DESIGN.md as rows (cards OD-A5, OD-A10). A model wrote the values: a swatch is
// drawn only for a plain colour, so no value can load an address or run anything. A person's choice
// about one token stays in the draft (board S30, D-S30-1).

const COLOR = /^(#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|rgba|hsl|hsla|oklab|oklch)\([0-9.,%\s/-]+\))$/i;
export const swatchOf = (value: string) => (COLOR.test(value.trim()) ? value.trim() : null);

// The state pills of the S30 board.
const STATE: Record<TokenState, ['inf' | 'ok' | 'bad', string]> = {
  inferred: ['inf', 'Inferred'],
  accepted: ['ok', 'Accepted'],
  conflict: ['bad', 'Conflict'],
};

const GROUPS: [string, string][] = [
  ['color', 'Colours'],
  ['font', 'Type'],
  ['space', 'Spacing'],
  ['radius', 'Radii'],
];
const groupOf = (name: string) => GROUPS.find(([start]) => name === start || name.startsWith(start + '.') || name.startsWith(start + '-'))?.[1] ?? 'Other';

/** What a person can decide about the tokens of the draft. `revision` is the accepted one, 0 for none. */
export interface TokenChoices {
  disabled: boolean;
  revision: number;
  run: (name: string, choice: DraftChoice) => void;
}

/** What the draft says about a token beside its state. */
function note({ state, accepted_value, choice }: DesignTokenView, revision: number | undefined) {
  if (choice === 'dismiss') return 'confirmed' + (revision ? ' r' + revision : '') + ' kept';
  if (choice === 'accept') return 'in the draft' + (accepted_value ? ' · replaces ' + accepted_value : '');
  return state === 'conflict' && accepted_value ? 'accepted: ' + accepted_value : null;
}

const ONLY_DRAFT = 'no revision, and nothing is in the spec until you accept the whole draft';

function Choices({ view, choices }: { view: DesignTokenView; choices: TokenChoices }) {
  const { token, state, accepted_value, choice } = view;
  const conflict = state === 'conflict' || !!accepted_value;
  const button = (label: string, name: string, does: string, picked: DraftChoice, ink = false) => (
    <button
      type="button"
      className={'sp-btn sm ' + (ink ? 'ink' : 'ghost')}
      disabled={choices.disabled}
      aria-label={name}
      data-does={does}
      data-feature={conflict ? 'F187' : 'F186'}
      onClick={() => choices.run(token.name, picked)}
    >
      {label}
    </button>
  );
  const keep = () =>
    button(
      'Keep confirmed · recommended',
      'Keep confirmed ' + token.name,
      'Keeps the confirmed value' + (choices.revision ? ' (r' + choices.revision + ')' : '') + ' and dismisses the inferred one',
      'dismiss',
      state === 'conflict',
    );
  const dismiss = () => button('Dismiss', 'Dismiss ' + token.name, 'Dismisses this inferred token; a later reference may infer it again', 'dismiss');
  if (state === 'inferred') {
    return (
      <>
        {button('Accept to draft', 'Accept ' + token.name + ' to draft', 'Adds this token to the style draft only: ' + ONLY_DRAFT, 'accept', true)}
        {dismiss()}
      </>
    );
  }
  if (state === 'conflict') {
    return (
      <>
        {keep()}
        {button('Propose the inferred one', 'Propose the inferred one for ' + token.name, 'Changes the confirmed value to the inferred one in the draft only: ' + ONLY_DRAFT, 'accept')}
      </>
    );
  }
  // Accepted into the draft and not yet in a revision: it can still be taken back.
  if (choice === 'accept') return accepted_value ? keep() : dismiss();
  return null;
}

export function TokenList({ tokens, revision, choices }: { tokens: DesignTokenView[]; revision?: number; choices?: TokenChoices }) {
  const groups = [...GROUPS.map(([, title]) => title), 'Other'];
  return (
    <>
      {groups.map((group) => {
        const rows = tokens.filter((t) => groupOf(t.token.name) === group);
        if (!rows.length) return null;
        return (
          <div key={group} className="ap-live-tokengroup" data-feature="F185">
            <h3>{group}</h3>
            {rows.map((view) => {
              const { token, state } = view;
              const swatch = swatchOf(token.value);
              const [tone, label] = STATE[state];
              const said = note(view, revision);
              const offered = choices && (state !== 'accepted' || view.choice === 'accept');
              return (
                <div key={token.name} className="ap-live-token" data-token={token.name} data-state={state}>
                  {swatch ? <span className="sw" aria-hidden="true" style={{ background: swatch }} /> : <span />}
                  <span className="nm">
                    <b>{token.name}</b>
                    <small>{[token.usage, token.source].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="vl">
                    <code>{token.value}</code>
                    {said ? <small>{said}</small> : null}
                  </span>
                  <span className={'pill ' + tone}>{label}</span>
                  {offered ? (
                    <span className="act">
                      <Choices view={view} choices={choices} />
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

const WORDS: Record<TokenState, string> = { inferred: 'Inferred', accepted: 'Accepted', conflict: 'Conflict' };
/** The first cell of a table row, as a token name. */
const firstCell = (line: string) => line.trim().replace(/^\|/, '').split('|', 1)[0]!.trim().replace(/`/g, '');
const closed = (line: string) => (line.trimEnd().endsWith('|') ? line.trimEnd() : line.trimEnd() + ' |');

/** DESIGN.md with each token table's state beside its rows, so the Markdown view is the same draft. */
export function withStates(markdown: string, tokens: DesignTokenView[]): string {
  const states = new Map(tokens.map((t) => [t.token.name, t.state === 'conflict' ? 'Conflict, inferred ' + t.token.value : WORDS[t.state]]));
  const lines = markdown.split(/\r?\n/);
  let fenced = false;
  for (let at = 0; at < lines.length; at += 1) {
    const bare = lines[at]!.trimStart();
    if (bare.startsWith('```') || bare.startsWith('~~~')) fenced = !fenced;
    if (fenced || !bare.startsWith('|')) continue;
    let end = at + 1;
    while (lines[end]?.trimStart().startsWith('|')) end += 1;
    const separator = lines[at + 1]?.trim() ?? '';
    if (/^[|\s:-]+$/.test(separator) && separator.includes('-') && lines.slice(at + 2, end).some((line) => states.has(firstCell(line)))) {
      lines[at] = closed(lines[at]!) + ' State |';
      lines[at + 1] = closed(lines[at + 1]!) + '---|';
      for (let row = at + 2; row < end; row += 1) lines[row] = closed(lines[row]!) + ' ' + (states.get(firstCell(lines[row]!)) ?? '') + ' |';
    }
    at = end - 1;
  }
  return lines.join('\n');
}

/** DESIGN.md without its front matter, which is for programs. */
export const designBody = (markdown: string) => markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
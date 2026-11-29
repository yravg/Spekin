import type { DesignTokenView, TokenState } from '@spekin/contracts';

// The tokens of a DESIGN.md as rows (card OD-A5). A model wrote the values: a swatch is drawn only
// for a plain colour, so no value can load an address or run anything.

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

export function TokenList({ tokens, accept }: { tokens: DesignTokenView[]; accept?: { disabled: boolean; revision: number; run: (name: string) => void } }) {
  const groups = [...GROUPS.map(([, title]) => title), 'Other'];
  return (
    <>
      {groups.map((group) => {
        const rows = tokens.filter((t) => groupOf(t.token.name) === group);
        if (!rows.length) return null;
        return (
          <div key={group} className="ap-live-tokengroup" data-feature="F185">
            <h3>{group}</h3>
            {rows.map(({ token, state, accepted_value }) => {
              const swatch = swatchOf(token.value);
              const [tone, label] = STATE[state];
              return (
                <div key={token.name} className="ap-live-token" data-token={token.name} data-state={state}>
                  {swatch ? <span className="sw" aria-hidden="true" style={{ background: swatch }} /> : <span />}
                  <span className="nm">
                    <b>{token.name}</b>
                    <small>{[token.usage, token.source].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="vl">
                    <code>{token.value}</code>
                    {accepted_value ? <small>accepted: {accepted_value}</small> : null}
                  </span>
                  <span className={'pill ' + tone}>{label}</span>
                  {accept && state !== 'accepted' ? (
                    <button
                      type="button"
                      className="sp-btn ghost sm"
                      disabled={accept.disabled}
                      aria-label={'Accept ' + token.name}
                      data-does={'Accepts ' + token.name + ' as shown into the design system and records it as r' + accept.revision}
                      data-feature="F186"
                      onClick={() => accept.run(token.name)}
                    >
                      Accept
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

/** DESIGN.md without its front matter, which is for programs. */
export const designBody = (markdown: string) => markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');

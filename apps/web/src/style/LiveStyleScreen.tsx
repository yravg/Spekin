import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { referenceSrc, type LiveReferences } from '../intake/live-references';
import { Markdown } from '../planning/Markdown';
import { LiveRunChat } from '../shell/LiveChatParts';
import { designPath } from '../shell/designPath';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { isDraftAccepted, type LiveStyle, type StyleState } from './live-style';
import { isStylePrompt } from './style-prompts';
import { designBody, TokenList } from './TokenList';

// S30 Style review of a real project (card OD-A5): the DESIGN.md a style run wrote, its tokens with
// their states, and a person's Accept of one token or of the whole draft. Sample mode never draws
// this.

type Tab = 'Tokens' | 'DESIGN.md';

export function styleStatus(state: Pick<StyleState, 'draft' | 'view'>): ['mute' | 'warn' | 'ok', string] {
  const n = state.view?.accepted?.n;
  if (n) return isDraftAccepted(state) ? ['ok', 'Accepted r' + n] : ['warn', 'Draft changed since r' + n];
  return state.draft ? ['warn', 'Draft'] : ['mute', 'Not written'];
}

export function LiveStyleScreen({
  project,
  chat,
  references,
  style,
  banner,
}: {
  project: LiveProject;
  chat: LiveChat;
  references: LiveReferences;
  style: LiveStyle;
  banner?: ReactNode;
}) {
  const state = useSyncExternalStore(style.subscribe, style.state, style.state);
  const talk = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const kept = useSyncExternalStore(references.subscribe, references.state, references.state);
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('Tokens');
  useEffect(() => {
    void style.load();
    void references.load();
  }, [style, references]);

  const paths = kept.list.map((r) => r.path);
  const ready = state.at === 'ready';
  const busy = state.running || talk.run !== null;
  const view = state.view;
  const text = state.draft?.text ?? view?.accepted?.content;
  const revision = (view?.accepted?.n ?? 0) + 1;
  const locked = !ready || busy || state.accepting !== null;
  const [tone, words] = styleStatus(state);
  const count = (s: string) => view?.tokens.filter((t) => t.state === s).length ?? 0;
  const agent = talk.run?.agentName ?? 'The agent';
  const learn = () => void style.learn(paths);
  const addReferences = () => navigate(designPath(project.id, 'references'));

  return (
    <>
      <LiveRunChat
        chat={chat}
        projectId={project.id}
        title="Style chat"
        sub={busy ? 'Working' : words}
        placeholder={state.draft ? 'Ask for a change to the style…' : 'Describe the style you want…'}
        intro="Learn style: your own agent reads the references and writes DESIGN.md as a draft. Nothing is accepted until you accept it."
        disabled={!ready}
        onSubmit={(asked) => style.change(asked, paths)}
        onResend={(asked) => void chat.send(asked, isStylePrompt(asked) ? { attachments: paths } : {})}
      />
      <section className="sp-main" aria-label="Work area" data-screen="S30">
        {banner}
        {ready && state.readProblem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>The style could not be read.</b> {state.readProblem} The screen shows what was read last.
            </p>
          </div>
        ) : null}
        {state.problem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>Not accepted.</b> {state.problem} Read the draft again, then accept it.
            </p>
          </div>
        ) : null}
        <div className="sp-tool">
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>Style</b>
          </span>
          <Pill tone={tone} label={words} />
          <span className="sp-fill" />
          <span className="ap-live-seg" role="group" aria-label="Style view">
            {(['Tokens', 'DESIGN.md'] as Tab[]).map((t) => (
              <button key={t} type="button" className="sp-btn plain sm" aria-pressed={tab === t} data-does={'Shows the ' + (t === 'Tokens' ? 'tokens with their states' : 'DESIGN.md text')} data-feature="F188" onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </span>
          <button
            type="button"
            className="sp-btn ghost sm"
            disabled={locked || !paths.length}
            data-does="Runs your agent on the references; it rewrites DESIGN.md as a draft"
            data-feature="F183"
            onClick={learn}
          >
            {state.draft ? 'Learn again' : 'Learn style'}
          </button>
          {state.draft && !isDraftAccepted(state) ? (
            <button
              type="button"
              className="sp-btn ink sm"
              disabled={locked}
              data-does={'Accepts the whole DESIGN.md exactly as shown and records it as r' + revision}
              data-feature="F186"
              onClick={() => void style.accept()}
            >
              {view?.accepted ? 'Accept as r' + revision : 'Accept draft'}
            </button>
          ) : null}
        </div>
        <div className="sp-work">
          <div className="sp-doc ap-live-doc">
            {state.at === 'loading' ? (
              <p className="ap-live-wait" role="status">
                Reading the style…
              </p>
            ) : state.at === 'failed' ? (
              <>
                <p role="alert">The style of this project could not be read: {state.failure} Check that npm run app is still running.</p>
                <div className="ap-live-actions">
                  <Btn label="Try again" cls="ink" does="Reads the style again" feature="F183" onClick={() => void style.load()} />
                </div>
              </>
            ) : (
              <>
                {busy ? (
                  <p className="ap-live-state" role="status">
                    {state.running ? agent + ' is reading the references. DESIGN.md appears here when it is written.' : agent + ' is working.'} Accept is possible when the run has ended.
                  </p>
                ) : null}
                {text === undefined ? (
                  <>
                    <h2>Style</h2>
                    <p>
                      <b>No style yet.</b> Your agent reads the reference images and writes DESIGN.md: colours, type, spacing and radii, each as Inferred until you accept it.
                    </p>
                    <div className="ap-live-actions">
                      {paths.length ? (
                        <button type="button" className="sp-btn ink" disabled={locked} data-does="Runs your agent on the references; it writes DESIGN.md as a draft" data-feature="F183" onClick={learn}>
                          Learn style from {paths.length + (paths.length === 1 ? ' reference' : ' references')}
                        </button>
                      ) : (
                        <Btn label="Add references" cls="ink" icon="image" does="Opens References to add images" feature="F143" onClick={addReferences} />
                      )}
                    </div>
                  </>
                ) : tab === 'Tokens' ? (
                  <>
                    <p className="meta" data-feature="F185">
                      {count('inferred')} Inferred · {count('accepted')} Accepted · {count('conflict')} Conflict
                    </p>
                    {view?.tokens.length ? (
                      <TokenList tokens={view.tokens} {...(state.draft ? { accept: { disabled: locked, revision, run: (name: string) => void style.accept(name) } } : {})} />
                    ) : (
                      <p>DESIGN.md has no token table. Read it on the DESIGN.md tab, or learn the style again.</p>
                    )}
                  </>
                ) : (
                  <>
                    <div className="meta">
                      <Pill tone={tone} label={words} />
                      <span>{state.draft ? 'DESIGN.md in the project folder' : 'The accepted DESIGN.md'}</span>
                    </div>
                    <Markdown text={designBody(text)} />
                  </>
                )}
              </>
            )}
          </div>
          <aside className="int-pan ap-live-side" aria-label="References" data-feature="F193">
            <div className="ph">
              <div className="a">
                <b>References</b>
                <Pill tone="mute" label={String(paths.length)} />
              </div>
            </div>
            <div className="int-pb ap-live-pb">
              {kept.list.map((r) => (
                <div className="int-file ap-live-upload" key={r.path}>
                  <span className="th">
                    <img src={referenceSrc(project.id, r.path)} alt="" />
                  </span>
                  <span className="nm">{r.path.slice(r.path.lastIndexOf('/') + 1)}</span>
                </div>
              ))}
              {kept.at === 'failed' ? <p role="alert">The references could not be read: {kept.failure}</p> : null}
              <Btn label="Manage references" sm does="Opens References to add images" feature="F143" onClick={addReferences} />
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}

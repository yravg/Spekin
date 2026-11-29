import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { DesignTokenView } from '@spekin/contracts';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { Markdown } from '../planning/Markdown';
import { LiveRunChat } from '../shell/LiveChatParts';
import { designPath } from '../shell/designPath';
import { isDraftAccepted, type LiveStyle } from '../style/live-style';
import { designBody, TokenList } from '../style/TokenList';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';

// S14 Design system of a real project (card OD-A5): the accepted DESIGN.md, which design runs
// follow, or the draft marked as a draft. Reading only: accepting is on S30. Sample mode never
// draws this.

/** The tokens of the accepted revision, with the values it holds. */
const acceptedTokens = (tokens: DesignTokenView[]): DesignTokenView[] =>
  tokens
    .filter((t) => t.state !== 'inferred')
    .map((t) => ({ token: { ...t.token, value: t.accepted_value ?? t.token.value }, state: 'accepted', accepted_value: null }));

export function LiveDesignSystemScreen({ project, chat, style, banner }: { project: LiveProject; chat: LiveChat; style: LiveStyle; banner?: ReactNode }) {
  const state = useSyncExternalStore(style.subscribe, style.state, style.state);
  const navigate = useNavigate();
  useEffect(() => {
    void style.load();
  }, [style]);

  const accepted = state.view?.accepted ?? null;
  const draft = state.draft;
  const differs = !!accepted && !isDraftAccepted(state);
  const review = () => navigate(designPath(project.id, 'style'));
  const sub = accepted ? 'Accepted r' + accepted.n : draft ? 'Draft' : 'Not written';

  return (
    <>
      <LiveRunChat
        chat={chat}
        projectId={project.id}
        title="Design chat"
        sub={sub}
        placeholder="Describe a screen to design…"
        intro="Design runs are given the accepted DESIGN.md, so new pages follow it."
        onSubmit={(text) => chat.send(text)}
        onResend={(text) => void chat.send(text)}
      />
      <section className="sp-main" aria-label="Work area" data-screen="S14">
        {banner}
        {state.at === 'ready' && state.readProblem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>The design system could not be read.</b> {state.readProblem} The screen shows what was read last.
            </p>
          </div>
        ) : null}
        <div className="sp-tool">
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>Design system</b>
          </span>
          <span className="sp-fill" />
          {draft && (differs || !accepted) ? <Btn label="Review the draft" sm cls="ink" does="Opens Style, where a person accepts the draft or single tokens" feature="F459" onClick={review} /> : null}
        </div>
        <div className="sp-work">
          <div className="sp-doc ap-live-doc" data-feature="F459">
            {state.at === 'loading' ? (
              <p className="ap-live-wait" role="status">
                Reading the design system…
              </p>
            ) : state.at === 'failed' ? (
              <>
                <p role="alert">The design system of this project could not be read: {state.failure} Check that npm run app is still running.</p>
                <div className="ap-live-actions">
                  <Btn label="Try again" cls="ink" does="Reads the design system again" feature="F459" onClick={() => void style.load()} />
                </div>
              </>
            ) : accepted ? (
              <>
                <div className="meta" data-design="accepted">
                  <Pill tone="ok" label={'Accepted r' + accepted.n} />
                  <span>DESIGN.md</span>
                </div>
                <p>Design runs follow r{accepted.n}.</p>
                {differs ? <p className="ap-live-state">The draft differs from r{accepted.n}. It changes nothing until you accept it.</p> : null}
                <TokenList tokens={acceptedTokens(state.view!.tokens)} />
                <Markdown text={designBody(accepted.content)} />
              </>
            ) : draft ? (
              <>
                <div className="meta" data-design="draft">
                  <Pill tone="warn" label="Draft — not accepted" />
                  <span>DESIGN.md</span>
                </div>
                <p>Design runs do not follow a draft.</p>
                <TokenList tokens={state.view?.tokens ?? []} />
                <Markdown text={designBody(draft.text)} />
              </>
            ) : (
              <>
                <h2>Design system</h2>
                <p>
                  <b>No design system yet.</b> Add reference images, learn the style, and accept it. Design runs then follow it.
                </p>
                <div className="ap-live-actions">
                  <Btn label="Add references" cls="ink" icon="image" does="Opens References to add images" feature="F143" onClick={() => navigate(designPath(project.id, 'references'))} />
                  <Btn label="Go to Style" does="Opens Style, where DESIGN.md is learned and accepted" feature="F459" onClick={review} />
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

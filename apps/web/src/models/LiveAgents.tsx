import { useCallback, useEffect, useRef, useState } from 'react';
import { DESIGN_RUN_ESTIMATE, NOT_LOCAL_AGENTS } from '../data/chat';
import { OdError, odClient, type AgentInfo, type OdClient } from '../data/od';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';

// S36 Local CLI in live mode (cards OD-A1 and OD-A3): the agents the engine really detects on this
// computer, and the one the next design run uses. Same card and row classes as the drawn "Agents on
// this computer" card (F296). The choice is saved in the engine's settings, as OpenDesign does.

type State =
  | { at: 'loading' }
  | { at: 'ready'; agents: AgentInfo[]; engine: string }
  | { at: 'failed'; title: string; detail: string };

function failed(error: unknown): State {
  const down = error instanceof OdError && error.kind === 'down';
  return {
    at: 'failed',
    title: down ? 'The engine is not answering' : 'The engine could not list the agents',
    detail: error instanceof Error ? error.message : String(error),
  };
}

const SIGN_IN = { ok: 'Signed in', missing: 'Needs a sign-in', unknown: 'Sign-in not checked' } as const;

function AgentRow({ agent, picked, onPick }: { agent: AgentInfo; picked: boolean; onPick: () => void }) {
  const dot = !agent.available ? 'ring' : agent.authStatus === 'ok' ? 'ok' : agent.authStatus === 'missing' ? 'warn' : 'half';
  const about = !agent.available
    ? 'Not found on this computer'
    : SIGN_IN[agent.authStatus ?? 'unknown'] + (agent.path ? ' · ' + agent.path : '');
  const blocked = !agent.available || agent.authStatus === 'missing';
  const does = !agent.available
    ? agent.name + ' is not found on this computer, so it cannot be used'
    : blocked
      ? agent.name + ' needs a sign-in first, so it cannot be used yet'
      : 'Uses ' + agent.name + ' for new runs on this computer; its own plan bills';
  return (
    <div className="mod-ag" role="listitem" data-agent={agent.id} data-found={agent.available ? 'yes' : 'no'}>
      <button
        type="button"
        role="radio"
        aria-checked={picked}
        className={'mod-agr mod-live' + (agent.available ? '' : ' off')}
        disabled={blocked}
        data-does={does}
        data-feature="F296"
        onClick={onPick}
      >
        <span className={'mod-rad' + (picked ? ' on' : '')} aria-hidden="true" />
        <span className="nm">
          <span className="mod-cut" title={agent.version ?? undefined}>
            {agent.name}
            {agent.available && agent.version ? <code>{agent.version}</code> : null}
          </span>
          <small>
            <span className={'dot ' + dot} aria-hidden="true" />
            <span className="mod-cut" title={about}>
              {about}
            </span>
          </small>
        </span>
      </button>
      <span className="ac">{picked ? <Pill tone="acc" label="In use" /> : null}</span>
    </div>
  );
}

export function LiveAgentsCard({
  client = odClient,
  choices = odRunClient,
  onChosen,
}: {
  client?: OdClient;
  choices?: Pick<OdRunClient, 'agentChoice' | 'chooseAgent'>;
  onChosen?: () => void;
}) {
  const [state, setState] = useState<State>({ at: 'loading' });
  // Claude is used until the user picks another (card OD-A3).
  const [choice, setChoice] = useState<string | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    choices.agentChoice().then(
      (saved) => current && setChoice(saved),
      // The card already says when the engine does not answer; claude stays the choice shown.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [choices]);
  const pick = (id: string) => {
    setChoiceError(null);
    choices.chooseAgent(id).then(
      () => {
        setChoice(id);
        onChosen?.();
      },
      (error: unknown) => setChoiceError(error instanceof Error ? error.message : String(error)),
    );
  };
  const used = choice && !NOT_LOCAL_AGENTS.has(choice) ? choice : 'claude';
  // Only the newest scan may draw: an older, slower answer is dropped.
  const scan = useRef(0);

  const read = useCallback(() => {
    const mine = ++scan.current;
    setState({ at: 'loading' });
    Promise.all([client.health(), client.agents()]).then(
      ([health, agents]) => {
        if (mine !== scan.current) return;
        const local = agents.filter((a) => !NOT_LOCAL_AGENTS.has(a.id));
        // Found agents first; the engine's order otherwise.
        local.sort((a, b) => Number(b.available) - Number(a.available));
        setState({ at: 'ready', agents: local, engine: health.version ?? 'unknown version' });
      },
      (error: unknown) => {
        if (mine === scan.current) setState(failed(error));
      },
    );
  }, [client]);

  useEffect(() => {
    read();
    return () => {
      scan.current += 1;
    };
  }, [read]);

  const found = state.at === 'ready' ? state.agents.filter((a) => a.available).length : 0;
  return (
    <div className="mod-r mod-card" data-feature="F296" data-live={state.at} aria-busy={state.at === 'loading'}>
      <div className="mod-h">
        Agents on this computer
        <em>
          {state.at === 'ready' ? found + ' of ' + state.agents.length + ' found' : null}
          <Btn label="Scan again" sm does="Asks the engine to look again for installed agents and their sign-in state" feature="F296" onClick={read} />
        </em>
      </div>
      {state.at === 'loading' ? (
        <p className="mod-p" role="status">
          Looking for agents on this computer…
        </p>
      ) : state.at === 'failed' ? (
        <div className="mod-sec" role="alert">
          <Icon name="shield" size={15} />
          <span>
            <b>{state.title}.</b> No agent can be listed. Check that <span className="mod-mono">npm run app</span> is still running, then scan again.
            <br />
            <span className="mod-mono">{state.detail}</span>
          </span>
        </div>
      ) : (
        <>
          {found === 0 ? (
            <p className="mod-p">
              <b>No agent found.</b> Install a command-line agent, for example Claude Code, then scan again.
            </p>
          ) : null}
          <div className="mod-ags" role="list" aria-label="Agents">
            {state.agents.map((agent) => (
              <AgentRow key={agent.id} agent={agent} picked={agent.available && agent.id === used} onPick={() => pick(agent.id)} />
            ))}
          </div>
          {choiceError ? (
            <p className="mod-p" role="alert">
              <b>The choice of agent was not saved.</b> {choiceError}
            </p>
          ) : null}
          <p className="mod-p">Detected by the Spekin engine {state.engine}, running on this computer.</p>
        </>
      )}
    </div>
  );
}

/** The side column in live mode: what a run through a local agent costs, and what the ledger records. */
export function LiveCliUsageCard({ used = 0 }: { used?: number }) {
  return (
    <div className="mod-r mod-card" data-feature="F299">
      <div className="mod-h">Local CLI</div>
      <p className="mod-p">
        <b>{used ? used.toLocaleString('en-US') + ' credits recorded in this project.' : 'No local runs recorded yet.'}</b> Your own agent&apos;s plan bills each run. Spekin also
        records it in this project&apos;s ledger: it holds up to {DESIGN_RUN_ESTIMATE.reserve} credits, then settles at one credit per 1,000 tokens the run reports.
      </p>
    </div>
  );
}

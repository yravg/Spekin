import { useCallback, useEffect, useRef, useState } from 'react';
import { OdError, odClient, type AgentInfo, type OdClient } from '../data/od';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';

// S36 Local CLI in live mode (card OD-A1): the agents the engine really detects on this computer.
// Same card and row classes as the drawn "Agents on this computer" card (F296). Choosing an agent
// for a run is not here yet, so the rows are facts, not controls.

// Entries of the engine's list that are not a command-line agent on this computer: OpenDesign's
// hosted service, and its own bring-your-own-key mode (Spekin has its Hosted and API sources).
const NOT_LOCAL = new Set(['amr', 'byok-opencode']);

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

function AgentRow({ agent }: { agent: AgentInfo }) {
  const dot = !agent.available ? 'ring' : agent.authStatus === 'ok' ? 'ok' : agent.authStatus === 'missing' ? 'warn' : 'half';
  const about = !agent.available
    ? 'Not found on this computer'
    : SIGN_IN[agent.authStatus ?? 'unknown'] + (agent.path ? ' · ' + agent.path : '');
  return (
    <div className="mod-ag" role="listitem" data-agent={agent.id} data-found={agent.available ? 'yes' : 'no'}>
      <div className={'mod-agr mod-live' + (agent.available ? '' : ' off')}>
        <span className={'dot ' + dot} aria-hidden="true" />
        <span className="nm">
          <span className="mod-cut" title={agent.version ?? undefined}>
            {agent.name}
            {agent.available && agent.version ? <code>{agent.version}</code> : null}
          </span>
          <small>
            <span className="mod-cut" title={about}>
              {about}
            </span>
          </small>
        </span>
      </div>
    </div>
  );
}

export function LiveAgentsCard({ client = odClient }: { client?: OdClient }) {
  const [state, setState] = useState<State>({ at: 'loading' });
  // Only the newest scan may draw: an older, slower answer is dropped.
  const scan = useRef(0);

  const read = useCallback(() => {
    const mine = ++scan.current;
    setState({ at: 'loading' });
    Promise.all([client.health(), client.agents()]).then(
      ([health, agents]) => {
        if (mine !== scan.current) return;
        const local = agents.filter((a) => !NOT_LOCAL.has(a.id));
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
              <AgentRow key={agent.id} agent={agent} />
            ))}
          </div>
          <p className="mod-p">Detected by the Spekin engine {state.engine}, running on this computer.</p>
        </>
      )}
    </div>
  );
}

/** The side column in live mode: nothing has run through a local agent yet. */
export function LiveCliUsageCard() {
  return (
    <div className="mod-r mod-card" data-feature="F299">
      <div className="mod-h">Local CLI</div>
      <p className="mod-p">
        <b>No local runs recorded yet.</b> Runs through your own agent are billed by that agent&apos;s plan and use no Spekin credits.
      </p>
    </div>
  );
}

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { BreakdownView, Contract, Ticket, TicketLane } from '@spekin/contracts';
import { acceptBreakdown, fetchBreakdown, fetchContracts, proposeBreakdown } from '../data/api';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { LiveRunChat } from '../shell/LiveChatParts';
import { StageHost } from '../stage-layout/StageHost';
import { SkeletonLines } from '../stages/RealStageViews';
import { Btn } from '../ui/Button';
import { Pill } from '../ui/Pill';

// 03 Ticket breakdown for real projects (/planning?artifact=tickets; F746 to F749).
// Purely deterministic: shows the proposal derived from the accepted spec, lets the
// user accept it once, and then links each accepted ticket to the contract it produced.

const LANE_LABEL: Record<TicketLane, string> = {
  design: 'Design',
  frontend: 'Frontend',
  backend: 'Backend',
  integration: 'Integration',
  testing: 'Testing',
};

const LANE_STAGE: Record<TicketLane, string> = {
  design: 'frontend',
  frontend: 'frontend',
  backend: 'backend',
  integration: 'integration',
  testing: 'testing',
};

function formatAcceptedAt(ts: number | bigint): string {
  const n = Number(ts);
  if (!n) return 'just now';
  try {
    return new Date(n * 1000).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(ts);
  }
}

export function LiveBreakdownScreen({
  project,
  chat,
  banner,
  specAcceptedRevision,
  onStagesChanged,
}: {
  project: LiveProject;
  chat: LiveChat;
  banner?: ReactNode;
  specAcceptedRevision?: number | null;
  onStagesChanged?: () => void;
}) {
  const navigate = useNavigate();
  const base = '/p/' + encodeURIComponent(project.id) + '/';

  const [view, setView] = useState<BreakdownView | null>(null);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let bd = await fetchBreakdown(project.id);
      if (!bd.proposal && specAcceptedRevision) {
        bd = await proposeBreakdown(project.id);
      }
      setView(bd);
      const cr = await fetchContracts(project.id);
      setContracts(cr?.contracts ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [project.id, specAcceptedRevision]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePropose = async () => {
    setBusy(true);
    setError(null);
    try {
      const bd = await proposeBreakdown(project.id);
      setView(bd);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async () => {
    const rev = view?.proposal?.revision;
    setBusy(true);
    setError(null);
    try {
      const bd = await acceptBreakdown(project.id, rev !== undefined ? { revision: rev } : {});
      setView(bd);
      const cr = await fetchContracts(project.id);
      setContracts(cr?.contracts ?? []);
      onStagesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const proposal = view?.proposal ?? null;
  const accepted = view?.accepted ?? null;
  const acceptedTickets = view?.tickets ?? [];
  const isCurrentAccepted = Boolean(
    accepted && (!proposal || proposal.revision === accepted.revision),
  );
  const tickets: Ticket[] = isCurrentAccepted
    ? acceptedTickets
    : (proposal?.tickets ?? acceptedTickets);
  const specRev = isCurrentAccepted
    ? accepted?.spec_revision
    : (proposal?.spec_revision ?? accepted?.spec_revision ?? specAcceptedRevision ?? null);

  const contractForTicket = (ticketId: string): Contract | undefined =>
    contracts.find((c) => c.ticket_id === ticketId);

  const chatIntro = isCurrentAccepted && accepted
    ? `Ticket breakdown r${accepted.revision} is accepted (${acceptedTickets.length} tickets). Each ticket produced a contract in stages 04 to 07.`
    : proposal
      ? `Review the ${proposal.tickets.length} proposed tickets from spec r${proposal.spec_revision}, then accept the breakdown to create their contracts.`
      : 'Accept a specification in 02 Specification before proposing a ticket breakdown.';

  return (
    <>
      <LiveRunChat
        scope="planning"
        chat={chat}
        projectId={project.id}
        title="Planning chat"
        sub={accepted ? `breakdown r${accepted.revision} accepted` : 'ticket breakdown'}
        placeholder="Ask about the ticket breakdown or acceptance criteria…"
        intro={chatIntro}
        disabled={busy}
        onSubmit={(text) => chat.send(text)}
        onResend={(text) => void chat.send(text)}
      />
      <StageHost label="Ticket breakdown" primary={{ label: 'Tickets', icon: 'grid', feature: 'F746' }}>
        {banner}
        <div className="rea" data-feature="F746">
          <div className="rea-h">
            <div className="rea-ht">
              <h2>Ticket breakdown</h2>
              <p>
                {specRev ? `from spec r${specRev}` : 'No accepted spec yet'}
                {' · '}
                {tickets.length} {tickets.length === 1 ? 'ticket' : 'tickets'}
                {isCurrentAccepted && accepted
                  ? ` · r${accepted.revision} accepted ${formatAcceptedAt(accepted.accepted_at)}`
                  : proposal
                    ? ` · proposal r${proposal.revision}`
                    : ''}
              </p>
            </div>
            <div className="rea-acts">
              {isCurrentAccepted ? (
                <Btn
                  label="Open 04 Frontend contracts"
                  cls="ink"
                  icon="check"
                  does="Opens 04 Frontend to inspect and run the contracts produced by the accepted tickets"
                  feature="F749"
                  onClick={() => navigate(base + 'frontend')}
                />
              ) : proposal ? (
                <Btn
                  label={busy ? 'Accepting…' : 'Accept the breakdown'}
                  cls="ink"
                  icon="check"
                  does="Accepts this breakdown proposal, saves the tickets, and derives one contract per ticket"
                  feature="F748"
                  onClick={() => void handleAccept()}
                />
              ) : null}
              {specAcceptedRevision ? (
                <Btn
                  label={busy ? 'Rebuilding…' : 'Rebuild proposal'}
                  does="Rebuilds the deterministic ticket proposal from the accepted specification"
                  feature="F747"
                  onClick={() => void handlePropose()}
                />
              ) : null}
              <Btn
                label="Back to Planning"
                cls="plain"
                does="Returns to 01 Planning and the hand-off flow"
                feature="F746"
                onClick={() => navigate(base + 'planning')}
              />
            </div>
          </div>

          {error ? (
            <div className="rea-scard" role="alert" data-feature="F746">
              <span className="rea-sk">Error</span>
              <h3>Could not update the ticket breakdown</h3>
              <p>{error}</p>
            </div>
          ) : null}

          {loading ? (
            <div className="rea-scard" aria-busy="true" data-feature="F746">
              <span className="rea-sk">Loading</span>
              <h3>Loading ticket breakdown…</h3>
              <SkeletonLines />
            </div>
          ) : !specAcceptedRevision && tickets.length === 0 ? (
            <div className="rea-scard" data-feature="F746">
              <span className="rea-sk">Waiting for specification</span>
              <h3>No ticket breakdown yet</h3>
              <p>
                Accept a specification in 02 Specification first. Spekin then proposes one ticket per requirement with
                acceptance criteria before any ticket exists.
              </p>
              <div className="rea-acts">
                <Btn
                  label="Open 02 Specification"
                  cls="ink"
                  does="Opens 02 Specification to review and accept the spec"
                  feature="F746"
                  onClick={() => navigate(base + 'spec')}
                />
              </div>
            </div>
          ) : (
            <div className="rea-prd" data-feature="F746">
              <div className="rea-prdh">
                <b>{isCurrentAccepted ? 'Accepted tickets' : 'Proposed tickets'}</b>
                <Pill
                  tone={isCurrentAccepted ? 'ok' : 'warn'}
                  label={
                    isCurrentAccepted && accepted
                      ? `r${accepted.revision} · accepted`
                      : `r${proposal?.revision ?? 1} · to accept`
                  }
                />
                <span>
                  {isCurrentAccepted && accepted
                    ? `Accepted ${formatAcceptedAt(accepted.accepted_at)} · ${contracts.length} ${contracts.length === 1 ? 'contract' : 'contracts'} in 04 to 07`
                    : 'No ticket exists until you accept this proposal.'}
                </span>
              </div>

              {tickets.map((t) => {
                const contract = isCurrentAccepted ? contractForTicket(t.id) : undefined;
                const stagePath = LANE_STAGE[t.lane];
                return (
                  <section className="rea-psec" key={t.id} data-ticket-id={t.id} data-feature="F749">
                    <h4>
                      <i>{t.id}</i>
                      {t.title}
                    </h4>
                    <p>
                      <Pill tone="mute" label={t.requirement} />{' '}
                      <Pill tone="acc" label={LANE_LABEL[t.lane]} />{' '}
                      <Pill tone="mute" label={`P${t.priority}`} />
                      {t.depends_on.length > 0 ? ` · depends on ${t.depends_on.join(', ')}` : ''}
                    </p>
                    <ul className="rea-checks">
                      {t.acceptance.map((criterion, idx) => (
                        <li key={idx}>
                          <span className={'dot ' + (isCurrentAccepted ? 'ok' : 'ring')} />
                          <span>{criterion}</span>
                        </li>
                      ))}
                    </ul>
                    {contract ? (
                      <p className="rea-fine">
                        Contract <b>{contract.id}</b> ({contract.checks.length}{' '}
                        {contract.checks.length === 1 ? 'check' : 'checks'}) ·{' '}
                        <button
                          type="button"
                          className="rea-link"
                          data-does={`Opens 04 Frontend contracts to inspect ${contract.id}`}
                          data-feature="F749"
                          onClick={() => navigate(base + 'frontend')}
                        >
                          Open 04 Frontend contracts
                        </button>
                        {stagePath !== 'frontend' ? (
                          <>
                            {' · '}
                            <button
                              type="button"
                              className="rea-link"
                              data-does={`Opens ${LANE_LABEL[t.lane]} stage for ${contract.id}`}
                              data-feature="F749"
                              onClick={() => navigate(base + stagePath)}
                            >
                              Open in {LANE_LABEL[t.lane]}
                            </button>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </StageHost>
    </>
  );
}

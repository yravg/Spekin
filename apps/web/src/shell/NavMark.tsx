import { SPEKIN_HOME } from '../home-path';
import { useInRouterContext, useNavigate } from 'react-router';
import { IconBtn } from '../ui/Button';

type NavMarkProps = { feature: string; touch?: boolean };

// Mirrors kit.mjs navMark(f): Home (the Spekin mark opens Projects) and Back, on every header that shows the mark.
// `touch` is the T01 tablet and phone size (44 px targets).
export function NavMark(props: NavMarkProps) {
  const inRouter = useInRouterContext();
  return inRouter ? <RoutedNavMark {...props} /> : <NavMarkView {...props} />;
}

function RoutedNavMark(props: NavMarkProps) {
  const navigate = useNavigate();
  return (
    <NavMarkView
      {...props}
      onHome={() => navigate(SPEKIN_HOME)}
      // A first visit has nothing to go back to inside Spekin, so Back goes to Projects home.
      onBack={() => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(SPEKIN_HOME))}
    />
  );
}

function NavMarkView(props: NavMarkProps & { onHome?: () => void; onBack?: () => void }) {
  const { feature, touch, onHome, onBack } = props;
  return (
    <div className={'sp-nav' + (touch ? ' mod-nav' : '')} data-feature={feature}>
      <a
        className="sp-mark"
        href={SPEKIN_HOME}
        aria-label="Spekin home: all projects"
        data-does="Goes to Projects home; your work keeps its saved state"
        data-feature={feature}
        onClick={(e) => {
          if (!onHome) return;
          e.preventDefault();
          onHome();
        }}
      >
        S
      </a>
      <IconBtn
        icon="back"
        label="Back"
        sm={!touch}
        size={touch ? 20 : 16}
        does="Goes back to the previous screen in this tab; drafts stay saved"
        feature={feature}
        onClick={() => (onBack ? onBack() : window.history.back())}
      />
    </div>
  );
}

import { useInRouterContext, useNavigate } from 'react-router';
import { IconBtn } from '../ui/Button';

// Mirrors kit.mjs navMark(f): Home (the Spekin mark opens Projects) and Back, on every header that shows the mark.
export function NavMark({ feature }: { feature: string }) {
  const inRouter = useInRouterContext();
  return inRouter ? <RoutedNavMark feature={feature} /> : <NavMarkView feature={feature} />;
}

function RoutedNavMark({ feature }: { feature: string }) {
  const navigate = useNavigate();
  return (
    <NavMarkView
      feature={feature}
      onHome={() => navigate('/')}
      // A first visit has nothing to go back to inside Spekin, so Back goes to Projects home.
      onBack={() => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/'))}
    />
  );
}

function NavMarkView(props: { feature: string; onHome?: () => void; onBack?: () => void }) {
  const { feature, onHome, onBack } = props;
  return (
    <div className="sp-nav" data-feature={feature}>
      <a
        className="sp-mark"
        href="/"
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
        sm
        does="Goes back to the previous screen in this tab; drafts stay saved"
        feature={feature}
        onClick={() => (onBack ? onBack() : window.history.back())}
      />
    </div>
  );
}

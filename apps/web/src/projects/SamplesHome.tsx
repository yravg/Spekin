import { useNavigate } from 'react-router';
import { SignOutButton } from '../auth/SignOutButton';
import { sampleData } from '../data/source';
import { IntakeIcon } from './IntakeIcon';
import { ProjectCard } from './ProjectsHome';

// S77 Samples-only Home (13 Dec 2026, item 92 follow-up). Board: docs/design/spekin-canvas/project/S77-samples-home.dc.html.
// A person whose access is Samples only lands here: the Demo projects strip and nothing else. It names and counts no
// real project, has no composer, New project, Link a folder or card menu, and reads nothing from the server.
export function SamplesHome() {
  const navigate = useNavigate();
  return (
    <div className="ap-root" data-screen="S77">
      <div className="int-app">
        <header className="sp-top">
          <span className="sp-mark" aria-hidden="true">
            S
          </span>
          <span className="int-crumb">Demo projects</span>
          <span className="sp-fill" />
          <SignOutButton showEmail />
        </header>
        <div className="int-body">
          <nav className="int-rail" aria-label="Spekin" data-feature="F713">
            <button type="button" className="int-nav" aria-current="page" data-does="Opens Home: the demo projects" data-feature="F713">
              <IntakeIcon name="home" size={16} />
              Home
            </button>
            <p className="int-rempty">Samples only. You can open the demo projects; nothing you do is saved.</p>
          </nav>
          <section className="int-main" aria-label="Home">
            <div className="int-strip" data-demos="" data-feature="F714">
              <div className="int-sh">
                <b>Demo projects</b>
              </div>
              <div className="int-grid">
                {sampleData.INTAKE_PROJECTS.map((p) => (
                  <ProjectCard key={p.id} project={p} onOpen={() => navigate('/p/' + encodeURIComponent(p.id) + '/design')} onRestore={() => undefined} />
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

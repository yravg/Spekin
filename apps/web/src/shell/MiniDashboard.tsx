import { useDemoDesign } from './demo-design';

const CHART_BARS = [38, 52, 46, 60, 72, 58, 80, 66, 90, 74, 62, 84];

// Mirrors kit.mjs mini(...). Miniature cost-variance dashboard rendered inside canvas frames.
export function MiniDashboard(props: {
  title?: string;
  kpi?: boolean;
  chart?: boolean;
  table?: boolean;
  rows?: number;
  drawer?: boolean;
  h?: number;
}) {
  const { title = 'Variance', kpi = true, chart = false, table = true, rows = 4, drawer = false, h } = props;
  // Meranti Yard's figures, or a demo card's own inside its Design stage (demo-design.tsx).
  const { unit, cols, kpis, rows: lines, drawer: alerts } = useDemoDesign().mini;
  return (
    <div className="mini" style={{ height: h ? h + 'px' : '100%', position: 'relative' }}>
      <div className="mt">
        <i />
        {title}
        <span>{unit}</span>
      </div>
      <div className="mb">
        {kpi ? (
          <div className="kp">
            {kpis.map(([l, v, c]) => (
              <div key={l}>
                <span>{l}</span>
                <b className={c}>{v}</b>
              </div>
            ))}
          </div>
        ) : null}
        {chart ? (
          <div className="ch">
            {CHART_BARS.map((v, i) => (
              <u key={i} style={{ height: v + '%' }} className={i === 8 ? 'hi' : undefined} />
            ))}
          </div>
        ) : null}
        {table ? (
          <div className="tb">
            <div>
              <span>{cols[0]}</span>
              <span>{cols[1]}</span>
              <span>{cols[2]}</span>
              <span>{cols[3]}</span>
            </div>
            {lines.slice(0, rows).map(([n, b, f, v, s]) => (
              <div key={n}>
                <span>{n}</span>
                <em>{b}</em>
                <em>{f}</em>
                <span className={'p ' + (s === 'ok' ? 'ok' : '')}>{v}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {drawer ? (
        <div className="dr">
          <b className="h">{alerts.title}</b>
          {alerts.items.map(([b, s]) => (
            <div className="it" key={b}>
              <b>{b}</b>
              <span>{s}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

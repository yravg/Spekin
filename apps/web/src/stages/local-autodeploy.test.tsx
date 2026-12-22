// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleLinkedProject } from '../data/linked-project';
import { LinkedProjectScreen } from '../linked/LinkedProjectScreen';
import { LocalAutodeployCard, sampleAutodeployClient, type AutodeployClient } from './LocalAutodeployCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
  }
  if (host) host.remove();
});

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

describe('Stage 08 Deployment (S72) LocalAutodeployCard', () => {
  it('shows allocated port, health, launchd status, one-click deploy, log tail and stop', async () => {
    const client = sampleAutodeployClient(false);
    const deploySpy = vi.spyOn(client, 'deploy');
    const stopSpy = vi.spyOn(client, 'stop');
    const onDeployed = vi.fn();

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root.render(
        <LocalAutodeployCard
          linkId="padelkita"
          projectName="PadelKita"
          client={client}
          onDeployed={onDeployed}
        />,
      );
    });
    await flush();

    expect(host.textContent).toContain('Local app runner');
    expect(host.textContent).toContain('Stopped · :5300');
    expect(host.textContent).toContain('127.0.0.1:5300');
    expect(host.textContent).toContain('Offline');
    expect(host.textContent).toContain('d96ff30');

    // Enable 5-min auto-watch and click Deploy locally
    const watchBox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => {
      watchBox.click();
    });
    const deployBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Deploy locally'),
    )!;
    expect(deployBtn).toBeTruthy();
    await act(async () => {
      deployBtn.click();
    });
    await flush();

    expect(deploySpy).toHaveBeenCalledWith('padelkita', { watch: true, allowDirty: false });
    expect(onDeployed).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Running · :5300 · HTTP 200');
    expect(host.textContent).toContain('Healthy (HTTP 200)');
    expect(host.textContent).toContain('Loaded');
    expect(host.textContent).toContain('Latest deploy log:');
    expect(host.textContent).toContain('watch=5m');

    // Expand View logs
    const logsBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'View logs')!;
    await act(async () => {
      logsBtn.click();
    });
    await flush();
    expect(host.querySelector('[role="region"][aria-label="Deploy logs"]')?.textContent).toContain(
      'deploy id=padelkita ref=d96ff30 port=5300 http=200 watch=5m',
    );

    // Stop service
    const stopBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Stop service')!;
    await act(async () => {
      stopBtn.click();
    });
    await flush();
    expect(stopSpy).toHaveBeenCalledWith('padelkita');
    expect(host.textContent).toContain('Stopped · :5300');
  });

  it('surfaces dirty-tree or build refusal errors cleanly without crashing', async () => {
    const base = sampleAutodeployClient(false);
    const failingClient: AutodeployClient = {
      ...base,
      async deploy() {
        throw new Error('refused: ~/PadelKita has uncommitted tracked changes');
      },
    };

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<LocalAutodeployCard linkId="padelkita" client={failingClient} />);
    });
    await flush();

    const deployBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Deploy locally'),
    )!;
    await act(async () => {
      deployBtn.click();
    });
    await flush();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'refused: ~/PadelKita has uncommitted tracked changes',
    );
  });

  it('integrates inside LinkedProjectScreen 08 Deployment alongside Live site and Releases', async () => {
    const source = sampleLinkedProject();
    const auto = sampleAutodeployClient(true);

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/l/meranti-site?stage=deploy']}>
          <Routes>
            <Route
              path="/l/:link"
              element={<LinkedProjectScreen source={source} autodeploy={auto} />}
            />
          </Routes>
        </MemoryRouter>,
      );
    });
    await flush();

    expect(host.textContent).toContain('08 Deployment');
    expect(host.textContent).toContain('Local app runner');
    expect(host.textContent).toContain('Running · :5300 · HTTP 200');
    // Existing S59 summary .lp-kv cells stay untouched at 4
    expect(host.querySelectorAll('.lp-kv')).toHaveLength(4);
  });
});

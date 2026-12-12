// The recorders (fixture record, runs-record, prompt-golden, run-start-golden) use this: they re-record answers from an OpenDesign daemon checked out by hand at
// vendor/open-design (ADR 0010 removed it from npm run app). `gate` replays the recorded answers.
export function daemonEnv(base, cfg) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !/TELEMETRY/i.test(k)));
  return {
    ...env,
    OD_DATA_DIR: cfg.odDataDir,
    OD_PORT: String(cfg.odPort),
    OD_BIND_HOST: '127.0.0.1',
    OD_WEB_PORT: String(cfg.webPort),
    OPEN_DESIGN_VELA_TELEMETRY: '0',
    OD_NEXT_TASK_OBSERVABILITY_MODE: 'off',
  };
}

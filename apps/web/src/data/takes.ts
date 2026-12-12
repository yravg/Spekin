// Take files (S31, card OD-A4): `<name>.take-<batch>-<number>.html`, beside the page they are takes
// of, so the page's relative assets still work. A take is never a frame and is never accepted; the
// Rust server holds the same rule (spekin_core::frames::is_take_path).

const TAKE = /^(.*)\.take-([a-z0-9]+)-(\d+)(\.html?)$/i;

export const isTakePath = (path: string) => TAKE.test(path);

export interface TakeName {
  /** The page this is a take of. */
  base: string;
  /** The request that made it. */
  batch: string;
  n: number;
}

export function takeName(path: string): TakeName | null {
  const found = TAKE.exec(path);
  return found ? { base: found[1]! + found[4]!, batch: found[2]!, n: Number(found[3]) } : null;
}

/** The file take `n` of a request is written to. */
export function takePath(base: string, batch: string, n: number): string {
  const dot = base.lastIndexOf('.');
  return base.slice(0, dot) + '.take-' + batch + '-' + n + base.slice(dot);
}

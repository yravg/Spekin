import { describe, expect, it } from 'vitest';
import { openToAll } from './tailnet-gate';

describe('ENT-01 F752 share gate verification route', () => {
  it('allows unauthenticated read-only share verification path /api/share/<token> through openToAll', () => {
    const validToken = 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7dE9f';
    expect(openToAll(`/api/share/${validToken}`)).toBe(true);
    expect(openToAll('/api/projects/secret')).toBe(false);
    expect(openToAll('/api/share/short')).toBe(false);
  });
});

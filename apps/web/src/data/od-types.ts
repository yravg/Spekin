// Types of OpenDesign's daemon API, copied from nexu-io/open-design at commit 556ccc524a80
// (packages/contracts/src/api/registry.ts, version.ts and projects.ts).
//
// Copyright the OpenDesign authors. Licensed under the Apache License, Version 2.0; you may not use
// this file except in compliance with the License: http://www.apache.org/licenses/LICENSE-2.0
// Changed by Spekin: trimmed to the types and fields Spekin reads; comments rewritten.
//
// Copied rather than imported: the contracts live in the vendor/open-design submodule, which the
// gate and CI do not check out or build.

/** One agent CLI the daemon knows how to run, found on this computer or not. */
export interface AgentInfo {
  id: string;
  name: string;
  /** The command the daemon looks for. */
  bin: string;
  available: boolean;
  authStatus?: 'ok' | 'missing' | 'unknown';
  authMessage?: string;
  path?: string;
  version?: string | null;
  installUrl?: string;
  docsUrl?: string;
}

export interface AgentsResponse {
  agents: AgentInfo[];
}

export interface HealthResponse {
  ok: true;
  service?: 'daemon';
  version?: string;
}

export interface AppVersionInfo {
  version: string;
  channel: string;
  packaged: boolean;
  platform: string;
  arch: string;
}

export interface AppVersionResponse {
  version: AppVersionInfo;
}

/** One project of the engine. Times are milliseconds. */
export interface OdProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The request the project was opened with; Spekin stores the idea here. */
  pendingPrompt?: string;
}

export interface OdProjectsResponse {
  projects: OdProject[];
}

export interface OdProjectResponse {
  project: OdProject;
}

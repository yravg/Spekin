// Types of OpenDesign's daemon API, copied from nexu-io/open-design at commit 556ccc524a80
// (packages/contracts/src/api/registry.ts, version.ts, projects.ts, chat.ts, files.ts and
// src/sse/chat.ts).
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
export type OdRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

export interface OdConversation {
  id: string;
  projectId: string;
  title: string | null;
  createdAt: number;
  updatedAt: number;
}

/** One step of a reply as the daemon keeps it on the message. */
export interface OdStoredEvent {
  kind: string;
  /** `text` and `thinking`. */
  text?: string;
  /** `status`. */
  label?: string;
  detail?: string;
  /** `tool_use`. */
  name?: string;
  input?: unknown;
  /** `usage`: the run's totals. */
  inputTokens?: number;
  outputTokens?: number;
}

export interface OdMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  agentId?: string;
  runId?: string;
  runStatus?: OdRunStatus;
  events?: OdStoredEvent[];
  startedAt?: number;
  endedAt?: number;
}

/** `POST /api/runs`: the fields Spekin sends. */
export interface OdRunRequest {
  agentId: string;
  /** The conversation as one transcript: command-line agents take a single prompt. */
  message: string;
  currentPrompt: string;
  priorTranscript?: string;
  projectId: string;
  conversationId: string;
  userMessageId?: string;
  assistantMessageId?: string;
  clientRequestId?: string;
  sessionMode?: 'design';
  /** The caller's own instructions: the engine puts them in the run's system prompt. */
  systemPrompt?: string;
  /** Project-relative files the run is given. */
  attachments?: string[];
  /** Elements the person marked in a preview (OpenDesign's comments): the engine scopes the run to them. */
  commentAttachments?: OdCommentAttachment[];
}

/** One marked element, as OpenDesign's web app sends it (contracts ChatCommentAttachment). */
export interface OdCommentAttachment {
  id: string;
  order: number;
  filePath: string;
  elementId: string;
  /** A CSS path to the element. */
  selector: string;
  label: string;
  comment: string;
  currentText: string;
  pagePosition: { x: number; y: number; width: number; height: number };
  /** The element's opening tag. */
  htmlHint: string;
}

export interface OdRun {
  id: string;
  status: OdRunStatus;
  conversationId: string | null;
  assistantMessageId: string | null;
  createdAt?: number;
  error?: string | null;
  errorCode?: string | null;
  /** A task the daemon carries over several runs; `terminal` false means another run follows. */
  strategyTask?: OdStrategyTask;
}

export interface OdStrategyTask {
  terminal?: boolean;
  activeRunId?: string;
  nextRunId?: string;
}

export interface OdRunCreated {
  runId: string;
  conversationId?: string | null;
}

export interface OdFile {
  /** Project-relative path. */
  name: string;
  path?: string;
  type?: 'file' | 'dir';
  kind: string;
  size: number;
  /** Milliseconds. */
  mtime: number;
  /** The server infers a manifest for a plain page (`metadata.inferred`); its title is then only the file name. */
  artifactManifest?: { title?: string; metadata?: { inferred?: boolean } };
  /** The page's own `<title>`, decoded, on one line; only HTML files that have one (finding 9). */
  pageTitle?: string;
}

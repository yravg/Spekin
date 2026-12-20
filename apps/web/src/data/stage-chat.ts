// Real stage chat client: calls POST /api/chat/stage on the Rust server (local Claude CLI).
// Never simulates answers; throws the server's error message when unavailable.

export interface StageChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface StageChatRequest {
  projectId: string;
  projectName: string;
  stage: string;
  message: string;
  context: string[];
  history: StageChatTurn[];
  allowEdits: boolean;
}

export interface StageChatAnswer {
  reply: string;
  model: string;
  elapsedMs: number;
}

export async function sendStageChat(req: StageChatRequest, signal?: AbortSignal): Promise<StageChatAnswer> {
  const res = await fetch('/api/chat/stage', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      project_id: req.projectId,
      project_name: req.projectName,
      stage: req.stage,
      message: req.message,
      context: req.context,
      history: req.history,
      allow_edits: req.allowEdits,
    }),
    signal,
  });
  interface RawBody {
    reply?: string;
    model?: string;
    elapsed_ms?: number;
    message?: string;
    error?: string;
  }
  let body: RawBody | null = null;
  try {
    body = (await res.json()) as RawBody;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const detail = body?.message || body?.error || `Chat request failed (HTTP ${res.status})`;
    throw new Error(detail);
  }
  if (!body?.reply) {
    throw new Error('The server returned an empty chat reply.');
  }
  return {
    reply: body.reply,
    model: body.model || 'Claude',
    elapsedMs: typeof body.elapsed_ms === 'number' ? body.elapsed_ms : 0,
  };
}

export type IssueComment = { id: string; companyId: string; issueId: string; clientRequestId?: string;
  authorType: string; authorAgentId?: string; authorUserId?: string; body: string; createdByRunId?: string;
  origin?: string; deletedAt?: string };
type RunPresentationDecision = { schema: string; commentId?: string; commentAction: string };
async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, { signal, credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new Error(`Could not read the published reply (${res.status}). See the chat.`);
  return res.json();
}

type Run = { runId: string; status: string; agentId: string; contextIssueId: string;
  wakeCommentId?: string; contextCommentId?: string; wakeCommentIds?: string[]; firstTurnCommentIds?: string[] };
type RunDetail = { id: string; companyId: string; agentId: string; status: string; nextEventSeq: number;
  resultJson?: { presentationDecision?: RunPresentationDecision; truncationReason?: string } };
type RunEvent = { runId: string; agentId: string; companyId: string; seq: number; stream: string;
  eventType: string; payload?: { presentationDecision?: RunPresentationDecision } };

// Paperclip omits the decision from oversized result JSON. Run completion also
// writes it to a system event near the end of the run. Read only its selection.
async function decisionFromEvents(run: RunDetail, checkedThrough: number, deadline: number, signal: AbortSignal) {
  for (let end = run.nextEventSeq - 1; end > checkedThrough && Date.now() < deadline;) {
    const after = Math.max(checkedThrough, end - 32);
    const events = await get<RunEvent[]>(`/heartbeat-runs/${run.id}/events?afterSeq=${after}&limit=${end - after}`, signal);
    const receipt = events.reverse().find(event => event.seq <= end && event.stream === "system" &&
      event.eventType === "run.presentation.resolved" && event.runId === run.id &&
      event.companyId === run.companyId && event.agentId === run.agentId);
    if (receipt) return receipt.payload?.presentationDecision;
    end = after;
  }
}

// The same receipt governs automatic playback and an explicit click on a saved bubble.
export async function publishedReply(company: string, issue: string, agent: string, runId: string,
  signal: AbortSignal, expectedCommentId?: string) {
  // Terminal status and the presentation decision can become readable in
  // different transactions. Wait for that same run; never fall back to the
  // latest comment while publication is pending.
  const deadline = Date.now() + 15000;
  let decision: RunPresentationDecision | undefined;
  let checkedThrough = 0;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const detail = await get<RunDetail>(`/heartbeat-runs/${runId}`, signal);
    if (detail.id !== runId || detail.companyId !== company || detail.agentId !== agent ||
        !["succeeded", "running", "queued"].includes(detail.status)) break;
    decision = detail.status === "succeeded" ? detail.resultJson?.presentationDecision : undefined;
    if (!decision && detail.status === "succeeded" && detail.resultJson?.truncationReason === "oversized_result_json") {
      decision = await decisionFromEvents(detail, checkedThrough, deadline, signal);
      checkedThrough = detail.nextEventSeq - 1;
    }
    if (decision) break;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  if (decision?.schema !== "paperclip.run_presentation_decision.v1" || !decision.commentId ||
      !["create", "reuse"].includes(decision.commentAction) ||
      (expectedCommentId !== undefined && decision.commentId !== expectedCommentId))
    throw new Error("No published reply to play. See the chat.");
  const reply = await get<IssueComment>(`/issues/${issue}/comments/${decision.commentId}`, signal);
  if (reply.id !== decision.commentId || reply.issueId !== issue || reply.companyId !== company ||
      reply.createdByRunId !== runId || reply.authorAgentId !== agent || reply.authorType !== "agent" ||
      reply.deletedAt || reply.origin !== "comment" || !reply.body.trim()) throw new Error("Reply unavailable.");
  return reply.body;
}

export async function finalReply(input: IssueComment, agent: string, signal: AbortSignal) {
  const path = `/issues/${input.issueId}`;
  const deadline = Date.now() + 920000;
  let runId: string | undefined;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const query = runId ? `runIds=${runId}` : "view=recent";
    const runs = await get<Run[]>(`${path}/runs?${query}`, signal);
    const matches = runs.filter(run => {
      if (run.agentId !== agent || run.contextIssueId !== input.issueId) return false;
      const ids = new Set([run.wakeCommentId, run.contextCommentId, ...(run.wakeCommentIds ?? []),
        ...(run.firstTurnCommentIds ?? [])].filter(Boolean));
      if (!ids.has(input.id)) return false;
      if (ids.size !== 1) throw new Error("Several messages share this reply. Read it in the chat.");
      return true;
    });
    if (matches.length > 1) throw new Error("Several runs match this message. See the chat.");
    const run = matches[0];
    if (run) {
      runId = run.runId;
      if (run.status === "succeeded") return publishedReply(input.companyId, input.issueId, agent, runId, signal);
      if (!["running", "queued"].includes(run.status)) throw new Error("The run ended without a reply. See the chat.");
    }
    await new Promise(resolve => setTimeout(resolve, 550));
  }
  throw new Error("The agent is still working. Follow the reply in chat.");
}

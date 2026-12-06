import assert from "node:assert/strict";
import test from "node:test";
import { finalReply, publishedReply } from "./ui/finalReply.ts";

test("waits for publication after run completion, then reads only its selected comment", async t => {
  const run = { id: "r", companyId: "c", agentId: "a", status: "succeeded" };
  const decision = { schema: "paperclip.run_presentation_decision.v1", commentAction: "create", commentId: "final" };
  const comment = { id: "final", companyId: "c", issueId: "i", authorAgentId: "a", authorType: "agent",
    createdByRunId: "r", origin: "comment", body: "Published." };
  let reads = 0;
  t.mock.method(globalThis, "fetch", async url => {
    if (url === "/api/heartbeat-runs/r") {
      reads++;
      return Response.json(reads === 1 ? run : { ...run, resultJson: { presentationDecision: decision } });
    }
    assert.equal(url, "/api/issues/i/comments/final");
    return Response.json(comment);
  });
  const signal = new AbortController().signal;
  assert.equal(await publishedReply("c", "i", "a", "r", signal), "Published.");
  assert.equal(reads, 2);
  await assert.rejects(publishedReply("c", "i", "a", "r", signal, "intermediate"), /No published reply/);
});

test("a trimmed run plays only its system-selected saved reply, in calls and on click", async t => {
  const run = { id: "r", companyId: "c", agentId: "a", status: "succeeded", nextEventSeq: 36,
    resultJson: { truncationReason: "oversized_result_json", summary: "Not for playback." } };
  const decision = { schema: "paperclip.run_presentation_decision.v1", commentAction: "reuse", commentId: "final" };
  const event = { seq: 3, eventType: "run.presentation.resolved", stream: "system", runId: "r", companyId: "c",
    agentId: "a", payload: { presentationDecision: decision } };
  const other = { ...event, payload: { presentationDecision: { ...decision, commentId: "other" } } };
  const comment = { id: "final", issueId: "i", companyId: "c", createdByRunId: "r", authorType: "agent",
    authorAgentId: "a", origin: "comment", body: "Saved reply." };
  const input = { id: "input", issueId: "i", companyId: "c" };
  t.mock.method(globalThis, "fetch", async url => {
    switch (url) {
      case "/api/issues/i/runs?view=recent":
        return Response.json([{ runId: "r", contextIssueId: "i", agentId: "a", wakeCommentId: "input", status: "succeeded" }]);
      case "/api/heartbeat-runs/r": return Response.json(run);
      case "/api/heartbeat-runs/r/events?afterSeq=3&limit=32": return Response.json([
        { ...other, seq: 4, stream: "stdout" }, { ...other, seq: 5, runId: "other-run" },
        { ...other, seq: 6, agentId: "other-agent" }, { ...other, seq: 7, companyId: "other-company" },
        { ...other, seq: 8, eventType: "lifecycle" },
      ]);
      case "/api/heartbeat-runs/r/events?afterSeq=0&limit=3": return Response.json([event]);
      case "/api/issues/i/comments/final": return Response.json(comment);
      default: assert.fail(`Unexpected request: ${url}`);
    }
  });
  const signal = new AbortController().signal;
  assert.equal(await finalReply(input, "a", signal), comment.body);
  assert.equal(await publishedReply("c", "i", "a", "r", signal, "final"), comment.body);
  await assert.rejects(publishedReply("c", "i", "a", "r", signal, "other"), /No published reply/);
  comment.deletedAt = "today";
  await assert.rejects(publishedReply("c", "i", "a", "r", signal), /Reply unavailable/);
});

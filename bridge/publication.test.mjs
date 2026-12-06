import assert from "node:assert/strict";
import test from "node:test";
import { publishedReply } from "./ui/finalReply.ts";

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

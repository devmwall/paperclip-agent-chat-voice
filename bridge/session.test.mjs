import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTestHarness } from "@paperclipai/plugin-sdk";
import manifest from "./dist/manifest.js";
import { sessionBridge } from "./dist/worker.js";
import { settings } from "./dist/settings.js";

test("auto-send waits three seconds unless a supported pause is configured", () => {
  const pause = config => settings(config, "a", "af_heart").autoSendPauseSeconds;
  assert.equal(pause({}), 3);
  for (const seconds of [0.5, 2.5, 7, 10]) assert.equal(pause({ autoSendPauseSeconds: seconds }), seconds);
  for (const invalid of [0, 11, NaN, "3"]) assert.equal(pause({ autoSendPauseSeconds: invalid }), 3);
});

test("all-agent settings override without overwriting either provider's individual choices", () => {
  const prefs = { agents: { a: { enabled: false, voice: "am_adam", espeakVoice: "en-gb" } } };
  const read = extra => settings({ ...prefs, ...extra }, "a", "af_heart");
  assert.equal(read({}).enabled, false);
  const all = { enableAllAgents: true, sharedKokoroVoice: "af_bella", sharedEspeakVoice: "en-sc" };
  assert.equal(read(all).enabled, true);
  assert.equal(read(all).voice, "af_bella");
  assert.equal(read({ ...all, tts: "espeak-ng" }).voice, "en-sc");
  assert.equal(read({ ...all, sharedKokoroVoice: "Use individual voices" }).voice, "am_adam");
  assert.equal(read({ ...all, enableAllAgents: false, tts: "espeak-ng" }).voice, "en-gb");
  assert.equal(read({ ...all, enableAllAgents: false }).enabled, false);
});

test("disabled agents and disabled features cannot negotiate media", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-prefs-"));
  const policy = join(dir, "access.json");
  writeFileSync(policy, JSON.stringify({ company: "c", boardUserId: "u",
    nativeAgents: ["a", "b"], agents: { a: { voice: "am_adam" }, b: { voice: "af_bella" } } }));
  const plugin = sessionBridge(":memory:", policy);
  const harness = createTestHarness({ manifest, config: { dictation: false, continuous: false, readAloud: false,
    agents: { b: { enabled: false } } } });
  const call = (agent, op, mode) => harness.performAction("media", { op, agent, mode },
    { companyId: "c", actor: { type: "user", userId: "u" } });
  await plugin.definition.setup(harness.ctx);
  try {
    // A native-only access file does not grant direct SDK session access.
    await assert.rejects(harness.performAction("session", { op: "create", company: "c", agent: "a" },
      { companyId: "c", actor: { type: "user", userId: "u" } }), /Scope denied/);
    assert.equal((await call("a", "available")).enabled, true);
    assert.equal((await call("b", "available")).enabled, false);
    for (const agent of ["a", "b"]) {
      for (const mode of ["dictate", "call", "read"]) await assert.rejects(call(agent, "offer", mode), /disabled/);
    }
  } finally {
    await plugin.definition.onShutdown();
    rmSync(policy);
    rmSync(dir, { recursive: true });
  }
});

test("only a correlated, nonempty terminal reply can complete the turn", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-test-"));
  const policy = join(dir, "access.json");
  const params = { company: "c", agent: "a", principal: "operator" };
  writeFileSync(policy, JSON.stringify({ ...params, agents: { a: {} }, nativeAgents: ["a"], boardUserId: "u" }));
  const plugin = sessionBridge(":memory:", policy);
  const harness = createTestHarness({ manifest, config: { enableAllAgents: true } });
  harness.seed({ companies: [{ id: "c" }], agents: [{ id: "a", companyId: "c" }] });
  const action = (op, extra) =>
    harness.performAction(
      "session",
      { ...params, op, ...extra },
      { companyId: "c", actor: { type: "user", userId: "u" } },
    );
  await plugin.definition.setup(harness.ctx);
  try {
    const media = (agent, userId, companyId = "c", op = "available") => harness.performAction(
      "media", { agent, op }, { companyId, actor: { type: "user", userId } },
    );
    assert.equal((await media("a", "u")).enabled, true);
    assert.deepEqual(await media("other", "u"), { enabled: false });
    assert.deepEqual(await media("a", "other"), { enabled: false });
    await assert.rejects(media("a", "u", "other", "offer"), /Scope denied/);
    const { sessionId: session } = await action("create");
    const request = { session, turn: randomUUID(), text: "First" };
    const { run } = await action("send", request);
    const event = (eventType, message, runId = run) =>
      harness.simulateSessionEvent(session, {
        runId,
        eventType,
        message,
        stream: "system",
        seq: 0,
        payload: null,
      });
    assert.equal((await action("send", request)).run, run);
    await assert.rejects(action("send", { ...request, text: "Different" }), /reused/);
    await assert.rejects(action("send", { ...request, turn: randomUUID() }), /unfinished/);
    await assert.rejects(action("close", { session }), /active/);
    event("chunk", "diagnostic");
    event("status", "running");
    event("done", "old response", randomUUID());
    assert.equal((await action("poll", request)).reply, null);
    event("done", "Final only");
    event("done", "duplicate");
    assert.deepEqual(await action("poll", request), { state: "done", reply: "Final only", run });
    const next = { ...request, turn: randomUUID(), text: "Second" };
    const { run: second } = await action("send", next);
    event("done", null, second);
    assert.equal((await action("poll", next)).state, "error");
    await action("close", { session });
    assert.deepEqual(await action("list"), []);
  } finally {
    await plugin.definition.onShutdown();
    rmSync(policy);
    rmSync(dir, { recursive: true });
  }
});

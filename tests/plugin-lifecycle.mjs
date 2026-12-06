// Live operator acceptance. Changes only this plugin's lifecycle/config and
// sends messages to the selected agent. Always restore the original preferences.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

import { acl, agent, companyPath, origin } from "./board.mjs";

const key = "asbilled.session-bridge";
const company = acl.company;
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: [
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  `--use-file-for-fake-audio-capture=${process.env.TEST_WAV}%noloop`,
] });
const ctx = await browser.newContext({ permissions: ["microphone"], serviceWorkers: "block" });
async function api(method, path, data) {
  const r = await ctx.request.fetch(origin + "/api" + path, { method, data, headers: { Origin: origin } });
  assert.ok(r.ok(), `${method} ${path}: ${r.status()}`);
  return r.status() === 204 ? null : r.json();
}
const route = `/plugins/${key}`;
const cfg = body => api("POST", route + "/config", { companyId: company, configJson: body });
const config = async () => (await api("GET", route + `/config?companyId=${company}`))?.configJson ?? {};
const packageDir = process.env.VOICE_PLUGIN_DIR;
assert.ok(packageDir?.startsWith("/"), "Set VOICE_PLUGIN_DIR to the installed package directory on your test board");
const install = () => api("POST", "/plugins/install", { packageName: packageDir, isLocalPath: true });
let original, phase = "initial";
try {
  const { email, password } = JSON.parse(await readFile(process.env.BOARD_LOGIN));
  await api("POST", "/auth/sign-in/email", { email, password });
  const plugin = await api("GET", route);
  assert.equal(plugin.status, "ready");
  original = await config();
  const prefs = { ...original, enableAllAgents: false, dictation: true, continuous: true, autoSend: true, readAloud: true, autoPlayback: true,
    tts: "kokoro", stt: "whisper", agents: { ...original.agents, [agent]: { enabled: true, voice: "am_adam" } } };
  await cfg(prefs);
  const page = await ctx.newPage();
  const management = await ctx.newPage();
  const settingsPath = `${companyPath}/company/settings/instance/plugins`;
  await management.goto(origin + settingsPath);
  const card = management.locator('div').filter({ has: management.locator(`a[href$="/plugins/${plugin.id}"]`) })
    .filter({ has: management.getByTitle("Uninstall", { exact: true }) }).last();
  async function toggle(label) {
    const target = card.getByTitle(label, { exact: true });
    const change = management.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/" + label.toLowerCase()));
    await target.click();
    assert.ok((await change).ok());
  }
  await page.addInitScript(() => {
    window.pcs = []; window.tracks = []; window.players = []; window.synthesis = [];
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function(data) {
      if (typeof data === "string" && data.startsWith("{")) {
        const event = JSON.parse(data);
        if (event.type === "speak") window.synthesis.push(event);
      }
      return send.call(this, data);
    };
    const Peer = RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.pcs.push(this); }
      addTrack(track, ...streams) { window.tracks.push(track); return super.addTrack(track, ...streams); }
    };
    const AudioElement = Audio;
    window.Audio = function(...args) { const a = new AudioElement(...args); window.players.push(a); return a; };
  });
  await page.goto(`${origin}${companyPath}/chats/${agent}`);
  const btn = name => page.getByRole("button", { name, exact: true });
  const editor = page.getByTestId("task-chat-composer-input").locator('[contenteditable="true"]');
  const count = async () => (await api("GET", "/plugins/ui-contributions")).filter(p => p.pluginKey === key).length;
  const chat = await api("GET", `/companies/${company}/chats/${agent}`);
  async function inactive() {
    await btn("Start voice conversation").waitFor({ state: "hidden" });
    await btn("End voice").waitFor({ state: "hidden" });
    await btn("Read aloud").first().waitFor({ state: "detached" });
    await page.getByRole("group", { name: "Chat voice controls" }).waitFor({ state: "detached" });
    await page.waitForFunction(() => window.pcs.length && window.pcs.every(pc => pc.connectionState === "closed") &&
      window.tracks.every(t => t.readyState === "ended") && window.players.every(a => a.paused && !a.srcObject));
    assert.equal(await count(), 0);
  }
  async function waitRun(receipt) {
    const start = Date.now();
    while (Date.now() - start < 240000) {
      const runs = await api("GET", `/issues/${receipt.issueId}/runs?view=recent`);
      const run = runs.find(r => r.wakeCommentId === receipt.id && r.agentId === agent);
      if (run?.status === "succeeded") return run.runId;
      await delay(450);
    }
    throw Error("No completed matching run");
  }
  const accepted = () => page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(`/issues/${chat.id}/comments`));
  await editor.fill("Draft survives plugin changes");
  const posting = accepted();
  await btn("Start voice conversation").click();
  const receipt = await (await posting).json();
  await toggle("Disable"); phase = "disabled";
  await inactive();
  assert.match(await editor.innerText(), /Draft survives/);
  const run = await waitRun(receipt);
  console.log("Disabled from management: all peers closed, microphones ended, players released, draft retained; run completed:", run);

  await toggle("Enable"); phase = "enabled";
  await btn("Start voice conversation").waitFor();
  assert.deepEqual(await config(), prefs);
  await cfg({ ...prefs, dictation: false, autoPlayback: false, readAloud: false, autoSend: false });
  await btn("Dictate into message").waitFor({ state: "hidden" });
  assert.equal(await btn("Read aloud").count(), 0);
  let posts = 0;
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/comments")) posts++; });
  await btn("Start voice conversation").click();
  await page.waitForFunction(() => /banana/i.test(document.querySelector('[data-testid="task-chat-composer-input"]').textContent), {}, { timeout: 60000 });
  assert.equal(posts, 0);
  await btn("End voice").click();
  await cfg({ ...prefs, continuous: false });
  await btn("Start voice conversation").waitFor({ state: "hidden" });
  await btn("Dictate into message").waitFor();
  await cfg({ ...prefs, agents: { ...prefs.agents, [agent]: { enabled: false } } });
  await btn("Dictate into message").waitFor({ state: "hidden" });
  assert.equal(await btn("Read aloud").count(), 0);
  console.log("Feature flags and per-agent disable verified; auto-send off kept transcript in the draft.");

  await cfg({ ...prefs, autoPlayback: false });
  await btn("Start voice conversation").waitFor();
  const previousSynthesis = await page.evaluate(() => window.synthesis.length);
  const silentPost = accepted();
  await btn("Start voice conversation").click();
  const silentReceipt = await (await silentPost).json();
  await waitRun(silentReceipt);
  await page.getByRole("complementary", { name: "Active voice session" }).getByText("Listening", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.synthesis.length), previousSynthesis);
  await btn("Read aloud").last().click();
  await page.waitForFunction(() => window.synthesis.some(e => e.reason === "manual" && e.text.trim().toLowerCase() === "banana"));
  await btn("End voice").click();
  console.log("Auto-send on, auto-read off: answered in chat without synthesis; manual playback remained available.");

  const alternate = { ...prefs, stt: "pocketsphinx", tts: "espeak-ng" };
  await cfg(alternate);
  await management.goto(origin + settingsPath + "/" + plugin.id);
  const testConfig = management.getByRole("button", { name: "Test Configuration" });
  await testConfig.click();
  await management.getByText("Configuration test passed.", { exact: true }).waitFor();
  await editor.fill("");
  await btn("Dictate into message").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="task-chat-composer-input"] [contenteditable=true]')?.innerText.trim(), {}, { timeout: 60000 });
  await btn("End voice").click();
  const draft = await editor.innerText();
  await btn("Read aloud").last().click();
  await page.waitForFunction(async () => [...(await window.pcs.at(-1).getStats()).values()]
    .some(s => s.type === "inbound-rtp" && s.totalAudioEnergy > .001), {}, { timeout: 30000 });
  await api("DELETE", route); phase = "uninstalled";
  await inactive();
  assert.equal(await editor.innerText(), draft);
  const typed = accepted();
  await editor.fill("Reply only lilac. Do no other work.");
  await btn("Send").click();
  const typedReceipt = await (await typed).json();
  assert.equal(typedReceipt.issueId, receipt.issueId);
  console.log("Uninstalled while read-aloud was active; standard typed message completed:", await waitRun(typedReceipt));
  await install(); phase = "installed";
  await btn("Start voice conversation").waitFor();
  assert.equal(await count(), 1);
  assert.deepEqual(await config(), alternate);
  const same = await api("GET", `/companies/${company}/chats/${agent}`);
  assert.equal(same.id, chat.id);
  for (const row of [receipt, typedReceipt]) assert.equal((await api("GET", `/issues/${chat.id}/comments/${row.id}`)).body, row.body);
  console.log("Reinstalled in the same open tab; company settings, chat and both submitted messages retained.");
} finally {
  try {
    if (phase === "uninstalled") await install();
    if (phase === "disabled") await api("POST", route + "/enable", {});
    if (original) await cfg(original);
  } finally { await browser.close(); }
}

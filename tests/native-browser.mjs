// Real signed-in board + agents. STAGE_UI optionally serves the candidate static
// build to this test browser only; API calls and RTP still use the live host.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, devices } from "playwright-core";

import { acl, agent, companyPath, origin } from "./board.mjs";
import { spokenMarkdown } from "../bridge/ui/spokenMarkdown.ts";

const info = acl.agents[agent];
assert.ok(agent && process.env.TEST_WAV && process.env.BOARD_LOGIN);
const full = process.env.FULL === "1";
const word = process.env.TEST_WORD ?? "maple";
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: [
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  `--use-file-for-fake-audio-capture=${process.env.TEST_WAV}%noloop`,
] });
async function verify() {
  const ctx = await browser.newContext({ ...(process.env.MOBILE ? devices["Pixel 7"] : {}),
    colorScheme: process.env.MOBILE ? "dark" : "light", serviceWorkers: "block", permissions: ["microphone"] });
  const { email, password } = JSON.parse(await readFile(process.env.BOARD_LOGIN));
  assert.ok((await ctx.request.post(origin + "/api/auth/sign-in/email",
    { data: { email, password }, headers: { Origin: origin } })).ok());
  const page = await ctx.newPage();
  page.on("pageerror", e => console.error("UI error:", e.message));
  const submitted = [];
  page.on("request", req => {
    if (req.method() === "POST" && /\/api\/issues\/[^/]+\/comments$/.test(req.url())) submitted.push(req.postDataJSON());
  });
  page.on("response", async res => {
    if (res.status() >= 400 && res.url().includes("/actions/media"))
      console.error("Media negotiation:", res.status(), (await res.text()).slice(0, 300));
  });
  if (process.env.STAGE_UI) {
    await page.route(`${origin}/**`, async route => {
      const url = new URL(route.request().url());
      if (route.request().isNavigationRequest()) return route.fulfill({ path: path.join(process.env.STAGE_UI, "index.html") });
      if (url.pathname.startsWith("/assets/")) return route.fulfill({ path: path.join(process.env.STAGE_UI, url.pathname) });
      return route.continue();
    });
  }
  if (process.env.PLUGIN_UI) {
    const { id } = await (await ctx.request.get(origin + "/api/plugins/asbilled.session-bridge")).json();
    await page.route(`**/_plugins/${id}/ui/index.js*`, route =>
      route.fulfill({ path: process.env.PLUGIN_UI, contentType: "text/javascript" }));
  }
  await page.addInitScript(() => {
    window.voicePeers = []; window.spoken = [];
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function(data) {
      if (typeof data === "string" && data.startsWith("{")) {
        const message = JSON.parse(data);
        if (message.type === "speak") window.spoken.push(message);
      }
      return send.call(this, data);
    };
    const Peer = RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer { constructor(...args) { super(...args); window.voicePeers.push(this); } };
  });
  await page.goto(`${origin}${companyPath}/chats/${agent}`);
  const button = name => page.getByRole("button", { name, exact: true });
  const editor = page.getByTestId("task-chat-composer-input").locator('[contenteditable="true"]');
  const latestPeer = () => page.evaluate(() => {
    const pc = window.voicePeers.at(-1);
    return { state: pc?.connectionState, mic: pc?.getSenders().some(s => s.track?.kind === "audio" && s.track.enabled) };
  });
  async function audible() {
    const until = Date.now() + 260000;
    while (Date.now() < until) {
      if (await page.evaluate(async () => {
        const stats = await window.voicePeers.at(-1)?.getStats();
        return [...(stats?.values() ?? [])].some(s => s.type === "inbound-rtp" && s.kind === "audio" && s.totalAudioEnergy > .001);
      })) return;
      const alert = page.getByRole("group", { name: "Chat voice controls" }).getByRole("alert");
      if (await alert.count()) throw new Error(await alert.innerText());
      await delay(400);
    }
    throw new Error("No decoded speech");
  }
  await button("Start voice conversation").waitFor({ timeout: 30000 });
  assert.equal((await latestPeer()).mic, undefined);
  if (process.env.MIC_LEVEL_ONLY) {
    // Supply a WAV with leading silence followed by several seconds of speech.
    await page.route("**/api/issues/*/comments", route =>
      route.request().method() === "POST" ? route.abort() : route.continue());
    const meter = page.getByRole("meter", { name: "Microphone input level" });
    const active = page.getByRole("status").filter({ hasText: "Picking up sound" });
    for (const start of ["Dictate into message", "Start voice conversation"]) {
      await button(start).click();
      await page.locator('[role="meter"][aria-valuetext="Quiet"]').waitFor();
      await active.waitFor();
      assert.ok(Number(await meter.getAttribute("aria-valuenow")) > 0);
      await button("Mute").click();
      assert.equal(await meter.getAttribute("aria-valuetext"), "Muted");
      assert.equal(await meter.getAttribute("aria-valuenow"), "0");
      await button("Unmute").click();
      await active.waitFor();
      if (start === "Dictate into message") {
        await page.locator('[role="meter"][aria-valuetext="Quiet"]').waitFor();
        await page.waitForFunction(() => !!document.querySelector('[data-testid="task-chat-composer-input"]')?.textContent?.trim());
      }
      await button("End voice").click();
      await meter.waitFor({ state: "detached" });
      assert.equal((await latestPeer()).state, "closed");
      console.log(`${start}: quiet, input detected, muted, resumed, ended`);
    }
    assert.equal(submitted.length, 0);
    return;
  }
  if (process.env.HISTORY_ONLY) {
    const selected = page.waitForResponse(r => r.request().method() === "GET" && /\/api\/issues\/[^/]+\/comments\/[^/?]+$/.test(r.url()));
    await button("Read aloud").last().click();
    const comment = await (await selected).json();
    assert.equal(comment.authorAgentId, agent);
    await audible();
    assert.equal(await page.evaluate(() => window.spoken.filter(e => e.reason === "manual").map(e => e.text).join("")), spokenMarkdown(comment.body));
    assert.equal((await latestPeer()).mic, false);
    assert.equal(await page.getByRole("meter", { name: "Microphone input level" }).count(), 0);
    assert.equal(submitted.length, 0);
    await button("End voice").click();
    console.log(`${info.name}: played published comment ${comment.id}, no mic or new turn.`);
    return;
  }
  if (full) {
    await button("Dictate into message").click();
    await page.waitForFunction(() => /verification word/i.test(document.querySelector('[data-testid="task-chat-composer-input"]')?.textContent ?? ""), { }, { timeout: 50000 });
    assert.equal(submitted.length, 0);
    await button("End voice").click();
    await editor.fill(`Remember my verification word: ${word}. Reply only ready. Do no other work.`);
    const posted = page.waitForResponse(r => r.request().method() === "POST" && /\/comments$/.test(r.url()));
    await button("Send").click();
    assert.ok((await posted).ok());
    await page.locator('[data-conversation-text="final"]').filter({ hasText: /^ready[.!]?$/i }).last().waitFor({ timeout: 260000 });
  }
  const start = Date.now();
  const accepted = page.waitForResponse(r => r.request().method() === "POST" && /\/comments$/.test(r.url()), { timeout: 60000 });
  await button("Start voice conversation").click();
  const postedVoice = await accepted;
  assert.ok(postedVoice.ok());
  const receipt = await postedVoice.json();
  if (process.env.TEST_TRANSCRIPT_PATTERN) assert.match(receipt.body, new RegExp(process.env.TEST_TRANSCRIPT_PATTERN, "is"));
  assert.equal(receipt.authorUserId, acl.boardUserId);
  assert.equal(receipt.clientRequestId, submitted.at(-1).clientRequestId);
  if (process.env.END_EARLY) {
    await button("Interrupt audio").click();
    await button("End voice").click();
    assert.equal((await latestPeer()).state, "closed");
    await page.reload();
    const until = Date.now() + 240000;
    let answered = false;
    do {
      const runs = await (await ctx.request.get(`${origin}/api/issues/${receipt.issueId}/runs?view=recent`)).json();
      const run = runs.find(r => r.wakeCommentId === receipt.id && r.agentId === agent);
      if (run?.status === "succeeded") { answered = true; break; }
      await delay(500);
    } while (Date.now() < until);
    assert.ok(answered);
    assert.equal(submitted.length, 1);
    console.log(`${info.name}: interrupted and ended media; original comment ${receipt.id} completed after reconnect.`);
    process.exitCode = 0;
  } else {
  await audible();
  const elapsed = (Date.now() - start) / 1000;
  const expected = full ? word : (process.env.TEST_WORD ?? "ready");
  assert.match(await page.evaluate(() => window.spoken.filter(e => e.reason === "auto").map(e => e.text).join("")), new RegExp(expected, "i"));
  const reply = page.locator('[data-conversation-text="final"]').filter({ hasText: new RegExp(expected, "i") }).last();
  await reply.waitFor();
  assert.equal(submitted.length, full ? 2 : 1);
  assert.ok(submitted.at(-1).clientRequestId);
  if (full) {
    await button("Mute").click();
    assert.equal((await latestPeer()).mic, false);
    if (process.env.TYPE_IN_CALL) {
      await button("Interrupt audio").click();
      await delay(500);
      const energy = () => page.evaluate(async () => {
        const stats = await window.voicePeers.at(-1).getStats();
        return [...stats.values()].find(s => s.type === "inbound-rtp" && s.kind === "audio")?.totalAudioEnergy ?? 0;
      });
      const before = await energy();
      await editor.fill("Say only sunflower. Do no other work.");
      await button("Send").click();
      await page.locator('[data-conversation-text="final"]').filter({ hasText: /^sunflower[.!]?$/i })
        .last().waitFor({ timeout: 260000 });
      const until = Date.now() + 15000;
      while (Date.now() < until && await energy() <= before + .001) await delay(200);
      assert.ok(await energy() > before + .001, "Typed message in active call did not play");
    }
    await button("Unmute").click();
    await button("Interrupt audio").click();
  }
  await button("End voice").click();
  if (full) {
    await reply.getByRole("button", { name: "Read aloud" }).click();
    await audible();
    assert.equal((await latestPeer()).mic, false);
    await button("End voice").click();
    await page.reload();
    await reply.waitFor();
    assert.equal(submitted.length, process.env.TYPE_IN_CALL ? 3 : 2);
  }
  console.log(JSON.stringify({ agent: info.name, full, mobile: !!process.env.MOBILE, submitted: submitted.length,
    spokenPrompt: receipt.body, expected, callStartToDecodedAudioSec: elapsed }));
  }
}
try { await verify(); } finally { await browser.close(); }

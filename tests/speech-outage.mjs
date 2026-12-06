// Run with the private media socket/service stopped. The board and plugin stay up.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

import { acl, agent, companyPath, origin } from "./board.mjs";

const { company } = acl;
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: [
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
] });
try {
  const ctx = await browser.newContext({ permissions: ["microphone"], serviceWorkers: "block" });
  const { email, password } = JSON.parse(await readFile(process.env.BOARD_LOGIN));
  assert.ok((await ctx.request.post(origin + "/api/auth/sign-in/email",
    { data: { email, password }, headers: { Origin: origin } })).ok());
  const config = await ctx.request.post(origin + "/api/plugins/asbilled.session-bridge/config/test",
    { data: { companyId: company, configJson: { stt: "whisper", tts: "kokoro" } }, headers: { Origin: origin } });
  assert.equal((await config.json()).valid, false);
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.micTracks = [];
    const add = RTCPeerConnection.prototype.addTrack;
    RTCPeerConnection.prototype.addTrack = function(track, ...args) {
      window.micTracks.push(track);
      return add.call(this, track, ...args);
    };
  });
  await page.goto(`${origin}${companyPath}/chats/${agent}`);
  const editor = page.getByTestId("task-chat-composer-input").locator('[contenteditable="true"]');
  await editor.fill("Reply only orchard. Do no other work.");
  await page.getByRole("button", { name: "Start voice conversation", exact: true }).click();
  await page.getByRole("group", { name: "Chat voice controls" }).getByRole("alert").waitFor();
  assert.equal(await page.evaluate(() => window.micTracks.length > 0 && window.micTracks.every(t => t.readyState === "ended")), true);
  assert.match(await editor.innerText(), /Reply only orchard/);
  const saved = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/comments"));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  assert.ok((await saved).ok());
  await page.locator('[data-conversation-text="final"]').filter({ hasText: /^orchard[.!]?$/i }).last().waitFor({ timeout: 240000 });
  console.log("Pipecat offline: provider check failed, call released its microphone, existing draft sent and answered normally.");
} finally { await browser.close(); }

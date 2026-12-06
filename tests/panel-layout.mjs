// Geometry-only regression on the signed-in board. No capture, signaling or agent turn.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, devices } from "playwright-core";

import { agent, companyPath, origin } from "./board.mjs";

const { email, password } = JSON.parse(await readFile(process.env.BOARD_LOGIN));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const login = await browser.newContext();
  const signedIn = await login.request.post(origin + "/api/auth/sign-in/email",
    { data: { email, password }, headers: { Origin: origin } });
  assert.ok(signedIn.ok(), `Board sign-in returned ${signedIn.status()}`);
  const storageState = await login.storageState();
  await login.close();
  for (const [width, height, mobile] of [[1280, 720, false], [320, 568, true], [667, 375, true]]) {
    const ctx = await browser.newContext({ ...(mobile ? devices["Pixel 7"] : {}),
      viewport: { width, height }, serviceWorkers: "block", storageState });
    const page = await ctx.newPage();
    if (process.env.PLUGIN_UI) {
      const { id } = await (await ctx.request.get(origin + "/api/plugins/asbilled.session-bridge")).json();
      await page.route(`**/_plugins/${id}/ui/index.js*`, route =>
        route.fulfill({ path: process.env.PLUGIN_UI, contentType: "text/javascript" }));
    }
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); });
    await page.goto(`${origin}${companyPath}/chats/${agent}`);
    await page.getByRole("button", { name: "Start voice conversation", exact: true }).click();
    const panel = page.getByLabel("Active voice session");
    const geometry = await panel.evaluate(el => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      const v = visualViewport;
      const inside = left > v.offsetLeft && right < v.offsetLeft + v.width &&
        top >= v.offsetTop && bottom < v.offsetTop + v.height;
      const reachable = [...el.querySelectorAll("button")].every(button => {
        const r = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      return { left, top, right, bottom, inside, reachable };
    });
    assert.ok(geometry.inside && geometry.reachable, `${width}×${height}: ${JSON.stringify(geometry)}`);
    await panel.getByRole("button", { name: "Mute", exact: true }).click();
    await panel.getByRole("button", { name: "Unmute", exact: true }).waitFor();
    await panel.getByRole("button", { name: "End voice", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    console.log(`${width}×${height}: panel inside viewport, controls reachable`);
    await ctx.close();
  }
} finally { await browser.close(); }

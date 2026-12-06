// Use the installed settings page and roster; keep test saves in this browser only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

import { acl, companyPath, origin } from "./board.mjs";
const { company } = acl;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const { email, password } = JSON.parse(await readFile(process.env.BOARD_LOGIN));
  assert.ok((await ctx.request.post(`${origin}/api/auth/sign-in/email`, {
    data: { email, password }, headers: { Origin: origin },
  })).ok());
  const plugin = await (await ctx.request.get(`${origin}/api/plugins/asbilled.session-bridge`)).json();
  const agents = Object.entries(plugin.manifestJson.instanceConfigSchema.properties.agents.properties);
  const [agentId, agent] = agents[0];
  let configJson = { enableAllAgents: false, autoSendPauseSeconds: 4.5,
    agents: { [agentId]: { enabled: false, voice: "am_adam", espeakVoice: "en-sc" } } };
  let saves = 0;
  const page = await ctx.newPage();
  await page.route(/\/api\/plugins\/[^/]+\/config(?:\?|$)/, async route => {
    const req = route.request();
    if (req.method() === "POST") {
      assert.equal(req.postDataJSON().companyId, company);
      configJson = req.postDataJSON().configJson;
      saves++;
    } else {
      assert.equal(new URL(req.url()).searchParams.get("companyId"), company);
    }
    await route.fulfill({ json: { companyId: company, configJson } });
  });
  await page.goto(`${origin}${companyPath}/company/settings/instance/plugins/${plugin.id}`);
  const form = page.getByRole("form", { name: "Voice settings" });
  const group = form.getByRole("group", { name: "Individual agent settings", exact: true });
  await group.waitFor();
  const sections = await form.locator("fieldset > legend").allTextContents();
  assert.deepEqual(sections.slice(0, 4), ["Company defaults", "Chat controls and playback", "Local speech providers", "Individual agent settings"]);
  assert.equal(sections.length, 4 + agents.length);
  const row = group.getByRole("group", { name: agent.title, exact: true });
  const enabled = row.getByRole("checkbox");
  const master = form.getByRole("checkbox", { name: "Enable voice for all agents", exact: true });
  const shared = form.getByRole("combobox", { name: "Kokoro voice for all agents", exact: true });
  const voice = row.getByRole("combobox", { name: "Kokoro voice", exact: true });
  assert.equal(await enabled.isChecked(), false);
  await master.check();
  assert.equal(await group.getByRole("checkbox", { checked: true, disabled: true }).count(), agents.length);
  assert.equal(await voice.isEnabled(), true);
  await shared.selectOption("af_bella");
  assert.equal(await voice.isDisabled(), true);
  assert.equal(await voice.inputValue(), "af_bella");
  assert.equal(await row.getByRole("combobox", { name: "eSpeak NG voice", exact: true }).isEnabled(), true);
  await master.uncheck();
  assert.equal(await enabled.isChecked(), false);
  assert.equal(await voice.inputValue(), "am_adam");
  assert.equal(saves, 0);
  await master.check();
  await form.getByRole("button", { name: "Save Configuration" }).click();
  await form.getByText("Configuration saved.").waitFor();
  assert.equal(saves, 1);
  assert.deepEqual(configJson.agents, { [agentId]: { enabled: false, voice: "am_adam", espeakVoice: "en-sc" } });
  assert.equal(configJson.autoSendPauseSeconds, 4.5);
  await page.reload();
  await group.waitFor();
  assert.equal(await enabled.isChecked(), true);
  assert.equal(await voice.inputValue(), "af_bella");
  await shared.selectOption("Use individual voices");
  assert.equal(await voice.isEnabled(), true);
  assert.equal(await voice.inputValue(), "am_adam");
  await master.uncheck();
  assert.equal(await enabled.isEnabled(), true);
  assert.equal(await enabled.isChecked(), false);
  console.log(`Verified live preview for ${agents.length} agents, section order, and restoration after save and reload.`);
} finally { await browser.close(); }

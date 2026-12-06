import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// An explicit company URL and authorized agent are required for live tests.
assert.ok(process.env.TEST_BOARD_URL, "Set TEST_BOARD_URL to the test company's HTTPS board URL");
const board = new URL(process.env.TEST_BOARD_URL);
assert.ok(board.protocol === "https:" && !board.username && !board.password &&
  !board.search && !board.hash && /^\/[^/]+\/?$/.test(board.pathname),
  "Set TEST_BOARD_URL to https://your-board.example/COMPANY_PREFIX");
export const origin = board.origin;
export const companyPath = board.pathname.replace(/\/$/, "");
export const acl = JSON.parse(await readFile(process.env.VOICE_ACCESS_FILE, "utf8"));
export const agent = process.env.TEST_AGENT_ID;
assert.ok(agent && Object.hasOwn(acl.agents, agent) && acl.nativeAgents.includes(agent),
  "TEST_AGENT_ID must be a native agent in VOICE_ACCESS_FILE");

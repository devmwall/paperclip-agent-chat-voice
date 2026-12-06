import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { definePlugin, runWorker, type AgentSessionEvent } from "@paperclipai/plugin-sdk";
import { SpeechLease, speechRequest } from "./media.js";
import { policyPath, settings } from "./settings.js";

const hash = (s: string) => createHash("sha256").update(s).digest();
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
type Request = {
  op: string;
  company: string;
  principal: string;
  agent: string;
  session: string;
  turn: string;
  text: string;
};
export function sessionBridge(database: string, policy: string) {
  let db: DatabaseSync;
  const lease = new SpeechLease();
  return definePlugin({
    async setup(ctx) {
      db = new DatabaseSync(database);
      db.exec(`CREATE TABLE IF NOT EXISTS turns (
      session TEXT, id TEXT, digest TEXT, state TEXT, reply TEXT, run TEXT,
      PRIMARY KEY(session,id));
      UPDATE turns SET state='unknown' WHERE state='working';
      CREATE TABLE IF NOT EXISTS owners (session TEXT PRIMARY KEY, principal TEXT NOT NULL);`);
      const sessions = ctx.agents.sessions;
      const get = db.prepare("SELECT state,reply,run,digest FROM turns WHERE session=? AND id=?");
      const update = db.prepare(
        "UPDATE turns SET state=?,reply=? WHERE session=? AND id=? AND state='working'",
      );
      const locked = new Set<string>();
      ctx.actions.register("media", async (params, context) => {
        const acl = JSON.parse(readFileSync(policy, "utf8"));
        const { agent, op, mode, sdp } = params as Record<string, unknown>;
        const allowed = context.actor.type === "user" && context.actor.userId === acl.boardUserId
          && context.companyId === acl.company && typeof agent === "string"
          && Object.hasOwn(acl.agents, agent) && acl.nativeAgents?.includes(agent);
        if (!allowed && op === "available") return { enabled: false };
        if (!allowed || typeof agent !== "string") throw new Error("Scope denied");
        const prefs = settings(await ctx.config.get(context.companyId!), agent, acl.agents[agent].voice);
        if (op === "available") return prefs;
        if (op === "health") return speechRequest("/health", prefs);
        if (!prefs.enabled || !(mode === "dictate" && prefs.dictation || mode === "call" && prefs.continuous ||
            mode === "read" && prefs.readAloud)) throw new Error("Voice mode disabled");
        if (op !== "offer" || typeof sdp !== "string"
          || !sdp.startsWith("v=0") || sdp.length > 65536) throw new Error("Invalid media offer");
        const owner = await lease.open();
        return speechRequest("/offer", { owner, agent, sdp, capture: mode !== "read", ...prefs,
          autoSendPauseSeconds: mode === "call" && prefs.autoSend ? prefs.autoSendPauseSeconds : null,
          autoPlayback: mode === "call" && prefs.autoPlayback });
      });
      ctx.actions.register("session", async (params, context) => {
        const p = params as Request;
        const acl = JSON.parse(readFileSync(policy, "utf8"));
        if (
          context.actor.type !== "user" ||
          !context.actor.userId ||
          context.actor.userId !== acl.boardUserId ||
          context.companyId !== acl.company ||
          typeof acl.principal !== "string" || !acl.principal.trim() ||
          p?.principal !== acl.principal ||
          p?.company !== acl.company ||
          !Object.hasOwn(acl.agents, p?.agent)
        )
          throw new Error("Scope denied");
        if (p.op === "create") {
          const session = await sessions.create(p.agent, p.company);
          try {
            db.prepare("INSERT INTO owners VALUES(?,?)").run(session.sessionId, p.principal);
          } catch (error) {
            await sessions.close(session.sessionId, p.company);
            throw error;
          }
          return session;
        }
        const owner = db.prepare("SELECT 1 FROM owners WHERE session=? AND principal=?");
        const owned = (await sessions.list(p.agent, p.company)).filter((s) =>
          owner.get(s.sessionId, p.principal),
        );
        if (p.op === "list") return owned;
        if (
          !owned.some(
            (s) => s.sessionId === p.session && s.agentId === p.agent && s.companyId === p.company,
          )
        )
          throw new Error("Session unavailable");
        if (locked.has(p.session)) throw new Error("Session busy");
        locked.add(p.session);
        try {
          const busy = db
            .prepare(
              "SELECT state FROM turns WHERE session=? AND state IN ('working','unknown') LIMIT 1",
            )
            .get(p.session);
          if (p.op === "close") {
            if (busy?.state === "working") throw new Error("Run still active");
            await sessions.close(p.session, p.company);
            db.prepare("DELETE FROM turns WHERE session=?").run(p.session);
            db.prepare("DELETE FROM owners WHERE session=?").run(p.session);
            return { closed: true };
          }
          if (!uuid.test(p.turn)) throw new Error("Invalid turn ID");
          const row = get.get(p.session, p.turn);
          if (p.op === "poll") {
            if (!row) throw new Error("Turn unavailable");
            return { state: row.state, reply: row.reply, run: row.run };
          }
          if (p.op !== "send" || typeof p.text !== "string" || !p.text.trim() || p.text.length > 12000)
            throw new Error("Invalid turn");
          const digest = hash(p.text).toString("hex");
          if (row) {
            if (row.digest !== digest) throw new Error("Turn ID reused");
            return { state: row.state, run: row.run };
          }
          if (busy) throw new Error("Session has an unfinished turn");
          db.prepare("INSERT INTO turns VALUES(?,?,?,'working',NULL,NULL)").run(
            p.session,
            p.turn,
            digest,
          );
          let run: string | undefined;
          const early = new Map<string, AgentSessionEvent>();
          function terminal(e: AgentSessionEvent) {
            if (e.sessionId !== p.session || (e.eventType !== "done" && e.eventType !== "error")) return;
            if (!run) {
              if (!early.has(e.runId)) early.set(e.runId, e);
              return;
            }
            if (e.runId !== run) return;
            const reply = e.eventType === "done" ? e.message?.trim() : null;
            const uncertain = e.payload?.reason === "delivery_unavailable";
            update.run(
              uncertain ? "unknown" : reply ? "done" : "error",
              reply || null,
              p.session,
              p.turn,
            );
          }
          try {
            ({ runId: run } = await sessions.sendMessage(p.session, p.company, {
              prompt: p.text,
              onEvent: terminal,
            }));
            db.prepare("UPDATE turns SET run=? WHERE session=? AND id=?").run(run, p.session, p.turn);
            if (early.has(run)) terminal(early.get(run)!);
            early.clear();
            return { state: "working", run };
          } catch {
            update.run("unknown", null, p.session, p.turn);
            throw new Error("Run dispatch not confirmed; do not resend");
          }
        } finally {
          locked.delete(p.session);
        }
      });
    },
    async onConfigChanged() { lease.close(); },
    async onHealth() {
      try { await speechRequest("/health", {}); return { status: "ok", message: "Private speech worker ready" }; }
      catch { return { status: "degraded", message: "Private speech worker unavailable" }; }
    },
    async onValidateConfig(config) {
      try { await speechRequest("/health", { stt: config.stt, tts: config.tts }); return { ok: true }; }
      catch { return { ok: false, errors: ["Local speech worker or selected provider unavailable"] }; }
    },
    async onShutdown() {
      lease.close();
      db?.close();
    },
  });
}
const plugin = sessionBridge(
  "/var/lib/paperclip/voice-bridge/turns.sqlite",
  policyPath,
);
export default plugin;
runWorker(plugin, import.meta.url);

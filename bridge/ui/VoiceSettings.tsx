import { useEffect, useState, type FormEvent } from "react";
import type { PluginSettingsPageProps } from "@paperclipai/plugin-sdk/ui";
import { agentOverrides, type AgentSettings, type Settings } from "../src/agent-settings";
import type { configSchema } from "../src/settings";

type Fields = typeof configSchema.properties;
type ConfigRow = { configJson: Settings };
type Value = boolean | string | number;
type Control = { title: string; default: Value; description?: string; enum?: string[]; minimum?: number; maximum?: number };

const inputStyle = "rounded-md border bg-background px-2 py-1 text-sm disabled:opacity-60";
function Field({ field, value = field.default, disabled, inherited, change }: {
  field: Control; value?: Value; disabled?: boolean; inherited?: boolean; change: (value: Value) => void;
}) {
  const locked = disabled || inherited;
  return <div className="space-y-1">
    <label className="flex flex-wrap items-center gap-2 text-sm">
      {typeof field.default === "boolean" ? <>
        <input type="checkbox" checked={value === true} disabled={locked} onChange={e => change(e.target.checked)} />
        {field.title}
      </> : <>
        {field.title}
        {field.enum ? <select className={inputStyle} value={String(value)} disabled={locked} onChange={e => change(e.target.value)}>
          {field.enum.map(option => <option key={option}>{option}</option>)}
        </select> : <input className={inputStyle} type="number" required step="any" min={field.minimum} max={field.maximum}
          value={Number.isNaN(value) ? "" : String(value)} disabled={locked} onChange={e => change(e.target.valueAsNumber)} />}
      </>}
    </label>
    {inherited && <span className="text-xs text-muted-foreground">Set for all agents</span>}
    {field.description && <p className="text-xs text-muted-foreground">{field.description}</p>}
  </div>;
}

async function boardJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.error === "string" ? body.error : `Settings request failed (${response.status}).`);
  }
  return response.json();
}

export function VoiceSettings({ slot, context }: PluginSettingsPageProps & { slot: { pluginId: string } }) {
  if (!context.companyId) return <p>Select a company to configure voice.</p>;
  return <SettingsForm key={`${slot.pluginId}:${context.companyId}`} plugin={slot.pluginId} company={context.companyId} />;
}

function SettingsForm({ plugin, company }: { plugin: string; company: string }) {
  const base = `/api/plugins/${encodeURIComponent(plugin)}`;
  const [fields, setFields] = useState<Fields>();
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const opts = { signal: request.signal };
    setError("");
    Promise.all([
      boardJson<{ manifestJson: { instanceConfigSchema: { properties: Fields } } }>(base, opts),
      boardJson<ConfigRow | null>(`${base}/config?companyId=${encodeURIComponent(company)}`, opts),
    ]).then(([plugin, config]) => {
      if (request.signal.aborted) return;
      setSaved(config?.configJson ?? null);
      setDraft(config?.configJson ?? {});
      setFields(plugin.manifestJson.instanceConfigSchema.properties);
    }).catch(err => { if (!request.signal.aborted) setError(err.message); });
    return () => request.abort();
  }, [base, company, attempt]);

  function edit(next: Settings) {
    setDraft(next);
    setError("");
    setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const test = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "test";
    setBusy(true); setError(""); setNotice("");
    try {
      const post = { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: company, configJson: draft }) };
      if (test) {
        const result = await boardJson<{ valid: boolean; message?: string }>(`${base}/config/test`, post);
        if (!result.valid) throw new Error(result.message || "Configuration test failed.");
        setNotice("Configuration test passed.");
      } else {
        const row = await boardJson<ConfigRow>(`${base}/config`, post);
        setSaved(row.configJson); setDraft(row.configJson); setNotice("Configuration saved.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Settings request failed.");
    } finally { setBusy(false); }
  }

  if (!fields) return error ? <div role="alert">{error} <button type="button" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>
    : <p role="status">Loading voice settings…</p>;
  const overrides = agentOverrides(draft);
  const agents = Object.entries(fields.agents.properties).sort(([, a], [, b]) => a.title.localeCompare(b.title));
  const enabledCount = agents.filter(([id]) => overrides.enabled || draft.agents?.[id]?.enabled !== false).length;
  const globalField = (key: Exclude<keyof Fields, "agents">, disabled = false) =>
    <Field field={fields[key]} value={draft[key]} disabled={disabled} change={value => edit({ ...draft, [key]: value })} />;

  return <form aria-label="Voice settings" onSubmit={submit}>
    <fieldset disabled={busy} className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="font-semibold">Company defaults</legend>
        {globalField("enableAllAgents")}
        {globalField("sharedKokoroVoice", !draft.enableAllAgents)}
        {globalField("sharedEspeakVoice", !draft.enableAllAgents)}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Chat controls and playback</legend>
        {globalField("dictation")}
        {globalField("continuous")}
        {globalField("autoSend")}
        {globalField("autoSendPauseSeconds")}
        {globalField("readAloud")}
        {globalField("autoPlayback")}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Local speech providers</legend>
        {globalField("stt")}
        {globalField("tts")}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Individual agent settings</legend>
        <p className="text-sm text-muted-foreground">{enabledCount} of {agents.length} agents enabled.
          {overrides.enabled && " Turn off “Enable voice for all agents” to edit individual switches."}</p>
        {agents.map(([id, agent]) => <fieldset key={id} className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">{agent.title}</legend>
          {(["enabled", "voice", "espeakVoice"] as const).map(key => {
            const personal: AgentSettings = draft.agents?.[id] ?? {};
            return <Field key={key} field={agent.properties[key]} inherited={overrides[key] !== undefined}
              value={overrides[key] ?? personal[key]} change={value => edit({
                ...draft, agents: { ...draft.agents, [id]: { ...personal, [key]: value } },
              })} />;
          })}
        </fieldset>)}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={inputStyle} disabled={saved !== null && JSON.stringify(saved) === JSON.stringify(draft)}>Save Configuration</button>
        <button type="submit" className={inputStyle} value="test">Test Configuration</button>
      </div>
    </fieldset>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </form>;
}

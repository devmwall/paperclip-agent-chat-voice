export type AgentSettings = { enabled?: boolean; voice?: string; espeakVoice?: string };
export type Settings = {
  dictation?: boolean; continuous?: boolean; autoSend?: boolean; autoSendPauseSeconds?: number;
  readAloud?: boolean; autoPlayback?: boolean; stt?: string; tts?: string;
  enableAllAgents?: boolean; sharedKokoroVoice?: string; sharedEspeakVoice?: string;
  agents?: Record<string, AgentSettings>;
};

export const individual = "Use individual voices";

// Apply these only when reading the effective settings. Saving them into an
// agent's preferences would lose that agent's choices when the override ends.
export function agentOverrides(raw: Settings): AgentSettings {
  if (raw.enableAllAgents !== true) return {};
  return {
    enabled: true,
    voice: raw.sharedKokoroVoice && raw.sharedKokoroVoice !== individual ? raw.sharedKokoroVoice : undefined,
    espeakVoice: raw.sharedEspeakVoice && raw.sharedEspeakVoice !== individual ? raw.sharedEspeakVoice : undefined,
  };
}

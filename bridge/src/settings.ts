import { readFileSync } from "node:fs";

export const roster: Record<string, { name: string; voice: string }> =
  JSON.parse(readFileSync(new URL("./roster.json", import.meta.url), "utf8"));
const voices = ["am_michael", "af_heart", "af_bella", "am_adam"];
const espeakVoices = ["en-us", "en-gb", "en-sc"];
const individual = "Use individual voices";
const toggle = (title: string, initial = true) => ({ title, type: "boolean", default: initial });
const choice = (title: string, choices: string[], initial: string) =>
  ({ title, type: "string", enum: choices, default: initial });
export const configSchema = {
  type: "object", properties: {
    enableAllAgents: { ...toggle("Enable voice for all agents", false),
      description: "Override individual voice switches for all authorized agents in this company. Uncheck to restore their settings." },
    sharedKokoroVoice: { ...choice("Kokoro voice for all agents", [individual, ...voices], individual),
      description: "Used with all agents enabled and Kokoro selected." },
    sharedEspeakVoice: { ...choice("eSpeak NG voice for all agents", [individual, ...espeakVoices], individual),
      description: "Used with all agents enabled and eSpeak NG selected." },
    dictation: toggle("Dictate into draft"),
    continuous: toggle("Continuous voice conversations"),
    autoSend: toggle("Auto-send after a pause in continuous conversations"),
    readAloud: toggle("Read aloud on assistant replies"),
    autoPlayback: toggle("Automatically read replies during a voice conversation"),
    stt: choice("Local transcription provider", ["whisper", "pocketsphinx"], "whisper"),
    tts: choice("Local playback provider", ["kokoro", "espeak-ng"], "kokoro"),
    agents: { title: "Agents and voices", type: "object", properties:
      Object.fromEntries(Object.entries(roster).map(([id, agent]) => [id, {
        type: "object", title: agent.name, properties: {
          enabled: toggle("Enable voice"), voice: choice("Kokoro voice", voices, agent.voice),
          espeakVoice: choice("eSpeak NG voice", espeakVoices, "en-us"),
        },
      }])) },
  },
};

type Settings = { dictation?: boolean; continuous?: boolean; autoSend?: boolean; readAloud?: boolean;
  autoPlayback?: boolean; stt?: string; tts?: string;
  enableAllAgents?: boolean; sharedKokoroVoice?: string; sharedEspeakVoice?: string;
  agents?: Record<string, { enabled?: boolean; voice?: string; espeakVoice?: string }> };
export function settings(raw: Settings, id: string, fallback: string) {
  const agent = raw.agents?.[id];
  const tts = raw.tts === "espeak-ng" ? "espeak-ng" : "kokoro";
  const all = raw.enableAllAgents === true;
  const shared = tts === "kokoro" ? raw.sharedKokoroVoice : raw.sharedEspeakVoice;
  const agentVoice = tts === "kokoro" ? agent?.voice ?? fallback : agent?.espeakVoice ?? "en-us";
  return { enabled: all || agent?.enabled !== false, dictation: raw.dictation !== false,
    continuous: raw.continuous !== false, autoSend: raw.autoSend !== false, readAloud: raw.readAloud !== false,
    autoPlayback: raw.autoPlayback !== false, stt: raw.stt === "pocketsphinx" ? "pocketsphinx" : "whisper", tts,
    voice: all && shared && shared !== individual ? shared : agentVoice };
}

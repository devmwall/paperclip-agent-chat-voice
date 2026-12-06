import { readFileSync } from "node:fs";
import { agentOverrides, individual, type Settings } from "./agent-settings.js";

export const policyPath = process.env.VOICE_ACCESS_FILE ?? "/etc/paperclip-voice/access.json";
type Roster = Record<string, { name: string; voice: string }>;

// Paperclip loads the manifest on the board host. Build its settings there
// so the same release serves every installation without packaging a roster.
function readRoster(): Roster {
  let contents: string;
  try { contents = readFileSync(policyPath, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const { agents, nativeAgents }: { agents: Roster; nativeAgents?: string[] } = JSON.parse(contents);
  return Object.fromEntries(Object.entries(agents).filter(([id]) => nativeAgents?.includes(id)));
}
const voices = ["am_michael", "af_heart", "af_bella", "am_adam"];
const espeakVoices = ["en-us", "en-gb", "en-sc"];
const autoSendPause = {
  title: "Pause before auto-send (seconds)", type: "number", default: 3, minimum: 0.5, maximum: 10,
  description: "How long to wait for silence in a hands-free call. Speaking again before the pause ends keeps the same message open.",
};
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
    autoSendPauseSeconds: autoSendPause,
    readAloud: toggle("Read aloud on assistant replies"),
    autoPlayback: toggle("Automatically read replies during a voice conversation"),
    stt: choice("Local transcription provider", ["whisper", "pocketsphinx"], "whisper"),
    tts: choice("Local playback provider", ["kokoro", "espeak-ng"], "kokoro"),
    agents: { title: "Individual agent settings", type: "object", properties:
      Object.fromEntries(Object.entries(readRoster()).map(([id, agent]) => [id, {
        type: "object", title: agent.name, properties: {
          enabled: toggle("Enable voice"), voice: choice("Kokoro voice", voices, agent.voice),
          espeakVoice: choice("eSpeak NG voice", espeakVoices, "en-us"),
        },
      }])) },
  },
};

export function settings(raw: Settings, id: string, fallback: string) {
  const agent = raw.agents?.[id];
  const tts = raw.tts === "espeak-ng" ? "espeak-ng" : "kokoro";
  const overrides = agentOverrides(raw);
  const voice = tts === "kokoro" ? overrides.voice ?? agent?.voice ?? fallback : overrides.espeakVoice ?? agent?.espeakVoice ?? "en-us";
  const pause = raw.autoSendPauseSeconds;
  return { enabled: overrides.enabled ?? (agent?.enabled !== false), dictation: raw.dictation !== false,
    autoSendPauseSeconds: typeof pause === "number" && pause >= autoSendPause.minimum && pause <= autoSendPause.maximum
      ? pause : autoSendPause.default,
    continuous: raw.continuous !== false, autoSend: raw.autoSend !== false, readAloud: raw.readAloud !== false,
    autoPlayback: raw.autoPlayback !== false, stt: raw.stt === "pocketsphinx" ? "pocketsphinx" : "whisper", tts,
    voice };
}

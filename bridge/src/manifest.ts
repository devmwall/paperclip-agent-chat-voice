import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";
import { configSchema } from "./settings.js";

export default {
  id: "asbilled.session-bridge",
  apiVersion: 1,
  version: "0.4.1",
  displayName: "Paperclip Voice",
  description: "Converse with explicitly authorized Paperclip agents.",
  author: "AsBilled",
  categories: ["automation"],
  capabilities: [
    "agent.sessions.create",
    "agent.sessions.list",
    "agent.sessions.send",
    "agent.sessions.close",
    "ui.action.register", "ui.commentAnnotation.register", "instance.settings.register",
  ],
  instanceConfigSchema: configSchema,
  entrypoints: { worker: "./bridge/dist/worker.js", ui: "./bridge/dist/ui" },
  ui: { slots: [
    { type: "settingsPage", id: "voice-settings", displayName: "Voice settings", exportName: "VoiceSettings" },
    { type: "toolbarButton", id: "agent-chat-toolbar", displayName: "Voice", exportName: "ChatTools", entityTypes: ["agent"] },
    { type: "commentAnnotation", id: "agent-chat-comment", displayName: "Read aloud", exportName: "ReplyAction", entityTypes: ["comment"] },
  ] },
} satisfies PaperclipPluginManifestV1;

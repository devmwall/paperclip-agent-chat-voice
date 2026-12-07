import { useEffect, useLayoutEffect, useRef, useState, useCallback, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties } from "react";
import { Headphones, Mic, MicOff, PhoneOff, Square, Volume2 } from "lucide-react";
import { usePluginAction } from "@paperclipai/plugin-sdk/ui";
import { MediaPeer, type SpeechEvent } from "./MediaPeer";
import { VoiceStatus } from "./VoiceStatus";
import { spokenMarkdown } from "./spokenMarkdown";
import { finalReply, publishedReply, type IssueComment } from "./finalReply";
export { VoiceSettings } from "./VoiceSettings";

// The board compiles its CSS independently of the plugin. Keep critical
// positioning in the bundle so a missing host utility cannot leave offsets auto.
const gutter = "calc(2 * var(--spacing, .25rem))";
const panelTop = "calc(env(safe-area-inset-top, 0px) + 16 * var(--spacing, .25rem))";
const panelStyle: CSSProperties = {
  position: "fixed", top: panelTop,
  left: `max(${gutter}, env(safe-area-inset-left, 0px))`,
  right: `max(${gutter}, env(safe-area-inset-right, 0px))`,
  width: "fit-content", marginInline: "auto",
  maxHeight: `calc(100dvh - ${panelTop} - max(${gutter}, env(safe-area-inset-bottom, 0px)))`,
  overflowY: "auto",
};

function Button({ size, variant, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { size: string; variant?: string }) {
  return <button {...props} className={`inline-flex items-center justify-center gap-1 rounded-md text-xs font-medium hover:bg-accent focus-visible:ring-2 disabled:opacity-50 ${size === "icon-sm" ? "size-8" : "h-8 px-2"} ${variant === "outline" ? "border" : ""}`} />;
}

type Mode = "dictate" | "call" | "read";
type Input = (text: string, turn: string, dictate: boolean) => Promise<void>;
type Voice = {
  settings: Preferences;
  bind: (input: Input | null) => void; saved: (comment: IssueComment) => void;
  start: (mode: "dictate" | "call") => void; read: (run: string, comment: string) => void;
  mode: Mode | null; state: string; error: string; muted: boolean; toggleMute: () => void;
  blocked: boolean; play: () => void;
};
type Preferences = {enabled: boolean; continuous: boolean; autoSend: boolean; dictation: boolean;
  autoPlayback: boolean; readAloud: boolean };
type Chat = { company: string; agent: string; user: string; issue?: string; events: EventTarget };
type Slot = { chat?: Chat; placement?: string; comment?: string; run?: string; disabled?: boolean;
  submitMessage?: (text: string, id: string) => Promise<void>; appendDraft?: (text: string) => void };
const controllers = new WeakMap<EventTarget, Voice>();
function useVoice(chat: Chat) {
  const subscribe = useCallback((cb: () => void) => {
    chat.events.addEventListener("voice.controls", cb);
    return () => chat.events.removeEventListener("voice.controls", cb);
  }, [chat.events]);
  return useSyncExternalStore(subscribe, () => controllers.get(chat.events));
}
export function ChatTools(props: Slot) {
  if (!props.chat) return null;
  if (props.placement === "chat") return <Controller {...props.chat} />;
  if (props.placement === "composer" && props.submitMessage && props.appendDraft)
    return <VoiceComposer chat={props.chat} disabled={!!props.disabled}
      onInput={async (text, id, draft) => {
        if (props.disabled) throw new Error("Composer unavailable. Check the chat.");
        if (draft) props.appendDraft!(text);
        else await props.submitMessage!(text, id);
      }} />;
  return null;
}
function Controller({ agent, user, company, issue, events }: Chat) {
  const action = usePluginAction("media");
  const [settings, setSettings] = useState<Preferences | null>(null);
  useEffect(() => {
    let live = true;
    let timer: number;
    async function refresh() {
      try {
        const prefs = await action({ op: "available", agent }) as Preferences;
        if (live) setSettings(old => JSON.stringify(old) === JSON.stringify(prefs) ? old : prefs);
      } catch { if (live) setSettings(null); }
      if (live) timer = window.setTimeout(refresh, 3000);
    }
    void refresh();
    return () => { live = false; clearTimeout(timer); };
  }, [action, agent]);
  const [mode, setMode] = useState<Mode | null>(null);
  const [audio, setAudio] = useState("");
  const [agentState, setAgentState] = useState("");
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const peer = useRef<MediaPeer | null>(null);
  const input = useRef<Input | null>(null);
  const pending = useRef<{ turn: string; comment?: IssueComment } | null>(null);
  const generation = useRef(0);
  const timer = useRef<number>(undefined);
  const readText = useRef("");
  const ready = useRef(false);
  const readRequest = useRef<AbortController | null>(null);
  function end() {
    readRequest.current?.abort();
    const old = peer.current;
    peer.current = null;
    pending.current = null;
    generation.current++;
    clearTimeout(timer.current);
    old?.close();
    ready.current = false;
    readText.current = "";
    setAudio(""); setAgentState(""); setMode(null); setMuted(false); setBlocked(false);
  }
  useEffect(() => () => end(), []);
  useEffect(() => {
    if (peer.current) end();
  }, [settings]);
  function start(next: Mode, text = "") {
    if (next === "read" && peer.current && ready.current) {
      generation.current++;
      peer.current.send("interrupt");
      peer.current.send("speak", text, "manual");
      return;
    }
    end();
    setError(""); setMode(next); setAudio("Connecting");
    readText.current = text;
    let queue = Promise.resolve();
    let queued = 0;
    const seen = new Set<string>();
    async function deliver(id: string, body: string, epoch: number) {
      if (peer.current !== media) return;
      if (!input.current) throw new Error("The composer is unavailable. Check the chat before continuing.");
      const request = { turn: id, comment: undefined as IssueComment | undefined };
      pending.current = request;
      if (next === "call") setAgentState("Thinking");
      try {
        // A queued transcript may outlive its worker or its company settings.
        // Recheck admission before giving it to the native composer.
        const current = await action({ op: "available", agent }) as Preferences;
        if (peer.current !== media) return;
        if (!current.enabled || !(next === "dictate" ? current.dictation : current.continuous)) {
          end();
          return;
        }
        if (!input.current) throw new Error("The composer is unavailable. Check the chat.");
        const draft = next === "dictate" || !current.autoSend;
        await input.current(body, id, draft);
        if (draft || peer.current !== media) return;
        if (!request.comment) throw new Error("Message not confirmed. Check the conversation before resending.");
        setAgentState("Working");
        const reply = await finalReply(request.comment, agent, media.abort.signal);
        if (current.autoPlayback && peer.current === media && epoch === generation.current) media.send("speak", spokenMarkdown(reply));
      } finally {
        if (pending.current === request) pending.current = null;
        if (peer.current === media) setAgentState("");
      }
    }
    function event(e: SpeechEvent) {
      if (peer.current !== media) return;
      if (e.type === "ready") {
        clearTimeout(timer.current);
        ready.current = true; setAudio("");
        if (next === "read") media.send("speak", readText.current, "manual");
      } else if (e.type === "interrupted") {
        generation.current++;
        setAudio("");
      } else if (e.type === "audio") {
        setAudio(e.state === "speaking" ? "Speaking" : e.state === "transcribing" ? "Transcribing" : "");
      } else if (e.type === "playback-blocked") {
        setBlocked(true);
      } else if (e.type === "lost" || e.type === "revoked") {
        end(); setError("Voice disconnected. Reconnect to continue this chat.");
      } else if (e.type === "dictation" && e.text && e.id && next !== "read" && !seen.has(e.id)) {
        seen.add(e.id);
        if (queued >= 4) { setError("Wait for this turn, then speak again."); return; }
        queued++;
        const epoch = generation.current, id = e.id, body = e.text;
        queue = queue.then(() => deliver(id, body, epoch)).catch(err => {
          if (peer.current === media) { end(); setError(err instanceof Error ? err.message : "Voice turn failed."); }
        }).finally(() => { queued--; });
      }
    }
    const media = new MediaPeer(action, agent, event);
    peer.current = media;
    timer.current = window.setTimeout(() => {
      if (peer.current === media) { end(); setError("Could not connect to local speech. Check tailnet media access."); }
    }, 45000);
    void media.connect(next).catch(err => {
      if (peer.current === media) { end(); setError(err instanceof Error ? err.message : "Could not connect."); }
    });
  }
  const value: Voice | null = settings?.enabled ? {
    settings,
    mode, state: audio || agentState || (mode === "read" ? "Playback ready" : "Listening"), error, muted, blocked,
    start, bind: cb => { input.current = cb; },
    read: (run, comment) => {
      if (!issue) return;
      readRequest.current?.abort();
      const request = new AbortController();
      readRequest.current = request;
      void publishedReply(company, issue, agent, run, request.signal, comment).then(reply => {
        if (request.signal.aborted) return;
        const text = spokenMarkdown(reply);
        if (!text) throw new Error("This reply has no text to read aloud.");
        start("read", text);
      }).catch(err => {
        if (!request.signal.aborted) setError(err instanceof Error ? err.message : "Reply unavailable.");
      });
    },
    saved: comment => {
      if (comment.companyId !== company || comment.authorUserId !== user) return;
      if (pending.current && pending.current.turn === comment.clientRequestId) {
        pending.current.comment = comment;
        return;
      }
      // Typed messages sent during a call get the same publication checks.
      const media = peer.current;
      if (!settings.autoPlayback || !media || mode !== "call" || !ready.current) return;
      const epoch = ++generation.current;
      setAgentState("Working");
      void finalReply(comment, agent, media.abort.signal).then(reply => {
        if (peer.current === media && generation.current === epoch) media.send("speak", spokenMarkdown(reply));
      }).catch(err => {
        if (peer.current === media) setError(err instanceof Error ? err.message : "Reply unavailable.");
      }).finally(() => {
        if (peer.current === media && !pending.current) setAgentState("");
      });
    },
    toggleMute: () => { peer.current?.mute(!muted); setMuted(!muted); },
    play: () => { void peer.current?.audio.play().then(() => setBlocked(false)).catch(() => setBlocked(true)); },
  } : null;
  useLayoutEffect(() => {
    const saved = (e: Event) => value?.saved((e as CustomEvent<IssueComment>).detail);
    if (value) controllers.set(events, value);
    else controllers.delete(events);
    events.dispatchEvent(new Event("voice.controls"));
    events.addEventListener("submitted", saved);
    return () => {
      events.removeEventListener("submitted", saved);
      controllers.delete(events);
      events.dispatchEvent(new Event("voice.controls"));
    };
  }, [events, value]);
  return <>
    {value && mode && <aside aria-label="Active voice session" style={panelStyle}
      className="z-50 flex flex-wrap items-center gap-1 rounded-lg border bg-popover p-2 text-popover-foreground shadow-md">
      <VoiceStatus stream={ready.current ? peer.current?.microphoneStream : undefined}
        state={value.state} dictating={mode === "dictate"} muted={muted} />
      {mode !== "read" && <Button type="button" size="sm" variant="ghost" onClick={value.toggleMute}>{muted ? <MicOff /> : <Mic />}{muted ? "Unmute" : "Mute"}</Button>}
      <Button type="button" size="sm" variant="ghost" onClick={() => {
        readRequest.current?.abort();
        generation.current++;
        if (ready.current) peer.current?.send("interrupt");
      }}><Square />Interrupt audio</Button>
      <Button type="button" size="sm" variant="outline" onClick={end}><PhoneOff />End voice</Button>
      {blocked && <Button type="button" size="sm" onClick={value.play}>Enable playback</Button>}
    </aside>}
  </>;
}

function VoiceComposer({ chat, onInput, disabled }: { chat: Chat; onInput: Input; disabled: boolean }) {
  const voice = useVoice(chat);
  useLayoutEffect(() => {
    voice?.bind(onInput);
    return () => voice?.bind(null);
  }, [voice, onInput]);
  if (!voice) return null;
  return <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Chat voice controls">
    {!voice.mode ? <>
      {voice.settings.dictation && <Button type="button" size="icon-sm" variant="ghost" disabled={disabled} title="Dictate into message" aria-label="Dictate into message" onClick={() => voice.start("dictate")}><Mic size={16} /></Button>}
      {voice.settings.continuous && <Button type="button" size="icon-sm" variant="ghost" disabled={disabled} title={voice.settings.autoSend ? "Start voice conversation · auto-send" : "Start voice conversation · draft only"} aria-label="Start voice conversation" onClick={() => voice.start("call")}><Headphones size={16} /></Button>}
    </> : null}
    {voice.error && <span role="alert" className="text-xs text-destructive">{voice.error}</span>}
  </div>;
}

export function ReplyAction({ placement, chat, run, comment }: Slot) {
  return placement === "reply" && chat && run && comment ? <Reader chat={chat} run={run} comment={comment} /> : null;
}
function Reader({ chat, run, comment }: { chat: Chat; run: string; comment: string }) {
  const voice = useVoice(chat);
  return voice?.settings.readAloud && <Button type="button" size="icon-sm" variant="ghost" title="Read aloud" aria-label="Read aloud"
    onClick={() => voice.read(run, comment)}><Volume2 size={16} /></Button>;
}

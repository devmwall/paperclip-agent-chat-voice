import type { PluginActionFn } from "@paperclipai/plugin-sdk/ui";
export type SpeechEvent = { type: string; text?: string; id?: string; state?: string | null };

/** One explicit user gesture owns the microphone, remote audio element and data channel. */
export class MediaPeer {
  readonly pc = new RTCPeerConnection({ iceServers: [] });
  readonly channel = this.pc.createDataChannel("local-speech");
  readonly abort = new AbortController();
  readonly audio = new Audio();
  private stream?: MediaStream;
  private muted = false;
  private heartbeat?: number;
  get microphoneStream() { return this.stream; }
  constructor(private action: PluginActionFn, private agent: string, private event: (e: SpeechEvent) => void) {
    this.pc.ontrack = ({ track }) => {
      this.audio.srcObject = new MediaStream([track]);
      void this.audio.play().catch(() => this.event({ type: "playback-blocked" }));
    };
    this.channel.onmessage = ({ data }) => {
      if (typeof data !== "string" || !data.startsWith("{")) return;
      const message = JSON.parse(data);
      if (message.type === "ready") {
        this.heartbeat = window.setInterval(() => {
          if (this.channel.readyState === "open") this.channel.send("ping");
        }, 2000);
      }
      this.event(message);
    };
    this.channel.onclose = () => { if (!this.abort.signal.aborted) this.event({ type: "lost" }); };
    this.pc.onconnectionstatechange = () => {
      if (["failed", "disconnected"].includes(this.pc.connectionState)) this.event({ type: "lost" });
    };
  }
  async connect(mode: "dictate" | "read" | "call") {
    if (mode !== "read") {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      } });
      if (this.abort.signal.aborted) {
        this.stream.getTracks().forEach(t => t.stop());
        return;
      }
      const track = this.stream.getAudioTracks()[0];
      track.enabled = !this.muted;
      this.pc.addTrack(track, this.stream);
    } else {
      this.pc.addTransceiver("audio", { direction: "recvonly" });
    }
    await this.pc.setLocalDescription(await this.pc.createOffer());
    if (this.pc.iceGatheringState !== "complete") {
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error("Media candidate gathering timed out")), 6000);
        this.pc.onicegatheringstatechange = () => {
          if (this.pc.iceGatheringState === "complete") { clearTimeout(timeout); resolve(); }
        };
      });
    }
    this.abort.signal.throwIfAborted();
    const data = await this.action({ op: "offer", agent: this.agent, mode, sdp: this.pc.localDescription!.sdp });
    this.abort.signal.throwIfAborted();
    await this.pc.setRemoteDescription(data as RTCSessionDescriptionInit);
  }
  mute(muted: boolean) {
    this.muted = muted;
    this.stream?.getAudioTracks().forEach(t => { t.enabled = !muted; });
  }
  send(type: string, text?: string, reason: "auto" | "manual" = "auto") {
    if (this.channel.readyState !== "open") throw new Error("Voice connection is closed");
    // SCTP messages have a negotiated byte ceiling; retain order and every
    // paragraph even when a published answer is longer than one message.
    if (type === "speak" && text) {
      let rest = text;
      while (rest.length > 6000) {
        const space = rest.lastIndexOf(" ", 6000);
        let end = space > 3000 ? space + 1 : 6000;
        if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
        this.channel.send(JSON.stringify({ type, reason, text: rest.slice(0, end) }));
        rest = rest.slice(end);
      }
      if (rest) this.channel.send(JSON.stringify({ type, reason, text: rest }));
    } else this.channel.send(JSON.stringify({ type }));
  }
  close() {
    this.abort.abort();
    clearInterval(this.heartbeat);
    this.stream?.getTracks().forEach(t => t.stop());
    this.audio.pause();
    this.audio.srcObject = null;
    this.channel.close();
    this.pc.close();
  }
}

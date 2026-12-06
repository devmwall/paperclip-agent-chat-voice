import { useEffect, useState } from "react";

const bars = [4, 6, 8, 10, 12, 14];

export function VoiceStatus({ stream, state, dictating, muted }: {
  stream?: MediaStream; state: string; dictating: boolean; muted: boolean;
}) {
  const [level, setLevel] = useState<number | null>(null);
  useEffect(() => {
    setLevel(null);
    if (!stream) return;
    let context: AudioContext | undefined;
    let timer: number | undefined;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      // Tap the existing microphone track. Never connect it to the speakers.
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const track = stream.getAudioTracks()[0];
      let peak = 0;
      void context.resume().catch(() => {});
      timer = window.setInterval(() => {
        if (context?.state !== "running" || track.readyState !== "live") {
          peak = 0;
          setLevel(null);
          return;
        }
        if (track.enabled && !track.muted) {
          analyser.getFloatTimeDomainData(samples);
          let energy = 0;
          for (const sample of samples) energy += sample * sample;
          peak = Math.max(Math.sqrt(energy / samples.length), peak * 0.5);
        } else {
          peak = 0;
        }
        // A logarithmic scale makes quiet speech visible as well as loud speech.
        const steps = Math.round((20 * Math.log10(peak) + 58) / 8);
        setLevel(Math.max(0, Math.min(bars.length, steps)));
      }, 80);
    } catch {
      // Input metering is optional; capture and transcription can still work.
    }
    return () => {
      window.clearInterval(timer);
      if (context) void context.close().catch(() => {});
    };
  }, [stream]);

  const shown = muted ? 0 : level;
  let label = state;
  if (muted) label = state === "Listening" ? "Muted" : `${state} · Muted`;
  else if (stream && shown && state === "Listening") label = "Picking up sound";
  return <span className="inline-flex items-center gap-1 px-1 text-xs text-muted-foreground">
    {stream && shown !== null && <span role="meter" aria-label="Microphone input level"
      aria-valuemin={0} aria-valuemax={bars.length} aria-valuenow={shown}
      aria-valuetext={muted ? "Muted" : shown ? `${shown} of ${bars.length}` : "Quiet"}
      style={{ display: "inline-flex", gap: 2, height: 14, alignItems: "center" }}>
      {bars.map((height, i) => <span key={height} aria-hidden="true" style={{
        width: 3, height, borderRadius: 2, background: "currentColor", opacity: i < shown ? 1 : 0.2,
      }} />)}
    </span>}
    <span role="status">{dictating && "Dictation · "}{label}</span>
  </span>;
}

import os
import time
from pathlib import Path

from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.audio.vad.vad_analyzer import VADParams
from pipecat.frames.frames import (BotStartedSpeakingFrame, BotStoppedSpeakingFrame,
                                  TranscriptionFrame, TTSAudioRawFrame, TTSSpeakFrame,
                                  VADUserStartedSpeakingFrame, VADUserStoppedSpeakingFrame)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.audio.vad_processor import VADProcessor
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.services.kokoro.tts import KokoroTTSService
from pipecat.services.whisper.stt import WhisperSTTService
from pipecat.transports.base_transport import TransportParams
from pipecat.transports.smallwebrtc.transport import SmallWebRTCTransport
from pipecat.workers.runner import WorkerRunner


class SessionProcessor(FrameProcessor):
    def __init__(self, chat):
        super().__init__()
        self.chat = chat

    async def speak(self, text):
        await self.push_frame(TTSSpeakFrame(text=text))

    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        if isinstance(frame, VADUserStartedSpeakingFrame) and direction == FrameDirection.DOWNSTREAM:
            await self.chat.interrupt()
        elif isinstance(frame, VADUserStoppedSpeakingFrame) and direction == FrameDirection.DOWNSTREAM:
            self.chat.audio_state = "transcribing"
        elif isinstance(frame, TranscriptionFrame) and direction == FrameDirection.DOWNSTREAM:
            # Segmented Whisper emits one completed result per PCM segment;
            # finalized=False can also mean a *later* segment is already queued.
            if frame.text.strip():
                self.chat.submit(frame.text.strip())
            self.chat.audio_state = None
        elif isinstance(frame, BotStartedSpeakingFrame):
            self.chat.audio_state = "speaking"
        elif isinstance(frame, BotStoppedSpeakingFrame) and self.chat.audio_state == "speaking":
            self.chat.audio_state = None
        await self.push_frame(frame, direction)


def build_worker(connection, chat, voice, *, capture=True, media_controls=False,
                 stt_provider="whisper", tts_provider="kokoro", auto_send_pause=None):
    models = Path(os.environ["VOICE_MODELS"])
    model = models / "kokoro-v1.0.int8.onnx"
    voices = models / "voices-v1.0.bin"
    from providers import EspeakTTS, PocketSphinxSTT

    class TimedWhisper(WhisperSTTService):
        async def run_stt(self, audio):
            start = time.monotonic()
            try:
                async for frame in super().run_stt(audio):
                    yield frame
            finally:
                chat.measure("transcription", start)
                if chat.audio_state == "transcribing":
                    chat.audio_state = None

    class TimedKokoro(KokoroTTSService):
        async def run_tts(self, text, context_id):
            start = time.monotonic()
            first = True
            async for frame in super().run_tts(text, context_id):
                if first and isinstance(frame, TTSAudioRawFrame):
                    chat.measure("synthesisFirstAudio", start)
                    first = False
                yield frame

    transport = SmallWebRTCTransport(connection, TransportParams(
        audio_in_enabled=capture, audio_out_enabled=True))
    inputs = [transport.input()]
    if capture:
        # Keep one STT segment across thinking pauses in hands-free calls.
        # Draft-only capture still returns editable text promptly.
        stop_secs = .65 if auto_send_pause is None else auto_send_pause
        inputs.extend([
            VADProcessor(vad_analyzer=SileroVADAnalyzer(params=VADParams(stop_secs=stop_secs))),
            PocketSphinxSTT() if stt_provider == "pocketsphinx" else
            TimedWhisper(device=os.getenv("VOICE_STT_DEVICE", "cpu"),
                         compute_type=os.getenv("VOICE_STT_COMPUTE", "int8"),
                         settings=WhisperSTTService.Settings(model=str(models/"whisper"))),
        ])
    processor = SessionProcessor(chat)
    tts = (EspeakTTS(voice) if tts_provider == "espeak-ng" else
           TimedKokoro(model_path=str(model), voices_path=str(voices),
                       settings=KokoroTTSService.Settings(voice=voice)))
    worker = PipelineWorker(Pipeline([*inputs, processor, tts, transport.output()]),
                            params=PipelineParams(audio_in_sample_rate=16000, audio_out_sample_rate=24000),
                            idle_timeout_secs=600, enable_turn_tracking=False,
                            enable_rtvi=False if media_controls else None)
    chat.processor = processor
    chat.worker = worker

    if media_controls:
        @transport.event_handler("on_client_connected")
        async def ready(*_):
            connection.send_app_message({"type": "ready"})

        @transport.event_handler("on_app_message")
        async def control(_, message, sender):
            if not isinstance(message, dict):
                return
            if message.get("type") == "interrupt":
                await chat.interrupt()
            elif message.get("type") == "speak":
                text = message.get("text")
                if chat.can_play(message.get("reason")) and isinstance(text, str) and 0 < len(text) <= 20000:
                    await processor.speak(text)

    @transport.event_handler("on_client_disconnected")
    async def disconnected(*_):
        await worker.cancel()

    async def run():
        runner = WorkerRunner(handle_sigint=False)
        try:
            await runner.add_workers(worker)
            await runner.run()
        finally:
            if chat.processor is processor:
                chat.processor = None
                chat.worker = None
                chat.audio_state = None
                chat.generation += 1
            await connection.disconnect()

    return run()

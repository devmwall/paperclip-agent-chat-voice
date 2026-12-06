"""Additional offline providers. All audio travels in memory."""
import asyncio
import io
import wave

from pipecat.frames.frames import TranscriptionFrame, TTSAudioRawFrame
from pipecat.services.stt_service import SegmentedSTTService
from pipecat.services.tts_service import TTSService
from pipecat.utils.time import time_now_iso8601


class PocketSphinxSTT(SegmentedSTTService):
    @property
    def wants_wav_segments(self):
        return False

    def __init__(self):
        from pocketsphinx import Decoder
        super().__init__()
        self.decoder = Decoder(samprate=16000, loglevel="ERROR")

    def decode(self, audio):
        self.decoder.start_utt()
        self.decoder.process_raw(audio, False, True)
        self.decoder.end_utt()
        result = self.decoder.hyp()
        return result.hypstr if result else ""

    async def run_stt(self, audio):
        text = await asyncio.to_thread(self.decode, audio)
        if text:
            yield TranscriptionFrame(text, self._user_id, time_now_iso8601())


class EspeakTTS(TTSService):
    def __init__(self, voice):
        super().__init__(push_start_frame=True, push_stop_frame=True, sample_rate=22050)
        self.voice_name = voice

    async def run_tts(self, text, context_id):
        proc = await asyncio.create_subprocess_exec(
            "/usr/bin/espeak-ng", "--stdout", "--stdin", "-b", "1", "-v", self.voice_name,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        try:
            data, _ = await proc.communicate(text.encode())
            if proc.returncode:
                raise RuntimeError("eSpeak NG synthesis failed")
            with wave.open(io.BytesIO(data), "rb") as wav:
                while chunk := wav.readframes(2048):
                    yield TTSAudioRawFrame(audio=chunk, sample_rate=wav.getframerate(),
                                           num_channels=wav.getnchannels(), context_id=context_id)
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()

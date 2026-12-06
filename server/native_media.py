"""Private media worker. Paperclip owns all chat reads, writes and agent dispatch."""
import asyncio
import ipaddress
import json
import os
import uuid
from importlib.util import find_spec
from typing import Literal
from contextlib import asynccontextmanager
from pathlib import Path

import aioice.ice
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from loguru import logger
from pipecat.transports.smallwebrtc.request_handler import SmallWebRTCRequest, SmallWebRTCRequestHandler
from pydantic import BaseModel, Field

from audio import build_worker


class Providers(BaseModel):
    stt: Literal["whisper", "pocketsphinx"] = "whisper"
    tts: Literal["kokoro", "espeak-ng"] = "kokoro"


class Offer(Providers):
    owner: uuid.UUID
    agent: uuid.UUID
    capture: bool
    voice: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    readAloud: bool
    autoPlayback: bool
    autoSendPauseSeconds: float | None = Field(default=None, ge=0.5, le=10)
    sdp: str = Field(min_length=1, max_length=65536)


class Media:
    def __init__(self, connection, offer):
        self.connection = connection
        self.offer = offer
        self.processor = self.worker = None
        self.generation = 0
        self._state = None

    def can_play(self, reason):
        return ((reason == "manual" and self.offer.readAloud) or
                (reason == "auto" and self.offer.autoPlayback))

    @property
    def audio_state(self):
        return self._state

    @audio_state.setter
    def audio_state(self, state):
        self._state = state
        self.connection.send_app_message({"type": "audio", "state": state})

    def measure(self, stage, start):
        pass  # No transcripts, audio or per-turn telemetry is persisted here.

    def submit(self, text):
        self.connection.send_app_message({"type": "dictation", "text": text, "id": str(uuid.uuid4())})

    async def interrupt(self):
        self.connection.send_app_message({"type": "interrupted"})
        if self.processor:
            await self.processor.broadcast_interruption()
        self.audio_state = None


def production():
    ip = ipaddress.IPv4Address(os.environ["VOICE_ICE_ADDRESS"])
    if ip not in ipaddress.ip_network("100.64.0.0/10"):
        raise ValueError("Native media requires a tailnet address")
    aioice.ice.get_host_addresses = lambda use_ipv4, use_ipv6: [str(ip)] if use_ipv4 else []
    tasks = set()
    owners = {}
    lock = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(_):
        yield
        for task in list(tasks):
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None, lifespan=lifespan)

    @app.post("/health")
    async def health(config: Providers):
        models = Path(os.environ["VOICE_MODELS"])
        stt_ok = ((models/"whisper/model.bin").is_file() if config.stt == "whisper"
                  else find_spec("pocketsphinx") is not None)
        tts_ok = (all((models/p).is_file() for p in ("kokoro-v1.0.int8.onnx", "voices-v1.0.bin"))
                  if config.tts == "kokoro" else os.access("/usr/bin/espeak-ng", os.X_OK))
        if not stt_ok or not tts_ok:
            raise HTTPException(503, "Selected local speech provider unavailable")
        return {"ready": True, "stt": config.stt, "tts": config.tts, "peers": len(tasks)}

    @app.post("/lifetime/{owner}")
    async def lifetime(owner: uuid.UUID):
        if owner in owners:
            raise HTTPException(409)
        peers = owners[owner] = {}

        async def stream():
            try:
                while True:
                    yield b".\n"
                    await asyncio.sleep(1)
            finally:
                owners.pop(owner, None)
                for task, peer in list(peers.items()):
                    peer.send_app_message({"type": "revoked"})
                    task.cancel()
        return StreamingResponse(stream(), media_type="application/octet-stream")

    @app.post("/offer")
    async def offer(data: Offer):
        # The socket is accessible only to the authenticated Paperclip worker.
        access = json.loads(Path(os.getenv("VOICE_ACCESS_FILE", "/etc/paperclip-voice/access.json")).read_text())
        agent = str(data.agent)
        if agent not in access.get("nativeAgents", []) or agent not in access["agents"]:
            raise HTTPException(403)
        handler = SmallWebRTCRequestHandler(ice_servers=[])

        async def connected(connection):
            peers = owners.get(data.owner)
            if peers is None:
                await connection.disconnect()
                raise HTTPException(403)
            async def run():
                try:
                    async with asyncio.timeout(3600):
                        await build_worker(connection, Media(connection, data), data.voice, capture=data.capture,
                                           media_controls=True, stt_provider=data.stt, tts_provider=data.tts,
                                           auto_send_pause=data.autoSendPauseSeconds)
                except Exception as exc:
                    logger.warning("Native media stopped: {}", type(exc).__name__)
                finally:
                    await connection.disconnect()
            task = asyncio.create_task(run())
            tasks.add(task)
            peers[task] = connection
            task.add_done_callback(lambda done: peers.pop(done, None))
            task.add_done_callback(tasks.discard)

        async with lock:
            if data.owner not in owners:
                raise HTTPException(403)
            if len(tasks) >= 3:
                raise HTTPException(429, "End another voice session first")
            return await handler.handle_web_request(SmallWebRTCRequest(sdp=data.sdp, type="offer"), connected)

    return app

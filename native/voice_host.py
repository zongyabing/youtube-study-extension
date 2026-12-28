"""One native messaging connection per reader/video. No network or persistent audio."""
import base64
import json
import math
from pathlib import Path
import struct
import sys
import numpy as np
from voice_engine import VoiceEngine, RATE

MODELS = Path(__file__).resolve().parent / "models"


def read_block(stream, video_id):
    header = stream.read(4)
    if not header:
        return None
    size, = struct.unpack("<I", header)
    if not 0 < size <= 300_000:
        raise ValueError("invalid voice packet")
    packet = json.loads(stream.read(size))
    if packet.get("videoId") != video_id or packet.get("sampleRate") != RATE:
        raise ValueError("mismatched voice session")
    raw = base64.b64decode(packet["pcm"], validate=True)
    if not RATE // 2 <= len(raw) <= 14 * RATE or len(raw) % 2:
        raise ValueError("invalid PCM sample count")
    start, end = float(packet["start"]), float(packet["end"])
    rate = (end - start) * (2 * RATE / len(raw))
    if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end
            and 0.1 <= rate <= 8):
        raise ValueError("invalid clock")
    return np.frombuffer(raw, dtype="<i2").astype("f") / 32768, start, end


def serve(video_id, send):
    engine = VoiceEngine(MODELS / "segmentation.onnx", MODELS / "embedding.onnx")
    retry_from = None
    send(kind="ready")
    while True:
        block = read_block(sys.stdin.buffer, video_id)
        if block is None:
            return
        samples, start, end = block
        # Only reconsider an uncertain tail. Replacing already clear, short
        # replies with a later majority vote loses real handoffs.
        turns = engine.process(samples, start=start, end=end, revisit=retry_from is not None)
        first = start if retry_from is None else max(engine.patch_start, retry_from)
        turns = [dict(t, start=max(t["start"], first)) for t in turns if t["end"] > first]
        retry_from = None
        for t in reversed(turns):
            if t["confidence"] > .5 or t["start"] < start:
                break
            retry_from = t["start"]
        send(kind="voices", start=first, end=end, turns=turns)

"""Local, video-scoped speaker turns from mono 16 kHz audio.

The anonymous A/B anchors and short tail exist in RAM only. Use one instance per
serial audio stream and call reset() when changing videos. Never pass captions.
"""

import math
import subprocess
from pathlib import Path

import numpy as np
import sherpa_onnx as so


RATE = 16000
CONTEXT = 6 * RATE
BLOCK = 49152  # 3.072 s, one live capture packet


def _restore_tempo(samples, speed):
    """Undo fast, pitch-preserving browser playback in memory when available."""
    ffmpeg = "/opt/homebrew/bin/ffmpeg"
    if not 1.35 <= speed <= 2.1 or len(samples) < RATE // 2 or not Path(ffmpeg).is_file():
        return samples
    try:
        restored = subprocess.run(
            [ffmpeg, "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe",
             "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0",
             "-af", f"atempo={max(.5, 1 / speed):.6f}", "-f", "f32le", "pipe:1"],
            input=samples.astype("<f4", copy=False).tobytes(), stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=2, check=True)
        shifted = np.frombuffer(restored.stdout, dtype="<f4")
        if len(samples) < len(shifted) <= len(samples) * 2.1:
            return shifted
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return samples


def _unit(vector):
    vector = np.asarray(vector, dtype=np.float32)
    norm = np.linalg.norm(vector)
    return vector / norm if norm > 1e-8 and np.isfinite(norm) else None


def _clean_ranges(turns, speaker):
    """Remove other voices before pooling audio for a speaker embedding."""
    ranges = [(a, b) for a, b, label, _ in turns if label == speaker]
    for start, stop, label, _ in turns:
        if label == speaker:
            continue
        remaining = []
        for a, b in ranges:
            if b <= start or a >= stop:
                remaining.append((a, b))
            else:
                if start > a:
                    remaining.append((a, start))
                if stop < b:
                    remaining.append((stop, b))
        ranges = remaining
    return sorted(ranges, key=lambda t: t[1] - t[0], reverse=True)


class VoiceEngine:
    """Diarize and reconcile local speaker clusters over chunks or seeks."""

    def __init__(self, segmentation_model_path, embedding_model_path):
        for path in (segmentation_model_path, embedding_model_path):
            if not Path(path).is_file() or Path(path).stat().st_size < 10000:
                raise FileNotFoundError(f"Missing or incomplete voice model: {path}")
        embedding = so.SpeakerEmbeddingExtractorConfig(
            model=str(embedding_model_path), num_threads=1, provider="cpu")
        config = so.OfflineSpeakerDiarizationConfig(
            segmentation=so.OfflineSpeakerSegmentationModelConfig(
                pyannote=so.OfflineSpeakerSegmentationPyannoteModelConfig(
                    model=str(segmentation_model_path), window_shift_ratio=0.15),
                num_threads=1, provider="cpu"),
            embedding=embedding,
            clustering=so.FastClusteringConfig(
                num_clusters=-1, threshold=0.5, compute_confidence=True),
            min_duration_on=0.23, min_duration_off=0.18)
        if not config.validate():
            raise ValueError("Invalid speaker model configuration")
        self._diarizer = so.OfflineSpeakerDiarization(config)
        if self._diarizer.sample_rate != RATE:
            raise ValueError("The speaker model requires a different sample rate")
        self._extractor = so.SpeakerEmbeddingExtractor(embedding)
        self.reset()

    def reset(self):
        self._anchors = {}
        self._tail = np.empty(0, dtype=np.float32)
        self._last_end = None
        self._last_speed = None

    def _embed(self, samples, ranges):
        parts, size = [], 0
        for a, b in ranges:
            if b - a < 0.20:
                continue
            part = samples[round(a * RATE):round(b * RATE)][:8 * RATE - size]
            parts.append(part)
            size += len(part)
            if size >= 8 * RATE:
                break
        duration = size / RATE
        if duration < 0.5:
            return None, duration
        stream = self._extractor.create_stream()
        stream.accept_waveform(RATE, np.concatenate(parts))
        stream.input_finished()
        if not self._extractor.is_ready(stream):
            return None, duration
        return _unit(self._extractor.compute(stream)), duration

    def _identify(self, samples, turns):
        # Native cluster numbers are local to a window and can swap at any cut.
        labels = list(dict.fromkeys(t[2] for t in turns))
        features = {k: self._embed(samples, _clean_ranges(turns, k)) for k in labels}
        main = sorted(labels, key=lambda k: -features[k][1])[:2]
        main.sort(key=labels.index)
        assigned = {}
        anchors = self._anchors

        def score(k, speaker):
            vector, duration = features[k]
            if speaker not in anchors or vector is None:
                return 0.0
            return float(anchors[speaker] @ vector) * min(1, duration / 1.5)

        if len(main) == 2:
            left, right = main
            same = score(left, "A") + score(right, "B")
            flip = score(left, "B") + score(right, "A")
            assigned[left], assigned[right] = "BA" if flip > same else "AB"
        elif main:
            k = main[0]
            vector, duration = features[k]
            if not anchors:
                assigned[k] = "A"
            elif len(anchors) == 1:
                known = next(iter(anchors))
                other = "B" if known == "A" else "A"
                different = (vector is not None and duration >= 1.25
                             and float(anchors[known] @ vector) < 0.31)
                assigned[k] = other if different else known
            else:
                assigned[k] = max(anchors, key=lambda speaker: score(k, speaker))

        # Ignore short, uncertain replies when updating a known voice. Extra
        # local clusters are mapped conservatively but never train the anchors.
        # A single analysis window (<10 s) or a single cluster has no
        # between-cluster confidence in sherpa-onnx (zero sentinel). Use
        # clean speech length, similarity to previous anchors and the
        # margin to the competing voice as a local reliability estimate.
        reliability = {}
        previous = dict(anchors)
        for k in main:
            speaker = assigned[k]
            vector, duration = features[k]
            old = previous.get(speaker)
            if vector is None or duration < 0.8:
                reliability[k] = 0.45
                continue
            rival = previous.get("B" if speaker == "A" else "A")
            if rival is None:
                rival = next((features[j][0] for j in main if j != k), None)
            similarity = float(old @ vector) if old is not None else None
            other = float(rival @ vector) if rival is not None else None
            evidence = min(1., duration / 3.)
            if similarity is None:
                # A new voice can be supported by long unambiguous speech,
                # but a near duplicate of an existing voice is uncertain.
                quality = 0.56 + 0.22 * evidence
                if other is not None and other > 0.70:
                    quality = 0.45
            else:
                quality = min(0.97, 0.38 + 0.48 * similarity + 0.12 * evidence)
                if similarity < 0.26 or (other is not None and similarity - other < 0.05):
                    quality = 0.44
            reliability[k] = quality
            if quality <= 0.5:
                continue
            if old is None:
                anchors[speaker] = vector
            elif duration >= 1.3 and similarity >= 0.37:
                anchors[speaker] = _unit(old * 0.8 + vector * 0.2)
        for k in labels:
            if k not in assigned:
                assigned[k] = max("AB", key=lambda speaker: score(k, speaker))
                reliability[k] = 0.45
        return assigned, reliability

    def _window(self, audio):
        if len(audio) < RATE // 4 or np.max(np.abs(audio)) < 0.0001:
            return []
        result = self._diarizer.process(audio)
        turns = []
        for segment in result.sort_by_start_time():
            a, b = max(0., float(segment.start)), min(len(audio) / RATE, float(segment.end))
            if b > a:
                confidence = min(1., max(0., float(segment.confidence)))
                turns.append((a, b, segment.speaker, confidence))
        assigned, reliability = self._identify(audio, turns)
        return [(a, b, assigned[label], min(score or 1., reliability[label]))
                for a, b, label, score in turns]

    def process(self, samples, start=0., end=None, *, revisit=False):
        """Return absolute seconds on the video timeline, with possible overlap.

        'samples' is normalized float PCM. Optional 'end' corrects the timeline
        when audio has been captured at a different playback speed. Confidence
        is a relative score (0–1), not a calibrated probability.
        """
        samples = np.asarray(samples, dtype=np.float32)
        if samples.ndim != 1:
            raise ValueError("Expected mono 16 kHz PCM")
        if not len(samples):
            return []
        if not np.isfinite(samples).all():
            raise ValueError("Non-finite PCM")
        start = float(start)
        end = float(end) if end is not None else start + len(samples) / RATE
        if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end):
            raise ValueError("Invalid audio time range")
        speed = (end - start) * RATE / len(samples)
        if len(samples) <= 7 * RATE:
            samples = _restore_tempo(samples, speed)
            speed = (end - start) * RATE / len(samples)
        continuous = (self._last_end is not None and abs(start - self._last_end) < 0.12
                      and abs(speed - self._last_speed) < 0.08)
        tail = self._tail if continuous else self._tail[:0]
        audio = np.concatenate((tail, samples)) if len(tail) else samples
        # Re-evaluate the previous packet with both left and right context.
        # A short handoff at its edge may only become clear a few seconds later.
        # Never extend over a seek, a gap or a playback speed change.
        back = min(len(tail), BLOCK, round(start * RATE / speed)) if revisit else 0
        self.patch_start = max(0., round(start - back * speed / RATE, 3))
        # Use the same short analysis windows as streaming. Carry the last
        # six seconds so that cuts within a sentence have enough context.
        out = []
        for lo in range(len(tail), len(audio), BLOCK):
            hi = min(lo + BLOCK, len(audio))
            first = max(0, lo - CONTEXT)
            for a, b, speaker, confidence in self._window(audio[first:hi]):
                left = max(lo - (back if lo == len(tail) else 0), first + round(a * RATE))
                right = min(hi, first + round(b * RATE))
                if left >= right:
                    continue
                beg = round(start + (left - len(tail)) * speed / RATE, 3)
                fin = round(start + (right - len(tail)) * speed / RATE, 3)
                beg = max(self.patch_start, beg)
                if fin <= beg:
                    continue
                if (out and speaker == out[-1]["speaker"] and beg - out[-1]["end"] < 0.12
                        and (confidence > .5) == (out[-1]["confidence"] > .5)):
                    out[-1]["end"] = max(fin, out[-1]["end"])
                else:
                    out.append(dict(start=beg, end=fin, speaker=speaker,
                                    confidence=round(confidence, 3)))
        self._last_end, self._last_speed = end, speed
        self._tail = audio[-CONTEXT:].copy()
        return out

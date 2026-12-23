import { EQ_PRESETS } from './i18n';
import type { MasteringSettings, SpectralBalance, VoiceAnalysis, VoiceProfile } from '../types/studio';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export async function decodeBlobToAudioBuffer(blob: Blob): Promise<AudioBuffer> {
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = getAudioContext();
  return ctx.decodeAudioData(arrayBuffer.slice(0));
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 96): number[] {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / bars));
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(channel[j]);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  return peaks.map((p) => Math.max(0.06, Math.min(1, p / maxPeak)));
}

/**
 * Autocorrelation fundamental pitch estimation (F0 in Hz) across active voiced frames.
 */
function estimatePitchHz(samples: Float32Array, sampleRate: number): number {
  const frameSize = 2048;
  const hop = 1024;
  const minHz = 70;
  const maxHz = 360;
  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.min(Math.floor(sampleRate / minHz), frameSize - 2);
  const estimates: number[] = [];

  for (let offset = 0; offset + frameSize < samples.length && estimates.length < 40; offset += hop * 2) {
    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = samples[offset + i];
      energy += v * v;
    }
    const rms = Math.sqrt(energy / frameSize);
    if (rms < 0.03) continue; // skip silence

    let bestLag = -1;
    let bestCorr = 0;
    let zeroLag = energy || 1;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < frameSize - lag; i++) {
        corr += samples[offset + i] * samples[offset + i + lag];
      }
      const norm = corr / zeroLag;
      if (norm > bestCorr) {
        bestCorr = norm;
        bestLag = lag;
      }
    }

    if (bestCorr > 0.35 && bestLag > 0) {
      estimates.push(sampleRate / bestLag);
    }
  }

  if (estimates.length === 0) return 0;
  estimates.sort((a, b) => a - b);
  return Math.round(estimates[Math.floor(estimates.length / 2)]);
}

/**
 * Estimate spectral energy balance via Goertzel band probes over voiced audio.
 */
function computeSpectralBalance(samples: Float32Array, sampleRate: number): SpectralBalance {
  const fftSize = 1024;
  const probeBands = {
    warmth: [100, 145, 200],
    body: [350, 620, 950],
    presence: [1600, 2400, 3600],
    air: [5200, 6800, 8400],
  };

  function goertzelEnergy(segment: Float32Array, freq: number): number {
    if (freq >= sampleRate * 0.48) return 0;
    const k = Math.round((fftSize * freq) / sampleRate);
    const omega = (2 * Math.PI * k) / fftSize;
    const coeff = 2 * Math.cos(omega);
    let q0 = 0;
    let q1 = 0;
    let q2 = 0;
    for (let i = 0; i < segment.length; i++) {
      q0 = coeff * q1 - q2 + segment[i];
      q2 = q1;
      q1 = q0;
    }
    return Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff));
  }

  let w = 0;
  let b = 0;
  let p = 0;
  let a = 0;
  let counted = 0;

  for (let i = 0; i + fftSize < samples.length && counted < 28; i += fftSize * 4) {
    const seg = samples.subarray(i, i + fftSize);
    let rms = 0;
    for (let j = 0; j < seg.length; j++) rms += seg[j] * seg[j];
    if (Math.sqrt(rms / seg.length) < 0.025) continue;

    w += probeBands.warmth.reduce((sum, f) => sum + goertzelEnergy(seg, f), 0) / probeBands.warmth.length;
    b += probeBands.body.reduce((sum, f) => sum + goertzelEnergy(seg, f), 0) / probeBands.body.length;
    p += probeBands.presence.reduce((sum, f) => sum + goertzelEnergy(seg, f), 0) / probeBands.presence.length;
    a += probeBands.air.reduce((sum, f) => sum + goertzelEnergy(seg, f), 0) / probeBands.air.length;
    counted++;
  }

  if (counted === 0) {
    return { warmth: 55, body: 68, presence: 52, air: 32 };
  }

  // Compensate slightly for natural vocal roll-off
  const raw = {
    warmth: w / counted,
    body: (b / counted) * 1.15,
    presence: (p / counted) * 2.4,
    air: (a / counted) * 4.5,
  };
  const maxVal = Math.max(raw.warmth, raw.body, raw.presence, raw.air, 0.001);

  return {
    warmth: Math.round(Math.min(100, Math.max(12, (raw.warmth / maxVal) * 100))),
    body: Math.round(Math.min(100, Math.max(12, (raw.body / maxVal) * 100))),
    presence: Math.round(Math.min(100, Math.max(12, (raw.presence / maxVal) * 100))),
    air: Math.round(Math.min(100, Math.max(8, (raw.air / maxVal) * 100))),
  };
}

/**
 * Estimate speaking pace in WPM from syllable-rate envelope peaks.
 */
function estimateSpeakingWpm(samples: Float32Array, sampleRate: number): number {
  const windowSize = Math.floor(sampleRate * 0.04); // 40ms
  const envelopes: number[] = [];
  let maxEnv = 0.001;

  for (let i = 0; i + windowSize < samples.length; i += windowSize) {
    let sum = 0;
    for (let j = 0; j < windowSize; j++) {
      sum += samples[i + j] * samples[i + j];
    }
    const rms = Math.sqrt(sum / windowSize);
    envelopes.push(rms);
    if (rms > maxEnv) maxEnv = rms;
  }

  const threshold = maxEnv * 0.28;
  let peaks = 0;
  let lastPeakIdx = -4;

  for (let i = 1; i < envelopes.length - 1; i++) {
    if (
      envelopes[i] > threshold &&
      envelopes[i] >= envelopes[i - 1] &&
      envelopes[i] >= envelopes[i + 1] &&
      i - lastPeakIdx >= 3
    ) {
      peaks++;
      lastPeakIdx = i;
    }
  }

  const durationSec = Math.max(1, samples.length / sampleRate);
  const syllablesPerMin = (peaks / durationSec) * 60;
  const approxWpm = Math.round(syllablesPerMin / 1.9);
  return Math.max(105, Math.min(190, approxWpm || 140));
}

function getPitchLabel(pitchHz: number): string {
  if (pitchHz === 0) return 'Balanced';
  if (pitchHz < 120) return 'Deep / Low';
  if (pitchHz < 165) return 'Warm Mid-Low';
  if (pitchHz < 215) return 'Mid Tone';
  return 'Bright / High';
}

export async function analyzeVoiceAudio(blob: Blob): Promise<VoiceAnalysis> {
  const buffer = await decodeBlobToAudioBuffer(blob);
  const samples = buffer.getChannelData(0);

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
  }

  const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
  const rmsDb = Math.round(20 * Math.log10(Math.max(0.00001, rms)));
  const peakDb = Math.round(20 * Math.log10(Math.max(0.00001, peak)));
  const pitchHz = estimatePitchHz(samples, buffer.sampleRate);
  const estimatedWpm = estimateSpeakingWpm(samples, buffer.sampleRate);
  const spectral = computeSpectralBalance(samples, buffer.sampleRate);
  const waveformPeaks = extractWaveformPeaks(buffer, 96);

  let qualityNote = 'Good clarity for voiceover reference';
  if (buffer.duration < 4) {
    qualityNote = 'Short sample — 10–30 sec gives better pitch & tone matching';
  } else if (peakDb < -20) {
    qualityNote = 'Quiet recording — speak closer to mic for stronger tone data';
  } else if (peakDb > -0.5) {
    qualityNote = 'Very loud peaks — lower input volume slightly to avoid clipping';
  } else if (buffer.duration >= 10) {
    qualityNote = 'Strong clear sample ready for studio EQ & pace matching';
  }

  return {
    durationSec: Number(buffer.duration.toFixed(1)),
    sampleRate: buffer.sampleRate,
    pitchHz,
    pitchLabel: getPitchLabel(pitchHz),
    estimatedWpm,
    rmsDb,
    peakDb,
    spectral,
    waveformPeaks,
    qualityNote,
  };
}

/**
 * Convert AudioBuffer to standard 16-bit PCM WAV Blob (works everywhere: CapCut, Premiere, VN, YouTube).
 */
export function encodeWavBlob(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

function trimEdges(buffer: AudioBuffer, threshold = 0.015): AudioBuffer {
  const sampleRate = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  let start = 0;
  let end = ch0.length - 1;

  while (start < end && Math.abs(ch0[start]) < threshold) start++;
  while (end > start && Math.abs(ch0[end]) < threshold) end--;

  const pad = Math.floor(sampleRate * 0.08);
  start = Math.max(0, start - pad);
  end = Math.min(ch0.length - 1, end + pad);

  const length = end - start + 1;
  if (length <= Math.floor(sampleRate * 0.3)) return buffer;

  const ctx = getAudioContext();
  const trimmed = ctx.createBuffer(buffer.numberOfChannels, length, sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    trimmed.getChannelData(c).set(buffer.getChannelData(c).subarray(start, end + 1));
  }
  return trimmed;
}

function normalizeBuffer(buffer: AudioBuffer, targetPeak = 0.89): void {
  let maxAbs = 0.0001;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const abs = Math.abs(data[i]);
      if (abs > maxAbs) maxAbs = abs;
    }
  }
  const gain = Math.min(8, targetPeak / maxAbs);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.max(-0.98, Math.min(0.98, data[i] * gain));
    }
  }
}

/**
 * Full offline DSP mastering & voice-profile EQ matching pipeline.
 * Produces a genuine studio-ready 16-bit PCM WAV file in the browser.
 */
export async function masterAudioToWav(
  inputBlob: Blob,
  settings: MasteringSettings,
  targetProfile?: VoiceProfile,
): Promise<{
  wavBlob: Blob;
  durationSec: number;
  sampleRate: number;
  waveformPeaks: number[];
}> {
  let sourceBuffer = await decodeBlobToAudioBuffer(inputBlob);
  if (settings.trimSilence) {
    sourceBuffer = trimEdges(sourceBuffer);
  }

  // Combine pitch shift and speed lightly via playbackRate when requested
  const semitoneRatio = Math.pow(2, settings.pitchSemitones / 12);
  const effectiveRate = Math.max(0.6, Math.min(1.65, semitoneRatio));
  const outLength = Math.max(1, Math.ceil(sourceBuffer.length / effectiveRate));
  const sampleRate = 44100;
  const offlineLength = Math.max(1, Math.ceil((outLength / sourceBuffer.sampleRate) * sampleRate));

  const offlineCtx = new OfflineAudioContext(
    Math.min(2, sourceBuffer.numberOfChannels),
    offlineLength,
    sampleRate,
  );

  const src = offlineCtx.createBufferSource();
  src.buffer = sourceBuffer;
  src.playbackRate.value = effectiveRate;

  const preset = EQ_PRESETS[settings.eqPreset];

  // Match boost gently from profile spectral balance when 'matched' preset is selected
  let matchedWarmth = preset.warmth;
  let matchedPresence = preset.presence;
  let matchedAir = preset.air;
  if (settings.eqPreset === 'matched' && targetProfile) {
    const s = targetProfile.analysis.spectral;
    matchedWarmth = (s.warmth - 55) / 14;
    matchedPresence = (s.presence - 55) / 14;
    matchedAir = (s.air - 40) / 14;
  }

  // 1. High-pass filter (removes AC/fan rumble & mic pops)
  const highPass = offlineCtx.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = settings.highPassHz || preset.highPassHz;
  highPass.Q.value = 0.707;

  // 2. Low shelf warmth
  const lowShelf = offlineCtx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 180;
  lowShelf.gain.value = Math.max(-8, Math.min(8, matchedWarmth + settings.warmthGainDb));

  // 3. Presence clarity bell
  const presence = offlineCtx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2800;
  presence.Q.value = 1.1;
  presence.gain.value = Math.max(-8, Math.min(8, matchedPresence + settings.presenceGainDb));

  // 4. High shelf air
  const air = offlineCtx.createBiquadFilter();
  air.type = 'highshelf';
  air.frequency.value = 6500;
  air.gain.value = Math.max(-6, Math.min(6, matchedAir));

  // 5. Optional broadcast compressor
  const compressor = offlineCtx.createDynamicsCompressor();
  compressor.threshold.value = settings.compressVoice ? -20 : 0;
  compressor.knee.value = 18;
  compressor.ratio.value = settings.compressVoice ? 3.5 : 1;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.14;

  src.connect(highPass);
  highPass.connect(lowShelf);
  lowShelf.connect(presence);
  presence.connect(air);
  air.connect(compressor);
  compressor.connect(offlineCtx.destination);

  src.start(0);
  const rendered = await offlineCtx.startRendering();

  if (settings.normalizeAudio) {
    normalizeBuffer(rendered, 0.89); // ~ -1 dBTP clean broadcast peak
  }

  const wavBlob = encodeWavBlob(rendered);
  return {
    wavBlob,
    durationSec: Number(rendered.duration.toFixed(1)),
    sampleRate: rendered.sampleRate,
    waveformPeaks: extractWaveformPeaks(rendered, 96),
  };
}

export async function convertBlobToWav(blob: Blob): Promise<Blob> {
  const buffer = await decodeBlobToAudioBuffer(blob);
  return encodeWavBlob(buffer);
}

/**
 * Generate a clean SRT subtitle file timed to speaking pace for video editors.
 */
export function generateSrtContent(script: string, wpm: number, pauseMs = 350): string {
  const cleanLines = script
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Split long lines into short readable subtitle chunks (<= 11 words each)
  const cues: string[] = [];
  for (const line of cleanLines) {
    const words = line.split(/\s+/);
    for (let i = 0; i < words.length; i += 10) {
      cues.push(words.slice(i, i + 10).join(' '));
    }
  }

  const formatTime = (ms: number): string => {
    const totalSec = Math.floor(ms / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const millis = Math.floor(ms % 1000);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
  };

  const secPerWord = 60 / Math.max(85, wpm);
  let cursorMs = 0;

  return cues
    .map((cue, idx) => {
      const wordCount = cue.split(/\s+/).length;
      const durMs = Math.max(1100, Math.round(wordCount * secPerWord * 1000));
      const start = formatTime(cursorMs);
      const end = formatTime(cursorMs + durMs);
      cursorMs += durMs + pauseMs;
      return `${idx + 1}\n${start} --> ${end}\n${cue}\n`;
    })
    .join('\n');
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, seconds || 0);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function generateLocalPythonClonerScript(
  scriptText: string,
  language: string,
  sampleFileName = 'my_voice.wav',
): string {
  const safeLang = language.startsWith('hi') ? 'hi' : 'en';
  const escapedScript = scriptText.replace(/"""/g, '\\"\\"\\"').trim() || 'Hello, this is my voiceover generated for free.';

  return `"""
Svara Studio — 100% Free Local Neural Voice Cloning Script (Zero API Cost)
Uses open-source Coqui XTTS-v2 running locally on your computer or free Google Colab.

Setup (run once in terminal):
  pip install TTS torch

Place your exported voice sample next to this file as:
  ${sampleFileName}

Then run:
  python clone_voice.py
"""

from TTS.api import TTS

SCRIPT_TEXT = """${escapedScript}"""

LANGUAGE = "${safeLang}"  # 'hi' for Hindi, 'en' for English
SPEAKER_WAV = "${sampleFileName}"
OUTPUT_WAV = "voiceover_output.wav"

print("Loading free local XTTS-v2 model (first run downloads weights once)...")
tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2")

print("Generating voiceover in your voice...")
tts.tts_to_file(
    text=SCRIPT_TEXT,
    speaker_wav=SPEAKER_WAV,
    language=LANGUAGE,
    file_path=OUTPUT_WAV,
)

print(f"Done! Your free voiceover is saved to: {OUTPUT_WAV}")
`;
}

export function detectScriptLanguage(text: string): 'hi-IN' | 'en-IN' {
  // Check for Devanagari Unicode range
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi-IN';
  }
  return 'en-IN';
}

export function computeRecommendedPitch(pitchHz: number): number {
  if (!pitchHz) return 1.0;
  // Relative to ~155 Hz neutral voice
  const ratio = pitchHz / 155;
  return Number(Math.max(0.65, Math.min(1.45, 0.8 + ratio * 0.25)).toFixed(2));
}

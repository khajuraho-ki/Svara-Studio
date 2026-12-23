import { Client, handle_file } from '@gradio/client';
import {
  convertBlobToWav,
  decodeBlobToAudioBuffer,
  detectScriptLanguage,
  encodeWavBlob,
  masterAudioToWav,
} from './audioEngine';
import type { MasteringSettings, VoiceProfile } from '../types/studio';

export type CloneEngineId = 'chatterbox-multi' | 'tonyassi-xtts' | 'custom';

export interface CloneEngineOption {
  id: CloneEngineId;
  label: string;
  spaceId: string;
  supportsHindi: boolean;
  maxChunkChars: number;
  note: string;
}

export const CLONE_ENGINES: CloneEngineOption[] = [
  {
    id: 'chatterbox-multi',
    label: 'Chatterbox Multilingual (Hindi + English)',
    spaceId: 'ResembleAI/Chatterbox-Multilingual-TTS',
    supportsHindi: true,
    maxChunkChars: 240,
    note: 'Best free zero-shot cloning for Hindi, Hinglish & English',
  },
  {
    id: 'tonyassi-xtts',
    label: 'XTTS Voice Clone (Backup Space)',
    spaceId: 'tonyassi/voice-clone',
    supportsHindi: false,
    maxChunkChars: 240,
    note: 'Backup open-source XTTS clone server (primarily English)',
  },
  {
    id: 'custom',
    label: 'My Free Colab / Local Server URL',
    spaceId: '',
    supportsHindi: true,
    maxChunkChars: 260,
    note: 'Paste your own free Google Colab *.gradio.live or http://127.0.0.1:7860 link',
  },
];

export interface CloneProgressEvent {
  stage: 'preparing' | 'connecting' | 'generating' | 'mastering' | 'done';
  message: string;
  chunkIndex?: number;
  totalChunks?: number;
}

export interface CloneResult {
  wavBlob: Blob;
  durationSec: number;
  sampleRate: number;
  waveformPeaks: number[];
  chunksGenerated: number;
  engineLabel: string;
}

/**
 * Split long narration scripts into natural sentence-boundary chunks
 * so free voice-cloning models stay within per-call character limits.
 */
export function splitScriptIntoChunks(text: string, maxChars = 240): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const para of paragraphs) {
    // Split on English/Hindi sentence terminators (., !, ?, ।)
    const sentences = para
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let current = '';
    for (const sentence of sentences) {
      if ((current + ' ' + sentence).trim().length <= maxChars) {
        current = current ? `${current} ${sentence}` : sentence;
      } else {
        if (current) chunks.push(current);
        if (sentence.length <= maxChars) {
          current = sentence;
        } else {
          // Hard split very long single sentences on word boundaries
          const words = sentence.split(/\s+/);
          let buf = '';
          for (const w of words) {
            if ((buf + ' ' + w).trim().length <= maxChars) {
              buf = buf ? `${buf} ${w}` : w;
            } else {
              if (buf) chunks.push(buf);
              buf = w;
            }
          }
          current = buf;
        }
      }
    }
    if (current) chunks.push(current);
  }

  return chunks;
}

/**
 * Prepare a clean <= 20 sec WAV reference audio file from the saved voice profile.
 */
async function prepareReferenceWav(profile: VoiceProfile): Promise<File> {
  const decoded = await decodeBlobToAudioBuffer(profile.audioBlob);
  const maxRefSec = 20;
  let wavBlob: Blob;

  if (decoded.duration <= maxRefSec) {
    wavBlob = await convertBlobToWav(profile.audioBlob);
  } else {
    const targetLen = Math.floor(decoded.sampleRate * maxRefSec);
    const offline = new OfflineAudioContext(1, targetLen, decoded.sampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const sliced = await offline.startRendering();
    wavBlob = encodeWavBlob(sliced);
  }

  const safeName = profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'reference_voice';
  return new File([wavBlob], `${safeName}.wav`, { type: 'audio/wav' });
}

/**
 * Extract downloadable audio Blob from Gradio predict() response payload.
 */
async function extractAudioBlobFromGradioResult(
  data: unknown,
  baseOrigin?: string,
): Promise<Blob> {
  const arr = Array.isArray(data) ? data : [data];
  const candidate = arr[0];

  if (!candidate) {
    throw new Error('Clone engine returned an empty audio response.');
  }

  let audioUrl = '';
  if (typeof candidate === 'string') {
    audioUrl = candidate;
  } else if (typeof candidate === 'object' && candidate !== null) {
    const obj = candidate as { url?: string; path?: string };
    if (obj.url) {
      audioUrl = obj.url;
    } else if (obj.path && baseOrigin) {
      audioUrl = `${baseOrigin.replace(/\/$/, '')}/gradio_api/file=${obj.path}`;
    }
  }

  if (!audioUrl) {
    throw new Error('Could not locate generated audio URL in engine response.');
  }

  const resp = await fetch(audioUrl);
  if (!resp.ok) {
    throw new Error(`Failed to fetch generated audio (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  if (blob.size < 200) {
    throw new Error('Generated audio file was unexpectedly empty.');
  }
  return blob;
}

/**
 * Concatenate multiple AudioBuffers sequentially with a natural pause between chunks.
 */
async function stitchAudioBuffers(
  buffers: AudioBuffer[],
  pauseMs = 280,
): Promise<Blob> {
  if (buffers.length === 1) {
    return encodeWavBlob(buffers[0]);
  }

  const targetRate = buffers[0].sampleRate;
  const pauseSamples = Math.floor((pauseMs / 1000) * targetRate);

  let totalLength = 0;
  for (let i = 0; i < buffers.length; i++) {
    const resampledLen = Math.ceil((buffers[i].length / buffers[i].sampleRate) * targetRate);
    totalLength += resampledLen;
    if (i < buffers.length - 1) totalLength += pauseSamples;
  }

  const offline = new OfflineAudioContext(1, Math.max(1, totalLength), targetRate);
  let cursorSec = 0;

  for (let i = 0; i < buffers.length; i++) {
    const src = offline.createBufferSource();
    src.buffer = buffers[i];
    src.connect(offline.destination);
    src.start(cursorSec);
    cursorSec += buffers[i].duration + pauseMs / 1000;
  }

  const merged = await offline.startRendering();
  return encodeWavBlob(merged);
}

/**
 * Smart endpoint call supporting Chatterbox Multilingual, tonyassi/voice-clone,
 * and custom Gradio clone servers.
 */
async function runSingleChunkClone(
  client: Client,
  engineId: CloneEngineId,
  chunkText: string,
  languageCode: 'hi' | 'en',
  refFile: File,
  expressiveness: number,
  targetOrigin?: string,
): Promise<Blob> {
  const filePayload = handle_file(refFile);

  if (engineId === 'chatterbox-multi' || engineId === 'custom') {
    try {
      const result = await client.predict('/generate_tts_audio', {
        text_input: chunkText,
        language_id: languageCode,
        audio_prompt_path_input: filePayload,
        exaggeration_input: expressiveness,
        temperature_input: 0.75,
        seed_num_input: 0,
        cfgw_input: 0.5,
      });
      return await extractAudioBlobFromGradioResult(result.data, targetOrigin);
    } catch {
      // Fallback: inspect live endpoint schema for custom / updated Spaces
      const api = await client.view_api();
      const named = api.named_endpoints || {};
      const endpointKey =
        Object.keys(named).find((k) => /generate|clone|predict|tts/i.test(k)) ||
        Object.keys(named)[0];

      if (!endpointKey) {
        throw new Error('Could not find a callable voice cloning endpoint on this server.');
      }

      const params = named[endpointKey].parameters || [];
      const payload: Record<string, unknown> = {};
      for (const p of params) {
        const name = (p.parameter_name || p.label || '').toLowerCase();
        if (name.includes('text')) {
          payload[p.parameter_name] = chunkText;
        } else if (name.includes('lang')) {
          payload[p.parameter_name] = languageCode;
        } else if (name.includes('audio') || name.includes('prompt') || name.includes('ref')) {
          payload[p.parameter_name] = filePayload;
        } else if (name.includes('exag')) {
          payload[p.parameter_name] = expressiveness;
        } else if (name.includes('temp')) {
          payload[p.parameter_name] = 0.75;
        } else if (name.includes('cfg')) {
          payload[p.parameter_name] = 0.5;
        } else if (name.includes('seed')) {
          payload[p.parameter_name] = 0;
        } else if (p.parameter_has_default) {
          payload[p.parameter_name] = p.parameter_default;
        }
      }

      const result = await client.predict(endpointKey, payload);
      return await extractAudioBlobFromGradioResult(result.data, targetOrigin);
    }
  }

  // Backup XTTS Space (tonyassi/voice-clone)
  const result = await client.predict('/clone', [chunkText, filePayload]);
  return await extractAudioBlobFromGradioResult(result.data, targetOrigin);
}

/**
 * Full end-to-end free zero-shot voice cloning pipeline:
 * Saved Voice Profile + Script -> Cloned Audio WAV -> Studio Mastering -> Playable & Downloadable WAV
 */
export async function generateClonedVoiceover(options: {
  script: string;
  profile: VoiceProfile;
  engineId: CloneEngineId;
  customUrl?: string;
  languageOverride?: 'auto' | 'hi' | 'en';
  expressiveness?: number;
  mastering: MasteringSettings;
  onProgress: (ev: CloneProgressEvent) => void;
}): Promise<CloneResult> {
  const {
    script,
    profile,
    engineId,
    customUrl,
    languageOverride = 'auto',
    expressiveness = 0.5,
    mastering,
    onProgress,
  } = options;

  const engine = CLONE_ENGINES.find((e) => e.id === engineId) || CLONE_ENGINES[0];
  const targetEndpoint = engineId === 'custom' ? (customUrl || '').trim() : engine.spaceId;

  if (!targetEndpoint) {
    throw new Error('Please paste your Google Colab or local Gradio server URL.');
  }

  const chunks = splitScriptIntoChunks(script, engine.maxChunkChars);
  if (chunks.length === 0) {
    throw new Error('Script is empty. Write some text before generating.');
  }

  const detectedLang = detectScriptLanguage(script);
  const langCode: 'hi' | 'en' =
    languageOverride === 'auto'
      ? detectedLang.startsWith('hi')
        ? 'hi'
        : 'en'
      : languageOverride;

  onProgress({
    stage: 'preparing',
    message: `Preparing "${profile.name}" reference voice sample...`,
  });
  const refFile = await prepareReferenceWav(profile);

  onProgress({
    stage: 'connecting',
    message: `Connecting to ${engineId === 'custom' ? targetEndpoint : engine.label}...`,
  });
  const client = await Client.connect(targetEndpoint);
  const targetOrigin = targetEndpoint.startsWith('http') ? targetEndpoint : undefined;

  const chunkBuffers: AudioBuffer[] = [];

  for (let i = 0; i < chunks.length; i++) {
    onProgress({
      stage: 'generating',
      chunkIndex: i + 1,
      totalChunks: chunks.length,
      message: `Cloning your voice (${i + 1}/${chunks.length})...`,
    });

    const chunkBlob = await runSingleChunkClone(
      client,
      engineId,
      chunks[i],
      langCode,
      refFile,
      expressiveness,
      targetOrigin,
    );

    const decoded = await decodeBlobToAudioBuffer(chunkBlob);
    chunkBuffers.push(decoded);
  }

  onProgress({
    stage: 'mastering',
    message: 'Stitching clips & applying studio mastering...',
  });

  const stitchedWav = await stitchAudioBuffers(chunkBuffers, mastering.pauseBetweenLinesMs);

  // Apply studio EQ, high-pass noise cut, compression & normalization
  // Keep pitch at 0 because the neural model already cloned the user's real pitch!
  const mastered = await masterAudioToWav(
    stitchedWav,
    { ...mastering, pitchSemitones: 0, trimSilence: false },
    profile,
  );

  onProgress({
    stage: 'done',
    message: 'Cloned voiceover ready to play & download!',
  });

  return {
    wavBlob: mastered.wavBlob,
    durationSec: mastered.durationSec,
    sampleRate: mastered.sampleRate,
    waveformPeaks: mastered.waveformPeaks,
    chunksGenerated: chunks.length,
    engineLabel: engineId === 'custom' ? 'Custom Server' : engine.label,
  };
}

/**
 * Generates a ready-to-run Google Colab / Local Gradio Server script for unlimited
 * free Hindi & English zero-shot voice cloning that plugs straight into Svara Studio.
 */
export function generateFreeColabServerCode(): string {
  return `# Svara Studio — 100% Free Unlimited Voice Clone Server (Google Colab / Local PC)
# Run this single cell on Google Colab (Runtime -> Change runtime type -> T4 GPU)
# It will print a public https://xxxx.gradio.live link.
# Paste that link into Svara Studio -> "My Free Colab / Local Server URL".

!pip install -q chatterbox-tts gradio torchaudio

import gradio as gr
import torch
from chatterbox.mtl_tts import ChatterboxMultilingualTTS

device = "cuda" if torch.cuda.is_available() else "cpu"
print(f"Loading free Chatterbox Multilingual model on {device}...")
model = ChatterboxMultilingualTTS.from_pretrained(device=device)

def generate_tts_audio(
    text_input,
    language_id="hi",
    audio_prompt_path_input=None,
    exaggeration_input=0.5,
    temperature_input=0.75,
    seed_num_input=0,
    cfgw_input=0.5,
):
    if seed_num_input and int(seed_num_input) != 0:
        torch.manual_seed(int(seed_num_input))
    wav = model.generate(
        text_input,
        language_id=language_id,
        audio_prompt_path=audio_prompt_path_input,
        exaggeration=float(exaggeration_input),
        temperature=float(temperature_input),
        cfg_weight=float(cfgw_input),
    )
    return (model.sr, wav.squeeze(0).cpu().numpy())

with gr.Blocks(title="Svara Studio Free Voice Clone Engine") as demo:
    text_in = gr.Textbox(label="Text")
    lang_in = gr.Dropdown(["hi", "en"], value="hi", label="Language")
    ref_in = gr.Audio(type="filepath", label="Reference Voice")
    exag_in = gr.Slider(0.0, 1.0, value=0.5, label="Exaggeration")
    temp_in = gr.Slider(0.1, 1.5, value=0.75, label="Temperature")
    seed_in = gr.Number(value=0, label="Seed")
    cfg_in = gr.Slider(0.1, 1.0, value=0.5, label="CFG Weight")
    btn = gr.Button("Generate")
    audio_out = gr.Audio(label="Cloned Voice")
    btn.click(
        fn=generate_tts_audio,
        inputs=[text_in, lang_in, ref_in, exag_in, temp_in, seed_in, cfg_in],
        outputs=audio_out,
        api_name="generate_tts_audio",
    )

demo.launch(share=True, debug=False)
`;
}

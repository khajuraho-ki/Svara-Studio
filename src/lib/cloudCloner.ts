import { Client, handle_file } from '@gradio/client';
import {
  convertBlobToWav,
  decodeBlobToAudioBuffer,
  detectScriptLanguage,
  encodeWavBlob,
  masterAudioToWav,
} from './audioEngine';
import type { MasteringSettings, VoiceProfile } from '../types/studio';

export type CloudMode = 'custom' | 'public-chatterbox';

export interface CloudProgressEvent {
  stage: 'preparing' | 'connecting' | 'generating' | 'mastering' | 'done';
  message: string;
  chunkIndex?: number;
  totalChunks?: number;
}

export interface CloudCloneResult {
  wavBlob: Blob;
  rawWavBlob: Blob;
  durationSec: number;
  sampleRate: number;
  waveformPeaks: number[];
  chunksGenerated: number;
  engineLabel: string;
}

export const DEFAULT_PUBLIC_SPACE = 'ResembleAI/Chatterbox-Multilingual-TTS';

/**
 * Split long Hindi/English narration scripts cleanly at sentence boundaries
 * so cloud GPU generation stays fast, crisp, and never truncates.
 */
export function splitScriptChunks(text: string, maxChars = 240): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const paragraphs = clean
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const para of paragraphs) {
    const sentences = para
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let current = '';
    for (const s of sentences) {
      if ((current + ' ' + s).trim().length <= maxChars) {
        current = current ? `${current} ${s}` : s;
      } else {
        if (current) chunks.push(current);
        if (s.length <= maxChars) {
          current = s;
        } else {
          const words = s.split(/\s+/);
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
 * Test connectivity to a user's free Google Colab / Kaggle Gradio server link.
 */
export async function testCloudServer(url: string): Promise<{
  ok: boolean;
  message: string;
  endpoint?: string;
}> {
  const trimmed = url.trim();
  if (!trimmed) {
    return { ok: false, message: 'Server URL khali hai.' };
  }
  try {
    const client = await Client.connect(trimmed);
    const api = await client.view_api();
    const names = Object.keys(api.named_endpoints || {});
    const matched =
      names.find((n) => /generate_tts_audio|generate|clone|predict/i.test(n)) || names[0];
    return {
      ok: true,
      endpoint: matched || '/generate_tts_audio',
      message: 'Connected! Free cloud GPU server ready hai.',
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `Connect nahi ho paya (${detail}). Colab/Kaggle cell chal raha hai aur link sahi hai, check karein.`,
    };
  }
}

async function prepareRefWav(profile: VoiceProfile): Promise<File> {
  const decoded = await decodeBlobToAudioBuffer(profile.audioBlob);
  const maxSec = 20;
  let wavBlob: Blob;

  if (decoded.duration <= maxSec) {
    wavBlob = await convertBlobToWav(profile.audioBlob);
  } else {
    const len = Math.floor(decoded.sampleRate * maxSec);
    const offline = new OfflineAudioContext(1, len, decoded.sampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    wavBlob = encodeWavBlob(await offline.startRendering());
  }

  const safeName = profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'my_voice';
  return new File([wavBlob], `${safeName}.wav`, { type: 'audio/wav' });
}

async function extractGradioAudioBlob(data: unknown, origin?: string): Promise<Blob> {
  const first = Array.isArray(data) ? data[0] : data;
  if (!first) {
    throw new Error('Cloud server returned empty audio.');
  }

  let audioUrl = '';
  if (typeof first === 'string') {
    audioUrl = first;
  } else if (typeof first === 'object' && first !== null) {
    const obj = first as { url?: string; path?: string };
    if (obj.url) audioUrl = obj.url;
    else if (obj.path && origin) {
      audioUrl = `${origin.replace(/\/$/, '')}/gradio_api/file=${obj.path}`;
    }
  }

  if (!audioUrl) {
    throw new Error('Audio URL not found in server response.');
  }

  const res = await fetch(audioUrl);
  if (!res.ok) {
    throw new Error(`Audio fetch failed (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  if (blob.size < 200) {
    throw new Error('Returned audio clip was empty.');
  }
  return blob;
}

async function stitchBuffers(buffers: AudioBuffer[], pauseMs = 280): Promise<Blob> {
  if (buffers.length === 1) return encodeWavBlob(buffers[0]);

  const rate = buffers[0].sampleRate;
  const pauseSamples = Math.floor((pauseMs / 1000) * rate);
  let totalLen = 0;

  for (let i = 0; i < buffers.length; i++) {
    totalLen += Math.ceil((buffers[i].length / buffers[i].sampleRate) * rate);
    if (i < buffers.length - 1) totalLen += pauseSamples;
  }

  const offline = new OfflineAudioContext(1, Math.max(1, totalLen), rate);
  let cursor = 0;
  for (let i = 0; i < buffers.length; i++) {
    const src = offline.createBufferSource();
    src.buffer = buffers[i];
    src.connect(offline.destination);
    src.start(cursor);
    cursor += buffers[i].duration + pauseMs / 1000;
  }

  return encodeWavBlob(await offline.startRendering());
}

async function cloneChunk(
  client: Client,
  text: string,
  lang: 'hi' | 'en',
  refFile: File,
  expressiveness: number,
  origin?: string,
): Promise<Blob> {
  const audioPayload = handle_file(refFile);

  try {
    const res = await client.predict('/generate_tts_audio', {
      text_input: text,
      language_id: lang,
      audio_prompt_path_input: audioPayload,
      exaggeration_input: expressiveness,
      temperature_input: 0.75,
      seed_num_input: 0,
      cfgw_input: 0.5,
    });
    return await extractGradioAudioBlob(res.data, origin);
  } catch {
    // Dynamic schema inspection fallback for any Gradio version / custom server
    const api = await client.view_api();
    const named = api.named_endpoints || {};
    const endpointKey =
      Object.keys(named).find((k) => /generate|clone|predict|tts/i.test(k)) ||
      Object.keys(named)[0];

    if (!endpointKey) {
      throw new Error('No voice-cloning endpoint found on server.');
    }

    const params = named[endpointKey].parameters || [];
    const payload: Record<string, unknown> = {};
    for (const p of params) {
      const pname = (p.parameter_name || p.label || '').toLowerCase();
      if (pname.includes('text')) payload[p.parameter_name] = text;
      else if (pname.includes('lang')) payload[p.parameter_name] = lang;
      else if (pname.includes('audio') || pname.includes('prompt') || pname.includes('ref')) {
        payload[p.parameter_name] = audioPayload;
      } else if (pname.includes('exag')) payload[p.parameter_name] = expressiveness;
      else if (pname.includes('temp')) payload[p.parameter_name] = 0.75;
      else if (pname.includes('cfg')) payload[p.parameter_name] = 0.5;
      else if (pname.includes('seed')) payload[p.parameter_name] = 0;
      else if (p.parameter_has_default) payload[p.parameter_name] = p.parameter_default;
    }

    const res = await client.predict(endpointKey, payload);
    return await extractGradioAudioBlob(res.data, origin);
  }
}

/**
 * Generate unlimited zero-shot cloned speech on a free cloud GPU server.
 * ZERO model download on mobile/browser — only text + reference audio are sent.
 */
export async function generateVoiceOnCloud(options: {
  script: string;
  profile: VoiceProfile;
  mode: CloudMode;
  customUrl?: string;
  languageOverride?: 'auto' | 'hi' | 'en';
  expressiveness: number;
  mastering: MasteringSettings;
  onProgress: (ev: CloudProgressEvent) => void;
}): Promise<CloudCloneResult> {
  const {
    script,
    profile,
    mode,
    customUrl,
    languageOverride = 'auto',
    expressiveness,
    mastering,
    onProgress,
  } = options;

  const target = mode === 'custom' ? (customUrl || '').trim() : DEFAULT_PUBLIC_SPACE;
  if (!target) {
    throw new Error('Pehle apna free Google Colab ya Kaggle GPU server link paste karein.');
  }

  const chunks = splitScriptChunks(script, 240);
  if (chunks.length === 0) {
    throw new Error('Script khali hai.');
  }

  const detected = detectScriptLanguage(script);
  const lang: 'hi' | 'en' =
    languageOverride === 'auto' ? (detected.startsWith('hi') ? 'hi' : 'en') : languageOverride;

  onProgress({
    stage: 'preparing',
    message: `"${profile.name}" sample prepare ho raha hai (0 MB model download)...`,
  });
  const refFile = await prepareRefWav(profile);

  onProgress({
    stage: 'connecting',
    message:
      mode === 'custom'
        ? 'Aapke free cloud GPU server se connect ho raha hai...'
        : 'Public free cloud demo se connect ho raha hai...',
  });
  const client = await Client.connect(target);
  const origin = target.startsWith('http') ? target : undefined;

  const buffers: AudioBuffer[] = [];
  for (let i = 0; i < chunks.length; i++) {
    onProgress({
      stage: 'generating',
      chunkIndex: i + 1,
      totalChunks: chunks.length,
      message: `Cloud GPU par aapki aawaz ban rahi hai (${i + 1}/${chunks.length})...`,
    });
    const chunkBlob = await cloneChunk(client, chunks[i], lang, refFile, expressiveness, origin);
    buffers.push(await decodeBlobToAudioBuffer(chunkBlob));
  }

  onProgress({
    stage: 'mastering',
    message: 'Audio clips jod kar studio mastering ho rahi hai...',
  });
  const rawWavBlob = await stitchBuffers(buffers, mastering.pauseBetweenLinesMs);

  const mastered = await masterAudioToWav(
    rawWavBlob,
    { ...mastering, pitchSemitones: 0, trimSilence: false },
    profile,
  );

  onProgress({
    stage: 'done',
    message: 'Aapki cloned voiceover WAV ready hai!',
  });

  return {
    wavBlob: mastered.wavBlob,
    rawWavBlob,
    durationSec: mastered.durationSec,
    sampleRate: mastered.sampleRate,
    waveformPeaks: mastered.waveformPeaks,
    chunksGenerated: chunks.length,
    engineLabel: mode === 'custom' ? 'Free Cloud GPU' : 'Public Demo Space',
  };
}

/**
 * Single ready-to-run cell for Google Colab (Free T4 GPU) or Kaggle (30 hrs/week free GPU).
 * Zero API keys, zero tokens, zero downloads on mobile, supports Hindi & English!
 */
export function getFreeCloudServerPython(): string {
  return `# Svara Studio — FREE Unlimited Cloud Voice Clone Server (Hindi + English)
# Google Colab: Runtime -> Change runtime type -> T4 GPU -> Run this cell
# Kaggle: Settings -> Accelerator -> GPU T4 x2 -> Internet ON -> Run this cell
# Zero API key · Zero tokens · 0 MB download on your mobile phone!

!pip install -q chatterbox-tts gradio torchaudio

import gradio as gr
import torch
from chatterbox.mtl_tts import ChatterboxMultilingualTTS

device = "cuda" if torch.cuda.is_available() else "cpu"
print(f"Loading Chatterbox Multilingual on cloud {device} (0 MB on your phone)...")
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

with gr.Blocks(title="Svara Studio Free Cloud Voice Clone") as demo:
    gr.Markdown("## Svara Studio Cloud Server Running! Copy the gradio.live link below.")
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

/**
 * Generates a real downloadable .ipynb notebook that opens cleanly in both
 * Google Colab and Kaggle with 1 click!
 */
export function buildColabNotebookBlob(): Blob {
  const codeLines = getFreeCloudServerPython()
    .split('\n')
    .map((line, idx, arr) => (idx < arr.length - 1 ? `${line}\n` : line));

  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      accelerator: 'GPU',
      colab: {
        name: 'Svara_Studio_Free_Voice_Clone_Server.ipynb',
        provenance: [],
        gpuType: 'T4',
      },
      kernelspec: {
        display_name: 'Python 3',
        name: 'python3',
      },
      language_info: {
        name: 'python',
      },
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Svara Studio — Free Unlimited Cloud Voice Clone Server\n',
          '\n',
          '1. **Google Colab:** `Runtime` → `Change runtime type` → **T4 GPU**\n',
          '2. Click **Run** on the code cell below (takes ~2 minutes first time).\n',
          '3. Copy the printed **`https://xxxx.gradio.live`** link and paste it into **Svara Studio → Cloud Server URL**.\n',
          '\n',
          'Supports **Hindi + English**, **0 MB download on mobile**, **zero API key**, and **unlimited voice cloning**!',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: codeLines,
      },
    ],
  };

  return new Blob([JSON.stringify(notebook, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
}

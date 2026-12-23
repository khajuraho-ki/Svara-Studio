export type Locale = 'hinglish' | 'en';

export type StudioTab = 'studio' | 'tts' | 'profiles' | 'booth' | 'exports';

export type EqPreset = 'natural' | 'youtube' | 'podcast' | 'reel' | 'matched';

export interface SpectralBalance {
  warmth: number; // 80 - 250 Hz (0 - 100)
  body: number; // 250 - 1200 Hz (0 - 100)
  presence: number; // 1200 - 4500 Hz (0 - 100)
  air: number; // 4500 - 10000 Hz (0 - 100)
}

export interface VoiceAnalysis {
  durationSec: number;
  sampleRate: number;
  pitchHz: number; // Estimated F0 (0 if undetectable)
  pitchLabel: string;
  estimatedWpm: number;
  rmsDb: number;
  peakDb: number;
  spectral: SpectralBalance;
  waveformPeaks: number[]; // Normalized 0..1 array (length 96)
  qualityNote: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  language: string; // e.g. 'hi-IN', 'en-IN', 'en-US'
  createdAt: number;
  updatedAt: number;
  audioBlob: Blob;
  mimeType: string;
  analysis: VoiceAnalysis;
  recommendedPitch: number; // speechSynthesis pitch (0.5..1.6)
  recommendedRate: number; // speechSynthesis rate (0.7..1.4)
  preferredVoiceUri?: string;
}

export interface MasteringSettings {
  pitchSemitones: number; // -6 .. +6
  speedRate: number; // 0.65 .. 1.5
  eqPreset: EqPreset;
  warmthGainDb: number; // -6 .. +6
  presenceGainDb: number; // -6 .. +6
  highPassHz: number; // 40 .. 180
  pauseBetweenLinesMs: number; // 150 .. 1200
  normalizeAudio: boolean;
  trimSilence: boolean;
  compressVoice: boolean;
}

export type ExportSource = 'cloned-voice' | 'booth-take' | 'imported-voice' | 'tts-capture' | 'voice-sample';

export interface ExportRecord {
  id: string;
  title: string;
  source: ExportSource;
  voiceProfileId?: string;
  voiceProfileName?: string;
  durationSec: number;
  sampleRate: number;
  sizeBytes: number;
  createdAt: number;
  audioBlob: Blob;
  scriptText?: string;
  waveformPeaks: number[];
  appliedPreset?: EqPreset;
}

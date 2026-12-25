import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Download,
  FileText,
  Loader2,
  Mic,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  analyzeVoiceAudio,
  computeRecommendedPitch,
  detectScriptLanguage,
  formatBytes,
  formatClock,
  formatDuration,
  generateSrtContent,
  masterAudioToWav,
  triggerDownload,
} from '../lib/audioEngine';
import {
  generateVoiceOnCloud,
  testCloudServer,
  type CloudMode,
  type CloudProgressEvent,
} from '../lib/cloudCloner';
import { COPY, EQ_PRESETS, SAMPLE_SCRIPTS, t } from '../lib/i18n';
import type {
  EqPreset,
  ExportRecord,
  Locale,
  MasteringSettings,
  VoiceProfile,
} from '../types/studio';
import { CloudServerModal } from './CloudServerModal';
import { WaveformView } from './WaveformView';

const CLOUD_URL_KEY = 'svara_cloud_gpu_url_v1';
const CLOUD_MODE_KEY = 'svara_cloud_mode_v1';

interface StudioViewProps {
  locale: Locale;
  script: string;
  onChangeScript: (val: string) => void;
  profiles: VoiceProfile[];
  activeProfile: VoiceProfile | null;
  onSelectProfile: (id: string | null) => void;
  onQuickSaveProfile: (profile: VoiceProfile) => Promise<void>;
  mastering: MasteringSettings;
  onChangeMastering: (next: MasteringSettings) => void;
  onOpenProfiles: () => void;
  onOpenBooth: () => void;
  onSaveExport: (record: ExportRecord) => Promise<void>;
}

interface OutputAudioState {
  title: string;
  sourceLabel: string;
  rawBlob: Blob;
  wavBlob: Blob;
  durationSec: number;
  sampleRate: number;
  waveformPeaks: number[];
}

export function StudioView({
  locale,
  script,
  onChangeScript,
  profiles,
  activeProfile,
  onSelectProfile,
  onQuickSaveProfile,
  mastering,
  onChangeMastering,
  onOpenProfiles,
  onOpenBooth,
  onSaveExport,
}: StudioViewProps) {
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [speechState, setSpeechState] = useState<'idle' | 'speaking' | 'paused'>('idle');

  const [cloudMode, setCloudMode] = useState<CloudMode>(() => {
    try {
      const saved = localStorage.getItem(CLOUD_MODE_KEY);
      return saved === 'public-chatterbox' ? 'public-chatterbox' : 'custom';
    } catch {
      return 'custom';
    }
  });
  const [cloudUrl, setCloudUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(CLOUD_URL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [cloneLang, setCloneLang] = useState<'auto' | 'hi' | 'en'>('auto');
  const [expressiveness, setExpressiveness] = useState(0.5);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [isTestingUrl, setIsTestingUrl] = useState(false);
  const [urlTestResult, setUrlTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [isCloning, setIsCloning] = useState(false);
  const [cloneProgress, setCloneProgress] = useState<CloudProgressEvent | null>(null);
  const [isUploadingQuick, setIsUploadingQuick] = useState(false);
  const [isTransforming, setIsTransforming] = useState(false);
  const [statusNote, setStatusNote] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const [outputAudio, setOutputAudio] = useState<OutputAudioState | null>(null);
  const [compareMode, setCompareMode] = useState<'mastered' | 'raw'>('mastered');
  const [isPlayingOut, setIsPlayingOut] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);

  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const transformFileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CLOUD_URL_KEY, cloudUrl);
    } catch {
      // ignore storage errors
    }
  }, [cloudUrl]);

  useEffect(() => {
    try {
      localStorage.setItem(CLOUD_MODE_KEY, cloudMode);
    } catch {
      // ignore storage errors
    }
  }, [cloudMode]);

  useEffect(() => {
    if (!('speechSynthesis' in window)) return;

    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices() || [];
      const sorted = [...list].sort((a, b) => {
        const rank = (lang: string) => {
          const l = lang.toLowerCase();
          if (l.startsWith('hi')) return 0;
          if (l === 'en-in') return 1;
          if (l.startsWith('en')) return 2;
          return 3;
        };
        return rank(a.lang) - rank(b.lang) || a.name.localeCompare(b.name);
      });
      setSystemVoices(sorted);

      if (sorted.length > 0 && !selectedVoiceUri) {
        const preferredLang = detectScriptLanguage(script);
        const match =
          sorted.find((v) => v.lang.toLowerCase() === preferredLang.toLowerCase()) ||
          sorted.find((v) => v.lang.toLowerCase().startsWith(preferredLang.slice(0, 2))) ||
          sorted[0];
        if (match) setSelectedVoiceUri(match.voiceURI);
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
      stopOutAudio();
    };
  }, []);

  const stopOutAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setIsPlayingOut(false);
  };

  const wordCount = useMemo(() => {
    const trimmed = script.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [script]);

  const effectiveWpm = useMemo(() => {
    const baseWpm = activeProfile ? activeProfile.analysis.estimatedWpm : 142;
    return Math.round(baseWpm * mastering.speedRate);
  }, [activeProfile, mastering.speedRate]);

  const estSeconds = useMemo(() => {
    if (wordCount === 0) return 0;
    const lineBreaks = script.split(/\n+/).filter((l) => l.trim()).length;
    const pauseSec = Math.max(0, lineBreaks - 1) * (mastering.pauseBetweenLinesMs / 1000);
    return Math.round((wordCount / Math.max(80, effectiveWpm)) * 60 + pauseSec);
  }, [wordCount, script, effectiveWpm, mastering.pauseBetweenLinesMs]);

  const handleTestServer = async (targetUrl = cloudUrl) => {
    setIsTestingUrl(true);
    setUrlTestResult(null);
    const result = await testCloudServer(targetUrl);
    setUrlTestResult(result);
    setIsTestingUrl(false);
  };

  const handleQuickUploadVoice = async (file: File | null) => {
    if (!file) return;
    setStatusNote(null);
    setIsUploadingQuick(true);
    try {
      const analysis = await analyzeVoiceAudio(file);
      const now = Date.now();
      const profile: VoiceProfile = {
        id: `vp_${now}`,
        name: file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ') || 'My Voice',
        language: detectScriptLanguage(script),
        createdAt: now,
        updatedAt: now,
        audioBlob: file,
        mimeType: file.type || 'audio/wav',
        analysis,
        recommendedPitch: computeRecommendedPitch(analysis.pitchHz),
        recommendedRate: Number(
          Math.max(0.75, Math.min(1.25, analysis.estimatedWpm / 145)).toFixed(2),
        ),
      };
      await onQuickSaveProfile(profile);
      setStatusNote({
        tone: 'info',
        text:
          locale === 'hinglish'
            ? `"${profile.name}" save ho gayi! Ab seedha "Meri Aawaz Mein Voice Banao" dabayein.`
            : `"${profile.name}" saved locally! Click "Generate in My Voice" to create audio.`,
      });
    } catch {
      setStatusNote({
        tone: 'error',
        text:
          locale === 'hinglish'
            ? 'Yeh audio file decode nahi hui. WAV, MP3 ya M4A file upload karein.'
            : 'Could not decode that audio file. Please select a WAV, MP3, M4A, or WebM clip.',
      });
    } finally {
      setIsUploadingQuick(false);
    }
  };

  const handleGenerateInMyVoice = async (overrideMode?: CloudMode) => {
    if (!activeProfile) {
      onOpenProfiles();
      return;
    }
    if (!script.trim()) return;

    const activeMode = overrideMode || cloudMode;
    if (overrideMode) setCloudMode(overrideMode);

    if (activeMode === 'custom' && !cloudUrl.trim()) {
      setCloudModalOpen(true);
      return;
    }

    stopOutAudio();
    setPlayProgress(0);
    setStatusNote(null);
    setIsCloning(true);

    try {
      const result = await generateVoiceOnCloud({
        script,
        profile: activeProfile,
        mode: activeMode,
        customUrl: cloudUrl,
        languageOverride: cloneLang,
        expressiveness,
        mastering,
        onProgress: (ev) => setCloneProgress(ev),
      });

      const title = `${activeProfile.name} — ${script.trim().slice(0, 32)}`;
      setOutputAudio({
        title,
        sourceLabel: result.engineLabel,
        rawBlob: result.rawWavBlob,
        wavBlob: result.wavBlob,
        durationSec: result.durationSec,
        sampleRate: result.sampleRate,
        waveformPeaks: result.waveformPeaks,
      });
      setCompareMode('mastered');

      await onSaveExport({
        id: `exp_${Date.now()}`,
        title,
        source: 'cloned-voice',
        voiceProfileId: activeProfile.id,
        voiceProfileName: activeProfile.name,
        durationSec: result.durationSec,
        sampleRate: result.sampleRate,
        sizeBytes: result.wavBlob.size,
        createdAt: Date.now(),
        audioBlob: result.wavBlob,
        scriptText: script,
        waveformPeaks: result.waveformPeaks,
        appliedPreset: mastering.eqPreset,
      });

      setStatusNote({
        tone: 'info',
        text:
          locale === 'hinglish'
            ? `Done! ${result.chunksGenerated} part(s) aapki aawaz mein ban kar studio-master ho gaye — 0 MB mobile download!`
            : `Done! ${result.chunksGenerated} clip(s) cloned in your voice on the cloud GPU with 0 MB downloaded to your device.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusNote({
        tone: 'error',
        text:
          activeMode === 'custom'
            ? locale === 'hinglish'
              ? `Cloud server se connect nahi hua (${msg}). Check karein ki Colab/Kaggle cell chal raha hai aur naya https://xxxx.gradio.live link paste kiya hai.`
              : `Could not reach your cloud server (${msg}). Make sure your Colab/Kaggle cell is running and paste the active https://xxxx.gradio.live URL.`
            : locale === 'hinglish'
              ? `Public free demo abhi busy hai (${msg}). Unlimited aur bina rukawat cloning ke liye "Free Cloud GPU Setup" se apna Colab/Kaggle link banayein.`
              : `The public demo space is currently busy (${msg}). For unlimited fast cloning, use your own free Colab/Kaggle link.`,
      });
    } finally {
      setIsCloning(false);
    }
  };

  const handleTransformAudio = async (file: File | null) => {
    if (!file) return;
    stopOutAudio();
    setPlayProgress(0);
    setStatusNote(null);
    setIsTransforming(true);
    try {
      const mastered = await masterAudioToWav(
        file,
        mastering,
        activeProfile || undefined,
      );
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ') || 'Voiceover';
      setOutputAudio({
        title: cleanTitle,
        sourceLabel: 'Offline Mastered WAV',
        rawBlob: file,
        wavBlob: mastered.wavBlob,
        durationSec: mastered.durationSec,
        sampleRate: mastered.sampleRate,
        waveformPeaks: mastered.waveformPeaks,
      });
      setCompareMode('mastered');

      await onSaveExport({
        id: `exp_${Date.now()}`,
        title: cleanTitle,
        source: 'imported-voice',
        voiceProfileId: activeProfile?.id,
        voiceProfileName: activeProfile?.name,
        durationSec: mastered.durationSec,
        sampleRate: mastered.sampleRate,
        sizeBytes: mastered.wavBlob.size,
        createdAt: Date.now(),
        audioBlob: mastered.wavBlob,
        scriptText: script,
        waveformPeaks: mastered.waveformPeaks,
        appliedPreset: mastering.eqPreset,
      });
    } catch {
      setStatusNote({
        tone: 'error',
        text:
          locale === 'hinglish'
            ? 'Audio process nahi ho paya. WAV ya MP3 file upload karein.'
            : 'Could not process that audio file. Please try a WAV, MP3, or M4A clip.',
      });
    } finally {
      setIsTransforming(false);
    }
  };

  const handleReapplyFx = async () => {
    if (!outputAudio) return;
    stopOutAudio();
    setIsTransforming(true);
    try {
      const mastered = await masterAudioToWav(
        outputAudio.rawBlob,
        { ...mastering, pitchSemitones: 0 },
        activeProfile || undefined,
      );
      setOutputAudio({
        ...outputAudio,
        wavBlob: mastered.wavBlob,
        durationSec: mastered.durationSec,
        sampleRate: mastered.sampleRate,
        waveformPeaks: mastered.waveformPeaks,
      });
      setPlayProgress(0);
    } finally {
      setIsTransforming(false);
    }
  };

  const togglePlayOut = (mode: 'mastered' | 'raw' = compareMode) => {
    if (!outputAudio) return;
    if (isPlayingOut && mode === compareMode) {
      stopOutAudio();
      return;
    }
    stopOutAudio();
    setCompareMode(mode);
    const blob = mode === 'mastered' ? outputAudio.wavBlob : outputAudio.rawBlob;
    const url = URL.createObjectURL(blob);
    urlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    setIsPlayingOut(true);

    audio.ontimeupdate = () => {
      if (audio.duration > 0) setPlayProgress(audio.currentTime / audio.duration);
    };
    audio.onended = () => {
      setPlayProgress(0);
      stopOutAudio();
    };
    audio.play().catch(() => stopOutAudio());
  };

  const handlePreviewSpeech = () => {
    if (!script.trim() || !('speechSynthesis' in window)) return;
    setStatusNote(null);

    if (speechState === 'speaking') {
      window.speechSynthesis.pause();
      setSpeechState('paused');
      return;
    }
    if (speechState === 'paused') {
      window.speechSynthesis.resume();
      setSpeechState('speaking');
      return;
    }

    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(script);
    const chosen = systemVoices.find((v) => v.voiceURI === selectedVoiceUri);
    if (chosen) {
      u.voice = chosen;
      u.lang = chosen.lang;
    } else {
      u.lang = detectScriptLanguage(script);
    }
    const basePitch = activeProfile ? activeProfile.recommendedPitch : 1.0;
    u.pitch = Math.max(0.5, Math.min(1.8, basePitch + mastering.pitchSemitones * 0.055));
    u.rate = Math.max(0.6, Math.min(1.6, mastering.speedRate));
    u.onend = () => setSpeechState('idle');
    u.onerror = () => setSpeechState('idle');
    setSpeechState('speaking');
    window.speechSynthesis.speak(u);
  };

  const handleStopSpeech = () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeechState('idle');
  };

  const handleDownloadSrt = () => {
    if (!script.trim()) return;
    const srt = generateSrtContent(script, effectiveWpm, mastering.pauseBetweenLinesMs);
    triggerDownload(
      new Blob([srt], { type: 'text/plain;charset=utf-8' }),
      'svara_voiceover_subtitles.srt',
    );
  };

  const handlePresetClick = (presetKey: EqPreset) => {
    const preset = EQ_PRESETS[presetKey];
    onChangeMastering({
      ...mastering,
      eqPreset: presetKey,
      warmthGainDb: 0,
      presenceGainDb: 0,
      highPassHz: preset.highPassHz,
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#121417]">
            {t(COPY.studio.heading, locale)}
          </h1>
          <p className="mt-1 text-sm text-[#5B6270] max-w-2xl">
            {locale === 'hinglish'
              ? 'Free cloud GPU par unlimited Hindi + English voice cloning — mobile/browser mein 0 MB model download aur 0 API key.'
              : 'Unlimited Hindi + English voice cloning on free cloud GPUs—0 MB model download on your phone and zero API keys.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCloudModalOpen(true)}
          className="self-start md:self-auto inline-flex items-center gap-1.5 text-xs font-semibold text-[#121417] underline decoration-[#C7CDD8] underline-offset-4 hover:decoration-[#121417] transition-colors whitespace-nowrap shrink-0"
        >
          <Cloud className="h-3.5 w-3.5" />
          {locale === 'hinglish' ? 'Free Cloud GPU Setup' : 'Free Cloud GPU Setup'}
        </button>
      </div>

      {/* Main 2-Column Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Script Editor + Cloud Voice Clone */}
        <section className="lg:col-span-8 rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
          {/* Voice Profile & Engine Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-[#E3E6EC] px-6 py-4 bg-[#FAFBFC]">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="active-profile-select"
                  className="text-xs font-medium text-[#5B6270]"
                >
                  {locale === 'hinglish' ? '1. Aapki Recorded Voice' : '1. Reference Voice Sample'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={quickFileInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => handleQuickUploadVoice(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    onClick={() => quickFileInputRef.current?.click()}
                    disabled={isUploadingQuick}
                    className="text-xs font-medium text-[#121417] hover:underline whitespace-nowrap"
                  >
                    {isUploadingQuick ? 'Saving...' : 'Upload'}
                  </button>
                  <span className="text-[#D4D9E2]">·</span>
                  <button
                    type="button"
                    onClick={onOpenProfiles}
                    className="text-xs font-medium text-[#C93528] hover:underline whitespace-nowrap"
                  >
                    Record
                  </button>
                </div>
              </div>
              <select
                id="active-profile-select"
                value={activeProfile?.id || ''}
                onChange={(e) => onSelectProfile(e.target.value || null)}
                className="w-full rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-sm text-[#121417] focus:border-[#121417] focus:outline-none"
              >
                <option value="">
                  {profiles.length === 0
                    ? locale === 'hinglish'
                      ? 'Pehle apni aawaz record/upload karein'
                      : 'Record or upload your voice first'
                    : locale === 'hinglish'
                      ? 'Apni voice chunein...'
                      : 'Select your voice...'}
                </option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.analysis.pitchHz > 0 ? `${p.analysis.pitchHz} Hz` : 'Auto'} · {formatDuration(p.analysis.durationSec)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="cloud-engine-select"
                className="block text-xs font-medium text-[#5B6270] mb-1.5"
              >
                {locale === 'hinglish' ? '2. Free Cloud Engine (0 MB Mobile)' : '2. Free Cloud Engine (0 MB Mobile)'}
              </label>
              <select
                id="cloud-engine-select"
                value={cloudMode}
                onChange={(e) => {
                  setCloudMode(e.target.value as CloudMode);
                  setStatusNote(null);
                }}
                className="w-full rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-sm text-[#121417] focus:border-[#121417] focus:outline-none"
              >
                <option value="custom">My Free Colab / Kaggle GPU (Unlimited)</option>
                <option value="public-chatterbox">Public Demo Space (Quick Try · May Queue)</option>
              </select>
            </div>
          </div>

          {/* Cloud Server URL Strip */}
          {cloudMode === 'custom' && (
            <div className="border-b border-[#E3E6EC] bg-[#F5F6F8] px-6 py-3.5 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <input
                  type="url"
                  value={cloudUrl}
                  onChange={(e) => {
                    setCloudUrl(e.target.value);
                    setUrlTestResult(null);
                  }}
                  placeholder="https://xxxx.gradio.live  (Paste free Colab / Kaggle link)"
                  className="flex-1 rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-xs font-mono text-[#121417] placeholder:text-[#8E96A4] focus:border-[#121417] focus:outline-none"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTestServer()}
                    disabled={!cloudUrl.trim() || isTestingUrl}
                    className="rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-xs font-medium text-[#121417] hover:bg-[#EBEEF3] disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    {isTestingUrl ? 'Testing...' : 'Test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCloudModalOpen(true)}
                    className="rounded-lg bg-[#121417] px-3 py-2 text-xs font-medium text-white hover:bg-[#262B35] transition-colors whitespace-nowrap"
                  >
                    Get Free Link
                  </button>
                </div>
              </div>
              {urlTestResult && (
                <p
                  className={`text-xs ${
                    urlTestResult.ok ? 'text-[#0E7A56] font-medium' : 'text-[#9B2219]'
                  }`}
                >
                  {urlTestResult.message}
                </p>
              )}
            </div>
          )}

          {/* Script Input */}
          <div className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="script-editor" className="text-xs font-semibold text-[#121417]">
                {locale === 'hinglish' ? '3. Apna Video Script Likhein' : '3. Video Script'}
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                {SAMPLE_SCRIPTS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => onChangeScript(sample.text)}
                    className="rounded-md bg-[#F0F2F5] px-2.5 py-1 text-xs font-medium text-[#474F5E] hover:bg-[#E3E6EC] hover:text-[#121417] transition-colors whitespace-nowrap"
                  >
                    {sample.label}
                  </button>
                ))}
                {script.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeScript('')}
                    className="px-2 py-1 text-xs font-medium text-[#7C8494] hover:text-[#C93528] transition-colors"
                  >
                    {t(COPY.studio.clearScript, locale)}
                  </button>
                )}
              </div>
            </div>

            <textarea
              id="script-editor"
              value={script}
              onChange={(e) => onChangeScript(e.target.value)}
              rows={7}
              placeholder={t(COPY.studio.placeholder, locale)}
              className="w-full rounded-xl border border-[#E3E6EC] bg-[#FAFBFC] p-4 text-[15px] leading-relaxed text-[#121417] placeholder:text-[#8E96A4] focus:border-[#121417] focus:bg-white focus:outline-none resize-y studio-scroll"
            />

            {/* Stats + Language Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#5B6270] tabular-nums">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  <strong className="text-[#121417] font-semibold">{wordCount}</strong>{' '}
                  {t(COPY.studio.words, locale)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="text-[#121417] font-semibold">{script.length}</strong>{' '}
                  {t(COPY.studio.chars, locale)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t(COPY.studio.estDuration, locale)}{' '}
                  <strong className="text-[#121417] font-mono font-semibold">
                    {formatClock(estSeconds)}
                  </strong>
                </span>
              </div>

              <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#F0F2F5]">
                {(
                  [
                    ['auto', 'Auto'],
                    ['hi', 'Hindi'],
                    ['en', 'English'],
                  ] as const
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setCloneLang(code)}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      cloneLang === code
                        ? 'bg-white text-[#121417] shadow-sm'
                        : 'text-[#5B6270] hover:text-[#121417]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Primary Action Bar */}
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#E3E6EC]">
              {activeProfile ? (
                <button
                  type="button"
                  onClick={() => handleGenerateInMyVoice()}
                  disabled={!script.trim() || isCloning}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isCloning ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                  {isCloning
                    ? locale === 'hinglish'
                      ? 'Audio ban raha hai...'
                      : 'Generating...'
                    : locale === 'hinglish'
                      ? 'Meri Aawaz Mein Voice Banao'
                      : 'Generate in My Voice'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenProfiles}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Mic className="h-4 w-4" />
                  {locale === 'hinglish'
                    ? 'Pehle Apni Voice Record / Upload Karein'
                    : 'Record or Upload Your Voice First'}
                </button>
              )}

              <button
                type="button"
                onClick={handlePreviewSpeech}
                disabled={!script.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                {speechState === 'speaking' ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {speechState === 'speaking'
                  ? 'Pause'
                  : speechState === 'paused'
                    ? 'Resume'
                    : 'System Preview'}
              </button>

              {speechState !== 'idle' && (
                <button
                  type="button"
                  onClick={handleStopSpeech}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D4D9E2] bg-white px-3 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Stop
                </button>
              )}

              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <button
                  type="button"
                  onClick={onOpenBooth}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Record Booth
                </button>

                <input
                  ref={transformFileInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => handleTransformAudio(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  onClick={() => transformFileInputRef.current?.click()}
                  disabled={isTransforming}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {isTransforming ? 'Mastering...' : 'Master WAV'}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadSrt}
                  disabled={!script.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" />
                  SRT
                </button>
              </div>
            </div>

            {/* Live Cloud Generation Progress */}
            {isCloning && cloneProgress && (
              <div className="rounded-lg bg-[#F5F6F8] border border-[#DCE0E8] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#121417]">
                  <span>{cloneProgress.message}</span>
                  {cloneProgress.totalChunks ? (
                    <span className="font-mono tabular-nums">
                      {cloneProgress.chunkIndex}/{cloneProgress.totalChunks}
                    </span>
                  ) : null}
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#DCE0E8] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#C93528] transition-all duration-300"
                    style={{
                      width:
                        cloneProgress.stage === 'preparing'
                          ? '12%'
                          : cloneProgress.stage === 'connecting'
                            ? '25%'
                            : cloneProgress.stage === 'generating' && cloneProgress.totalChunks
                              ? `${25 + ((cloneProgress.chunkIndex || 1) / cloneProgress.totalChunks) * 60}%`
                              : cloneProgress.stage === 'mastering'
                                ? '92%'
                                : '100%',
                    }}
                  />
                </div>
              </div>
            )}

            {/* Status / Recovery Notice */}
            {statusNote && (
              <div
                className={`rounded-lg px-4 py-3 text-xs leading-relaxed border space-y-2.5 ${
                  statusNote.tone === 'error'
                    ? 'bg-[#FEF2F1] border-[#F5C6C2] text-[#7D1D16]'
                    : 'bg-[#F5F6F8] border-[#DCE0E8] text-[#2A303C]'
                }`}
              >
                <p>{statusNote.text}</p>
                {statusNote.tone === 'error' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCloudModalOpen(true)}
                      className="rounded-md bg-[#121417] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#262B35] transition-colors whitespace-nowrap"
                    >
                      Open Free Colab / Kaggle Setup
                    </button>
                    {cloudMode === 'custom' && (
                      <button
                        type="button"
                        onClick={() => handleGenerateInMyVoice('public-chatterbox')}
                        className="rounded-md border border-[#E4ABA6] bg-white px-3 py-1.5 text-xs font-medium text-[#7D1D16] hover:bg-[#FFF8F7] transition-colors whitespace-nowrap"
                      >
                        Try Public Demo Space
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Output Audio Player Deck */}
            {outputAudio && (
              <div className="rounded-xl bg-[#121418] border border-[#282D36] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-[#F1F3F7] truncate">
                    {outputAudio.title} · {outputAudio.sourceLabel}
                  </div>
                  <div className="flex items-center gap-2 text-[#A3ABBC] font-mono tabular-nums">
                    <span>{formatDuration(outputAudio.durationSec)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(outputAudio.wavBlob.size)}</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <button
                    type="button"
                    onClick={() => togglePlayOut(compareMode)}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-[#C93528] text-white hover:bg-[#AD2B20] transition-colors shrink-0"
                    aria-label={isPlayingOut ? 'Pause audio' : 'Play audio'}
                  >
                    {isPlayingOut ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4 ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <WaveformView
                      peaks={outputAudio.waveformPeaks}
                      progress={playProgress}
                      onSeek={(ratio) => {
                        if (audioRef.current && audioRef.current.duration > 0) {
                          audioRef.current.currentTime = audioRef.current.duration * ratio;
                          setPlayProgress(ratio);
                        }
                      }}
                      dark
                      height={46}
                    />
                  </div>

                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[#22262F] shrink-0 self-start sm:self-center">
                    <button
                      type="button"
                      onClick={() => togglePlayOut('raw')}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                        compareMode === 'raw'
                          ? 'bg-white text-[#121417]'
                          : 'text-[#A3ABBC] hover:text-white'
                      }`}
                    >
                      Raw
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePlayOut('mastered')}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                        compareMode === 'mastered'
                          ? 'bg-white text-[#121417]'
                          : 'text-[#A3ABBC] hover:text-white'
                      }`}
                    >
                      Mastered
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#282D36]">
                  <button
                    type="button"
                    onClick={handleReapplyFx}
                    disabled={isTransforming}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C9D0DE] hover:text-white transition-colors"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Re-Apply Mastering FX
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        outputAudio.wavBlob,
                        `${outputAudio.title.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'voiceover'}.wav`,
                      )
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#121417] hover:bg-[#E8EBF0] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download WAV
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: Voice Clone & Mastering Rack */}
        <aside className="lg:col-span-4 space-y-5">
          <div className="rounded-xl border border-[#E3E6EC] bg-white p-5 space-y-5">
            <h2 className="text-sm font-bold text-[#121417]">
              {t(COPY.studio.tuningTitle, locale)}
            </h2>

            {/* EQ Preset Selector */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#5B6270]">
                {t(COPY.studio.eqLabel, locale)}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(EQ_PRESETS) as EqPreset[]).map((key) => {
                  const active = mastering.eqPreset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handlePresetClick(key)}
                      className={`rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors border ${
                        active
                          ? 'bg-[#121417] text-white border-[#121417]'
                          : 'bg-[#FAFBFC] text-[#2A303C] border-[#E3E6EC] hover:border-[#C7CDD8]'
                      }`}
                    >
                      {t(EQ_PRESETS[key].label, locale)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sliders */}
            <div className="space-y-4 border-t border-[#E3E6EC] pt-4">
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">Voice Emotion</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {expressiveness.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={0.9}
                  step={0.05}
                  value={expressiveness}
                  onChange={(e) => setExpressiveness(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">{t(COPY.studio.pauseLabel, locale)}</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {mastering.pauseBetweenLinesMs} ms
                  </span>
                </div>
                <input
                  type="range"
                  min={150}
                  max={900}
                  step={50}
                  value={mastering.pauseBetweenLinesMs}
                  onChange={(e) =>
                    onChangeMastering({
                      ...mastering,
                      pauseBetweenLinesMs: Number(e.target.value),
                    })
                  }
                  className="studio-slider"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">{t(COPY.studio.warmthLabel, locale)}</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {mastering.warmthGainDb > 0 ? `+${mastering.warmthGainDb}` : mastering.warmthGainDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-5}
                  max={5}
                  step={0.5}
                  value={mastering.warmthGainDb}
                  onChange={(e) =>
                    onChangeMastering({ ...mastering, warmthGainDb: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">{t(COPY.studio.presenceLabel, locale)}</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {mastering.presenceGainDb > 0 ? `+${mastering.presenceGainDb}` : mastering.presenceGainDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-5}
                  max={5}
                  step={0.5}
                  value={mastering.presenceGainDb}
                  onChange={(e) =>
                    onChangeMastering({ ...mastering, presenceGainDb: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">{t(COPY.studio.highPassLabel, locale)}</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {mastering.highPassHz} Hz
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={180}
                  step={5}
                  value={mastering.highPassHz}
                  onChange={(e) =>
                    onChangeMastering({ ...mastering, highPassHz: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
              </div>
            </div>

            {/* Toggle Switches */}
            <div className="space-y-2.5 border-t border-[#E3E6EC] pt-4 text-xs">
              {(
                [
                  ['compressVoice', t(COPY.studio.compressLabel, locale)],
                  ['normalizeAudio', t(COPY.studio.normalizeLabel, locale)],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between cursor-pointer select-none py-0.5"
                >
                  <span className="text-[#2A303C]">{label}</span>
                  <input
                    type="checkbox"
                    checked={mastering[key]}
                    onChange={(e) =>
                      onChangeMastering({ ...mastering, [key]: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-[#C7CDD8] accent-[#121417]"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Zero Mobile Download Info */}
          <div className="rounded-xl border border-[#E3E6EC] bg-white p-5 space-y-2">
            <h3 className="text-xs font-bold text-[#121417]">
              {locale === 'hinglish'
                ? 'Mobile par 0 MB Download'
                : '0 MB Download on Mobile'}
            </h3>
            <p className="text-xs leading-relaxed text-[#5B6270]">
              {locale === 'hinglish'
                ? 'Pura 1.5 GB model Google Colab ya Kaggle ke free cloud GPU par chalta hai. Aapke phone/APK se sirf text aur chhota voice sample jata hai aur seconds mein Hindi + English cloned WAV file wapas aa jati hai — zero API key, zero token limit.'
                : 'The entire model runs on free Google Colab or Kaggle cloud GPUs—zero heavy downloads on your phone, zero API keys, and unlimited Hindi + English voice cloning.'}
            </p>
            <button
              type="button"
              onClick={() => setCloudModalOpen(true)}
              className="pt-1 text-xs font-semibold text-[#C93528] hover:underline"
            >
              {locale === 'hinglish'
                ? 'Download Colab/Kaggle Notebook (.ipynb) →'
                : 'Download Colab/Kaggle Notebook (.ipynb) →'}
            </button>
          </div>
        </aside>
      </div>

      <CloudServerModal
        open={cloudModalOpen}
        onClose={() => setCloudModalOpen(false)}
        locale={locale}
        serverUrl={cloudUrl}
        onChangeServerUrl={(u) => {
          setCloudUrl(u);
          setUrlTestResult(null);
        }}
        onSaveAndTest={(u) => {
          setCloudUrl(u);
          setCloudMode('custom');
          handleTestServer(u);
        }}
      />
    </div>
  );
}

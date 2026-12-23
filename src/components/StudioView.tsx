import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileCode2,
  FileText,
  Loader2,
  Mic,
  Pause,
  Play,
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
  triggerDownload,
} from '../lib/audioEngine';
import {
  CLONE_ENGINES,
  generateClonedVoiceover,
  type CloneEngineId,
  type CloneProgressEvent,
  type CloneResult,
} from '../lib/voiceCloner';
import { COPY, EQ_PRESETS, SAMPLE_SCRIPTS, t } from '../lib/i18n';
import type {
  EqPreset,
  ExportRecord,
  Locale,
  MasteringSettings,
  VoiceProfile,
} from '../types/studio';
import { WaveformView } from './WaveformView';

const CUSTOM_URL_KEY = 'svara_custom_clone_url';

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
  onOpenLocalGuide: () => void;
  onSaveExport: (record: ExportRecord) => Promise<void>;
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
  onOpenLocalGuide,
  onSaveExport,
}: StudioViewProps) {
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>('');
  const [speechState, setSpeechState] = useState<'idle' | 'speaking' | 'paused'>('idle');

  // Real Zero-Shot Voice Cloning state
  const [engineId, setEngineId] = useState<CloneEngineId>('chatterbox-multi');
  const [cloneLang, setCloneLang] = useState<'auto' | 'hi' | 'en'>('auto');
  const [expressiveness, setExpressiveness] = useState<number>(0.5);
  const [customUrl, setCustomUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(CUSTOM_URL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isCloning, setIsCloning] = useState(false);
  const [cloneProgress, setCloneProgress] = useState<CloneProgressEvent | null>(null);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [clonedResult, setClonedResult] = useState<CloneResult | null>(null);
  const [isPlayingClone, setIsPlayingClone] = useState(false);
  const [clonePlayProgress, setClonePlayProgress] = useState(0);
  const [isUploadingQuick, setIsUploadingQuick] = useState(false);

  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const cloneAudioRef = useRef<HTMLAudioElement | null>(null);
  const cloneUrlRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_URL_KEY, customUrl);
    } catch {
      // ignore storage errors
    }
  }, [customUrl]);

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
      stopCloneAudio();
    };
  }, []);

  const stopCloneAudio = () => {
    if (cloneAudioRef.current) {
      cloneAudioRef.current.pause();
      cloneAudioRef.current = null;
    }
    if (cloneUrlRef.current) {
      URL.revokeObjectURL(cloneUrlRef.current);
      cloneUrlRef.current = null;
    }
    setIsPlayingClone(false);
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

  const handleQuickUploadVoice = async (file: File | null) => {
    if (!file) return;
    setCloneError(null);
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
    } catch {
      setCloneError(
        locale === 'hinglish'
          ? 'Audio file decode nahi ho payi. Kripya WAV, MP3 ya M4A file upload karein.'
          : 'Could not read that audio file. Please upload a valid WAV, MP3, M4A, or WebM clip.',
      );
    } finally {
      setIsUploadingQuick(false);
    }
  };

  const handleGenerateClone = async (overrideEngine?: CloneEngineId) => {
    if (!script.trim()) return;
    if (!activeProfile) {
      onOpenProfiles();
      return;
    }

    const chosenEngine = overrideEngine || engineId;
    if (overrideEngine) setEngineId(overrideEngine);

    stopCloneAudio();
    setCloneError(null);
    setClonedResult(null);
    setClonePlayProgress(0);
    setIsCloning(true);

    try {
      const result = await generateClonedVoiceover({
        script,
        profile: activeProfile,
        engineId: chosenEngine,
        customUrl,
        languageOverride: cloneLang,
        expressiveness,
        mastering,
        onProgress: (ev) => setCloneProgress(ev),
      });

      setClonedResult(result);

      // Save automatically to Exports Library
      await onSaveExport({
        id: `exp_${Date.now()}`,
        title: `${activeProfile.name} — ${script.trim().slice(0, 32)}`,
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
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      setCloneError(
        locale === 'hinglish'
          ? `Free voice clone server abhi busy ya unreachable hai (${rawMsg}). Backup Space try karein, ya 2 minute mein apna free Google Colab link banakar paste karein.`
          : `The free voice clone server is currently busy or unreachable (${rawMsg}). Try the Backup Space or paste your own free Google Colab server URL.`,
      );
    } finally {
      setIsCloning(false);
    }
  };

  const togglePlayClone = () => {
    if (!clonedResult) return;
    if (isPlayingClone) {
      stopCloneAudio();
      return;
    }
    stopCloneAudio();
    const url = URL.createObjectURL(clonedResult.wavBlob);
    cloneUrlRef.current = url;
    const audio = new Audio(url);
    cloneAudioRef.current = audio;
    setIsPlayingClone(true);

    audio.ontimeupdate = () => {
      if (audio.duration > 0) {
        setClonePlayProgress(audio.currentTime / audio.duration);
      }
    };
    audio.onended = () => {
      setClonePlayProgress(0);
      stopCloneAudio();
    };
    audio.play().catch(() => stopCloneAudio());
  };

  const handleSeekClone = (ratio: number) => {
    if (cloneAudioRef.current && cloneAudioRef.current.duration > 0) {
      cloneAudioRef.current.currentTime = cloneAudioRef.current.duration * ratio;
      setClonePlayProgress(ratio);
    }
  };

  const handleDownloadCloneWav = () => {
    if (!clonedResult) return;
    const base = (activeProfile?.name || 'my_voice').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    triggerDownload(clonedResult.wavBlob, `${base}_cloned_voiceover.wav`);
  };

  const handlePreviewSpeech = () => {
    if (!script.trim() || !('speechSynthesis' in window)) return;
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
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    triggerDownload(blob, 'svara_voiceover_subtitles.srt');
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
              ? 'Apni aawaz record/upload karein, script likhein, aur seedha "Generate in My Voice" dabakar apni aawaz mein WAV audio download karein.'
              : 'Record or upload your voice sample, enter any script, and generate downloadable WAV audio in your voice—with zero paid API keys.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenLocalGuide}
          className="self-start md:self-auto inline-flex items-center gap-1.5 text-xs font-semibold text-[#121417] underline decoration-[#C7CDD8] underline-offset-4 hover:decoration-[#121417] transition-colors whitespace-nowrap shrink-0"
        >
          <FileCode2 className="h-3.5 w-3.5" />
          {locale === 'hinglish' ? 'Free Colab Server Setup' : 'Free Colab Server Setup'}
        </button>
      </div>

      {/* Main 2-Column Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Script Editor + Voice Clone Generator */}
        <section className="lg:col-span-8 rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
          {/* Voice Profile & Engine Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-[#E3E6EC] px-6 py-4 bg-[#FAFBFC]">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="active-profile-select"
                  className="text-xs font-medium text-[#5B6270]"
                >
                  {locale === 'hinglish' ? '1. Aapki Saved Voice' : '1. Reference Voice Sample'}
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
                    {isUploadingQuick ? 'Saving...' : 'Upload Audio'}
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
                      ? 'Voice sample chunein...'
                      : 'Select voice profile...'}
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
                htmlFor="clone-engine-select"
                className="block text-xs font-medium text-[#5B6270] mb-1.5"
              >
                {locale === 'hinglish' ? '2. Free AI Clone Engine' : '2. Free AI Clone Engine'}
              </label>
              <select
                id="clone-engine-select"
                value={engineId}
                onChange={(e) => setEngineId(e.target.value as CloneEngineId)}
                className="w-full rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-sm text-[#121417] focus:border-[#121417] focus:outline-none"
              >
                {CLONE_ENGINES.map((eng) => (
                  <option key={eng.id} value={eng.id}>
                    {eng.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Custom Free Colab / Local URL Input */}
          {engineId === 'custom' && (
            <div className="border-b border-[#E3E6EC] bg-[#F5F6F8] px-6 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3">
              <label
                htmlFor="custom-clone-url"
                className="text-xs font-semibold text-[#121417] whitespace-nowrap shrink-0"
              >
                Server URL:
              </label>
              <input
                id="custom-clone-url"
                type="url"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://xxxx.gradio.live  or  http://127.0.0.1:7860"
                className="flex-1 rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-xs font-mono text-[#121417] placeholder:text-[#8E96A4] focus:border-[#121417] focus:outline-none"
              />
              <button
                type="button"
                onClick={onOpenLocalGuide}
                className="text-xs font-semibold text-[#C93528] hover:underline whitespace-nowrap shrink-0"
              >
                Get Free Link →
              </button>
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

            {/* Primary Generate in My Voice Action Bar */}
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#E3E6EC]">
              {activeProfile ? (
                <button
                  type="button"
                  onClick={() => handleGenerateClone()}
                  disabled={!script.trim() || isCloning}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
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
                      ? 'Meri Aawaz Mein Generate Karein'
                      : 'Generate in My Voice'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenProfiles}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="h-4 w-4" />
                  {locale === 'hinglish'
                    ? 'Pehle Apni Voice Record / Upload Karein'
                    : 'Upload or Record Your Voice First'}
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
                  ? t(COPY.studio.pauseSpeech, locale)
                  : speechState === 'paused'
                    ? t(COPY.studio.resumeSpeech, locale)
                    : 'Quick Preview'}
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
                  Teleprompter Booth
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

            {/* Live Generation Progress */}
            {isCloning && cloneProgress && (
              <div className="rounded-lg bg-[#F5F6F8] border border-[#DCE0E8] p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-[#121417]">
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
                              ? `${25 + ((cloneProgress.chunkIndex || 1) / cloneProgress.totalChunks) * 58}%`
                              : cloneProgress.stage === 'mastering'
                                ? '90%'
                                : '100%',
                    }}
                  />
                </div>
              </div>
            )}

            {/* Error State with Helpful One-Click Recovery */}
            {cloneError && (
              <div className="rounded-lg border border-[#F5C6C2] bg-[#FEF2F1] p-4 space-y-3 text-xs text-[#7D1D16]">
                <p className="leading-relaxed">{cloneError}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {engineId !== 'tonyassi-xtts' && (
                    <button
                      type="button"
                      onClick={() => handleGenerateClone('tonyassi-xtts')}
                      className="rounded-md bg-[#121417] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#262B35] transition-colors whitespace-nowrap"
                    >
                      Try Backup Space
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenLocalGuide}
                    className="rounded-md border border-[#E4ABA6] bg-white px-3 py-1.5 text-xs font-medium text-[#7D1D16] hover:bg-[#FFF8F7] transition-colors whitespace-nowrap"
                  >
                    Launch Free Google Colab Server
                  </button>
                </div>
              </div>
            )}

            {/* Real Generated Cloned Voice Player Deck */}
            {clonedResult && (
              <div className="rounded-xl bg-[#121418] border border-[#282D36] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-[#F1F3F7]">
                    {activeProfile?.name} — Cloned Voiceover Ready
                  </div>
                  <div className="flex items-center gap-2 text-[#A3ABBC] font-mono tabular-nums">
                    <span>{formatDuration(clonedResult.durationSec)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(clonedResult.wavBlob.size)}</span>
                    <span aria-hidden="true">·</span>
                    <span>WAV</span>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={togglePlayClone}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-[#C93528] text-white hover:bg-[#AD2B20] transition-colors shrink-0"
                    aria-label={isPlayingClone ? 'Pause cloned voiceover' : 'Play cloned voiceover'}
                  >
                    {isPlayingClone ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4 ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <WaveformView
                      peaks={clonedResult.waveformPeaks}
                      progress={clonePlayProgress}
                      onSeek={handleSeekClone}
                      dark
                      height={48}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#282D36]">
                  <span className="text-xs text-[#9BA3B4]">
                    {clonedResult.chunksGenerated > 1
                      ? `${clonedResult.chunksGenerated} chunks stitched & mastered · Saved in Exports`
                      : 'Studio mastered · Saved in Exports'}
                  </span>

                  <button
                    type="button"
                    onClick={handleDownloadCloneWav}
                    className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#121417] hover:bg-[#E8EBF0] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Cloned WAV
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: Voice Clone & Mastering Controls */}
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
                  <span className="text-[#5B6270]">Voice Emotion / Expressiveness</span>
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

            {/* Clean Toggle Switches */}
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

          {/* Info Panel */}
          <div className="rounded-xl border border-[#E3E6EC] bg-white p-5 space-y-2">
            <h3 className="text-xs font-bold text-[#121417]">
              {locale === 'hinglish' ? 'Best Quality Tips' : 'Tips for Best Voice Cloning'}
            </h3>
            <p className="text-xs leading-relaxed text-[#5B6270]">
              {locale === 'hinglish'
                ? 'Reference voice sample 8 se 20 second ka bilkul shaant kamre mein record karein. Free public Hugging Face Spaces kabhi-kabhi busy ho sakte hain — fast aur unlimited cloning ke liye Free Google Colab link use karein.'
                : 'Use a clean 8–20 second voice sample with minimal background noise. Public free Spaces may queue occasionally; for fast unlimited voiceovers, paste your own free Google Colab server link.'}
            </p>
            <button
              type="button"
              onClick={onOpenLocalGuide}
              className="pt-1 text-xs font-semibold text-[#C93528] hover:underline"
            >
              {locale === 'hinglish' ? 'Free Google Colab Link Banayein →' : 'Create Free Colab Server →'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

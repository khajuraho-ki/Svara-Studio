import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Upload,
} from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  masterAudioToWav,
  triggerDownload,
} from '../lib/audioEngine';
import { COPY, EQ_PRESETS, t } from '../lib/i18n';
import type {
  ExportRecord,
  ExportSource,
  Locale,
  MasteringSettings,
  VoiceProfile,
} from '../types/studio';
import { LiveMicVisualizer } from './LiveMicVisualizer';
import { WaveformView } from './WaveformView';

interface BoothViewProps {
  locale: Locale;
  script: string;
  activeProfile: VoiceProfile | null;
  mastering: MasteringSettings;
  onSaveExport: (record: ExportRecord) => Promise<void>;
}

interface CurrentTake {
  title: string;
  source: ExportSource;
  rawBlob: Blob;
  masteredBlob: Blob;
  durationSec: number;
  sampleRate: number;
  waveformPeaks: number[];
  savedToExports: boolean;
}

export function BoothView({
  locale,
  script,
  activeProfile,
  mastering,
  onSaveExport,
}: BoothViewProps) {
  const [fontSize, setFontSize] = useState(26);
  const [autoScroll, setAutoScroll] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentTake, setCurrentTake] = useState<CurrentTake | null>(null);
  const [compareMode, setCompareMode] = useState<'mastered' | 'raw'>('mastered');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const teleprompterRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastScrollTimeRef = useRef<number>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Smooth teleprompter auto-scroll
  useEffect(() => {
    if (!autoScroll) {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      return;
    }

    const basePxPerSec = 26 * mastering.speedRate * (fontSize / 26);
    lastScrollTimeRef.current = performance.now();

    const step = (now: number) => {
      const dt = (now - lastScrollTimeRef.current) / 1000;
      lastScrollTimeRef.current = now;
      const el = teleprompterRef.current;
      if (el) {
        el.scrollTop += basePxPerSec * dt;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
          setAutoScroll(false);
          return;
        }
      }
      scrollRafRef.current = requestAnimationFrame(step);
    };

    scrollRafRef.current = requestAnimationFrame(step);
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, [autoScroll, fontSize, mastering.speedRate]);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (stream) stream.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setIsPlaying(false);
  };

  const processBlob = async (rawBlob: Blob, source: ExportSource, title: string) => {
    setIsProcessing(true);
    setErrorMsg(null);
    stopPlayback();
    setPlayProgress(0);
    try {
      const mastered = await masterAudioToWav(
        rawBlob,
        mastering,
        activeProfile || undefined,
      );
      setCurrentTake({
        title,
        source,
        rawBlob,
        masteredBlob: mastered.wavBlob,
        durationSec: mastered.durationSec,
        sampleRate: mastered.sampleRate,
        waveformPeaks: mastered.waveformPeaks,
        savedToExports: false,
      });
      setCompareMode('mastered');
    } catch {
      setErrorMsg(
        locale === 'hinglish'
          ? 'Audio master nahi ho paya. WAV, MP3 ya fresh recording try karein.'
          : 'Could not process this audio clip. Please try recording again or importing WAV/MP3.',
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const startRecording = async () => {
    setErrorMsg(null);
    stopPlayback();
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      });
      setStream(micStream);
      chunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';

      const recorder = mimeType
        ? new MediaRecorder(micStream, { mimeType })
        : new MediaRecorder(micStream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        micStream.getTracks().forEach((tr) => tr.stop());
        setStream(null);
        setAutoScroll(false);
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size > 0) {
          const defaultTitle =
            script.trim().split(/\n/)[0]?.slice(0, 38) ||
            `Voiceover Take ${new Date().toLocaleTimeString()}`;
          processBlob(blob, 'booth-take', defaultTitle);
        }
      };

      recorder.start(120);
      setIsRecording(true);
      setAutoScroll(true);
      setElapsedSec(0);
      const startTs = performance.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSec((performance.now() - startTs) / 1000);
      }, 100);
    } catch {
      setErrorMsg(
        locale === 'hinglish'
          ? 'Mic access block hai. Browser settings mein mic allow karein ya "Import Rough Audio" se apni audio file dalein.'
          : 'Microphone access is blocked. Allow microphone permission or click Import Rough Audio to master an existing clip.',
      );
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleImportFile = (file: File | null) => {
    if (!file) return;
    const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
    processBlob(file, 'imported-voice', cleanName || 'Imported Voiceover');
  };

  const togglePlayback = (mode: 'mastered' | 'raw' = compareMode) => {
    if (!currentTake) return;
    if (isPlaying && mode === compareMode) {
      stopPlayback();
      return;
    }
    stopPlayback();
    setCompareMode(mode);
    const blob = mode === 'mastered' ? currentTake.masteredBlob : currentTake.rawBlob;
    const url = URL.createObjectURL(blob);
    audioUrlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    setIsPlaying(true);

    audio.ontimeupdate = () => {
      if (audio.duration > 0) {
        setPlayProgress(audio.currentTime / audio.duration);
      }
    };
    audio.onended = () => {
      setPlayProgress(0);
      stopPlayback();
    };
    audio.play().catch(() => stopPlayback());
  };

  const handleSeek = (ratio: number) => {
    if (audioRef.current && audioRef.current.duration > 0) {
      audioRef.current.currentTime = audioRef.current.duration * ratio;
      setPlayProgress(ratio);
    }
  };

  const handleDownloadWav = () => {
    if (!currentTake) return;
    const slug =
      currentTake.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') ||
      'svara_voiceover';
    triggerDownload(currentTake.masteredBlob, `${slug}.wav`);
  };

  const handleSaveToExports = async () => {
    if (!currentTake) return;
    await onSaveExport({
      id: `exp_${Date.now()}`,
      title: currentTake.title.trim() || 'Voiceover Take',
      source: currentTake.source,
      voiceProfileId: activeProfile?.id,
      voiceProfileName: activeProfile?.name,
      durationSec: currentTake.durationSec,
      sampleRate: currentTake.sampleRate,
      sizeBytes: currentTake.masteredBlob.size,
      createdAt: Date.now(),
      audioBlob: currentTake.masteredBlob,
      scriptText: script,
      waveformPeaks: currentTake.waveformPeaks,
      appliedPreset: mastering.eqPreset,
    });
    setCurrentTake({ ...currentTake, savedToExports: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#121417]">
            {t(COPY.booth.heading, locale)}
          </h1>
          <p className="mt-1 text-sm text-[#5B6270] max-w-2xl">
            {t(COPY.booth.subheading, locale)}
          </p>
        </div>

        <div className="text-xs text-[#5B6270] tabular-nums">
          Preset:{' '}
          <span className="font-semibold text-[#121417]">
            {t(EQ_PRESETS[mastering.eqPreset].label, locale)}
          </span>{' '}
          <span aria-hidden="true">·</span> Pitch {mastering.pitchSemitones > 0 ? `+${mastering.pitchSemitones}` : mastering.pitchSemitones} st
          {activeProfile ? (
            <>
              {' '}
              <span aria-hidden="true">·</span> {activeProfile.name}
            </>
          ) : null}
        </div>
      </div>

      {/* Teleprompter Hardware Monitor */}
      <div className="rounded-xl bg-[#121418] border border-[#282D36] overflow-hidden">
        {/* Monitor Control Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#282D36] px-5 py-3 text-xs text-[#A3ABBC]">
          <div className="flex items-center gap-3">
            <span className="font-mono font-medium text-[#E6E9F0] tabular-nums">
              {isRecording ? 'ON AIR' : 'TELEPROMPTER'}
            </span>
            <span className="font-mono tabular-nums text-[#C9D0DE]">
              {formatDuration(elapsedSec)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <span className="whitespace-nowrap">{t(COPY.booth.fontSize, locale)}</span>
              <input
                type="range"
                min={20}
                max={42}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
                className="w-20 accent-[#C93528]"
              />
            </label>

            <button
              type="button"
              onClick={() => setAutoScroll((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                autoScroll
                  ? 'bg-[#C93528] text-white'
                  : 'bg-[#22262F] text-[#E6E9F0] hover:bg-[#2C313D]'
              }`}
            >
              {autoScroll ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {t(COPY.booth.autoScroll, locale)}
            </button>

            <button
              type="button"
              onClick={() => {
                setAutoScroll(false);
                if (teleprompterRef.current) teleprompterRef.current.scrollTop = 0;
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[#22262F] px-2.5 py-1.5 font-medium text-[#E6E9F0] hover:bg-[#2C313D] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              {t(COPY.booth.resetScroll, locale)}
            </button>
          </div>
        </div>

        {/* Teleprompter Script Scroll */}
        <div
          ref={teleprompterRef}
          className="h-64 overflow-y-auto monitor-scroll px-6 py-8 md:px-12"
        >
          <div
            style={{ fontSize }}
            className="mx-auto max-w-3xl leading-relaxed font-medium text-[#F1F3F7] whitespace-pre-wrap"
          >
            {script.trim() ||
              (locale === 'hinglish'
                ? 'Script Studio mein apna script likhein — woh yahan teleprompter par dikhai dega.'
                : 'Write your script in Script Studio to read it smoothly here on the teleprompter.')}
          </div>
        </div>

        {/* Live Waveform Footer */}
        <div className="border-t border-[#282D36] bg-[#161920] px-5 py-3 space-y-3">
          <LiveMicVisualizer stream={stream} active={isRecording} dark height={62} />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {!isRecording ? (
                <button
                  type="button"
                  onClick={startRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] transition-colors whitespace-nowrap shrink-0"
                >
                  <Mic className="h-4 w-4" />
                  {t(COPY.booth.startTake, locale)}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#121417] hover:bg-[#E8EBF0] transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="h-4 w-4 fill-current" />
                  {t(COPY.booth.stopTake, locale)}
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => handleImportFile(e.target.files?.[0] || null)}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isRecording}
                className="inline-flex items-center gap-2 rounded-lg border border-[#383F4E] bg-[#1E222B] px-4 py-2.5 text-sm font-medium text-[#E6E9F0] hover:bg-[#282D38] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                {t(COPY.booth.importAudio, locale)}
              </button>
            </div>

            {isProcessing && (
              <span className="text-xs font-mono text-[#E6E9F0]">
                Mastering WAV...
              </span>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-[#F5C6C2] bg-[#FEF2F1] px-4 py-3 text-sm text-[#9B2219]">
          {errorMsg}
        </div>
      )}

      {/* Mastering & Download Output Deck */}
      <section className="rounded-xl border border-[#E3E6EC] bg-white p-6 space-y-5">
        {!currentTake ? (
          <div className="py-8 text-center text-sm text-[#5B6270]">
            {t(COPY.booth.noTakeYet, locale)}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex-1 max-w-md">
                <input
                  type="text"
                  value={currentTake.title}
                  onChange={(e) =>
                    setCurrentTake({ ...currentTake, title: e.target.value, savedToExports: false })
                  }
                  placeholder={t(COPY.booth.takeTitlePlaceholder, locale)}
                  className="w-full rounded-lg border border-[#D4D9E2] bg-[#FAFBFC] px-3.5 py-2 text-sm font-semibold text-[#121417] focus:border-[#121417] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B6270] tabular-nums">
                <span>{formatDuration(currentTake.durationSec)}</span>
                <span aria-hidden="true">·</span>
                <span>{Math.round(currentTake.sampleRate / 1000 * 10) / 10} kHz 16-bit WAV</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(currentTake.masteredBlob.size)}</span>
              </div>
            </div>

            <div className="flex flex-col gap-4 md:flex-row md:items-center">
              <button
                type="button"
                onClick={() => togglePlayback(compareMode)}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#121417] text-white hover:bg-[#C93528] transition-colors shrink-0"
                aria-label={isPlaying ? 'Pause playback' : 'Play take'}
              >
                {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
              </button>

              <div className="flex-1 min-w-0">
                <WaveformView
                  peaks={currentTake.waveformPeaks}
                  progress={playProgress}
                  onSeek={handleSeek}
                  height={56}
                />
              </div>

              {/* A/B Switch */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F0F2F5] shrink-0">
                <button
                  type="button"
                  onClick={() => togglePlayback('raw')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    compareMode === 'raw'
                      ? 'bg-white text-[#121417] shadow-sm'
                      : 'text-[#5B6270] hover:text-[#121417]'
                  }`}
                >
                  {t(COPY.booth.playRaw, locale)}
                </button>
                <button
                  type="button"
                  onClick={() => togglePlayback('mastered')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    compareMode === 'mastered'
                      ? 'bg-white text-[#121417] shadow-sm'
                      : 'text-[#5B6270] hover:text-[#121417]'
                  }`}
                >
                  {t(COPY.booth.playMastered, locale)}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-[#E3E6EC]">
              <button
                type="button"
                onClick={handleDownloadWav}
                className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                {t(COPY.booth.downloadWav, locale)}
              </button>

              <button
                type="button"
                onClick={handleSaveToExports}
                disabled={currentTake.savedToExports}
                className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-65 transition-colors whitespace-nowrap shrink-0"
              >
                <Check className="h-4 w-4" />
                {currentTake.savedToExports ? 'Saved in Exports' : t(COPY.booth.saveToExports, locale)}
              </button>

              <button
                type="button"
                onClick={() =>
                  processBlob(currentTake.rawBlob, currentTake.source, currentTake.title)
                }
                disabled={isProcessing}
                className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="h-4 w-4" />
                {t(COPY.booth.reprocess, locale)}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

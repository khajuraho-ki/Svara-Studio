import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Mic,
  Pause,
  Play,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  analyzeVoiceAudio,
  computeRecommendedPitch,
  convertBlobToWav,
  formatDuration,
  triggerDownload,
} from '../lib/audioEngine';
import { COPY, RECORD_PROMPTS, t } from '../lib/i18n';
import type { Locale, VoiceAnalysis, VoiceProfile } from '../types/studio';
import { LiveMicVisualizer } from './LiveMicVisualizer';
import { WaveformView } from './WaveformView';

interface ProfilesViewProps {
  locale: Locale;
  profiles: VoiceProfile[];
  activeProfileId: string | null;
  onSelectProfile: (id: string) => void;
  onSaveProfile: (profile: VoiceProfile) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
}

export function ProfilesView({
  locale,
  profiles,
  activeProfileId,
  onSelectProfile,
  onSaveProfile,
  onDeleteProfile,
}: ProfilesViewProps) {
  const [inputMode, setInputMode] = useState<'record' | 'upload'>('record');
  const [promptLang, setPromptLang] = useState<'hi' | 'en'>('hi');
  const [profileName, setProfileName] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingAnalysis, setPendingAnalysis] = useState<VoiceAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playProgress, setPlayProgress] = useState<Record<string, number>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      stopAllAudio();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (stream) {
        stream.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, []);

  const stopAllAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingId(null);
  };

  const togglePlayBlob = (id: string, blob: Blob) => {
    if (playingId === id) {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    const url = URL.createObjectURL(blob);
    audioUrlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    setPlayingId(id);

    audio.ontimeupdate = () => {
      if (audio.duration > 0) {
        setPlayProgress((prev) => ({
          ...prev,
          [id]: audio.currentTime / audio.duration,
        }));
      }
    };
    audio.onended = () => {
      setPlayProgress((prev) => ({ ...prev, [id]: 0 }));
      stopAllAudio();
    };
    audio.play().catch(() => stopAllAudio());
  };

  const startRecording = async () => {
    setMicError(null);
    setPendingBlob(null);
    setPendingAnalysis(null);
    stopAllAudio();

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
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        micStream.getTracks().forEach((tr) => tr.stop());
        setStream(null);
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size > 0) {
          setPendingBlob(blob);
          setIsAnalyzing(true);
          try {
            const analysis = await analyzeVoiceAudio(blob);
            setPendingAnalysis(analysis);
          } catch {
            setMicError(
              locale === 'hinglish'
                ? 'Audio analyze nahi ho paya. Kripya dobara record karein.'
                : 'Could not decode recorded audio. Please try recording again.',
            );
          } finally {
            setIsAnalyzing(false);
          }
        }
      };

      recorder.start(120);
      setIsRecording(true);
      setElapsedSec(0);
      const startTs = performance.now();
      timerRef.current = window.setInterval(() => {
        setElapsedSec((performance.now() - startTs) / 1000);
      }, 100);
    } catch {
      setMicError(
        locale === 'hinglish'
          ? 'Microphone permission nahi mili. Browser settings mein mic allow karein ya "Upload Audio" tab se apni file dalein.'
          : 'Microphone access was blocked. Allow microphone permission or switch to Upload Audio to import a voice sample.',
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

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setMicError(null);
    stopAllAudio();
    setPendingBlob(file);
    if (!profileName.trim()) {
      setProfileName(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '));
    }
    setIsAnalyzing(true);
    try {
      const analysis = await analyzeVoiceAudio(file);
      setPendingAnalysis(analysis);
    } catch {
      setPendingBlob(null);
      setPendingAnalysis(null);
      setMicError(
        locale === 'hinglish'
          ? 'Yeh audio file browser mein decode nahi hui. WAV ya MP3 file try karein.'
          : 'This audio format could not be decoded. Please upload a WAV, MP3, M4A, or WebM file.',
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSave = async () => {
    if (!pendingBlob || !pendingAnalysis) return;
    setIsSaving(true);
    try {
      const finalName =
        profileName.trim() ||
        (locale === 'hinglish'
          ? `Meri Aawaz ${profiles.length + 1}`
          : `Voice Profile ${profiles.length + 1}`);

      const now = Date.now();
      const profile: VoiceProfile = {
        id: `vp_${now}`,
        name: finalName,
        language: promptLang === 'hi' ? 'hi-IN' : 'en-IN',
        createdAt: now,
        updatedAt: now,
        audioBlob: pendingBlob,
        mimeType: pendingBlob.type || 'audio/webm',
        analysis: pendingAnalysis,
        recommendedPitch: computeRecommendedPitch(pendingAnalysis.pitchHz),
        recommendedRate: Number(
          Math.max(0.75, Math.min(1.25, pendingAnalysis.estimatedWpm / 145)).toFixed(2),
        ),
      };

      await onSaveProfile(profile);
      setProfileName('');
      setPendingBlob(null);
      setPendingAnalysis(null);
      setElapsedSec(0);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadSample = async (profile: VoiceProfile) => {
    try {
      const wav = await convertBlobToWav(profile.audioBlob);
      const safeName = profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'voice';
      triggerDownload(wav, `${safeName}_sample.wav`);
    } catch {
      triggerDownload(profile.audioBlob, `${profile.name}_sample.webm`);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#121417]">
            {t(COPY.profiles.heading, locale)}
          </h1>
          <p className="mt-1 text-sm text-[#5B6270] max-w-2xl">
            {t(COPY.profiles.subheading, locale)}
          </p>
        </div>
        <div className="text-xs text-[#5B6270] tabular-nums">
          {profiles.length} saved locally <span aria-hidden="true">·</span> IndexedDB
        </div>
      </div>

      {/* Capture / Upload Panel */}
      <div className="rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E3E6EC] px-6 py-4">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F0F2F5]">
            <button
              type="button"
              onClick={() => setInputMode('record')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'record'
                  ? 'bg-white text-[#121417] shadow-sm'
                  : 'text-[#5B6270] hover:text-[#121417]'
              }`}
            >
              {t(COPY.profiles.recordTab, locale)}
            </button>
            <button
              type="button"
              onClick={() => setInputMode('upload')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                inputMode === 'upload'
                  ? 'bg-white text-[#121417] shadow-sm'
                  : 'text-[#5B6270] hover:text-[#121417]'
              }`}
            >
              {t(COPY.profiles.uploadTab, locale)}
            </button>
          </div>

          {inputMode === 'record' && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[#5B6270]">Prompt:</span>
              <button
                type="button"
                onClick={() => setPromptLang('hi')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  promptLang === 'hi'
                    ? 'bg-[#121417] text-white'
                    : 'text-[#5B6270] hover:bg-[#F0F2F5]'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => setPromptLang('en')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  promptLang === 'en'
                    ? 'bg-[#121417] text-white'
                    : 'text-[#5B6270] hover:bg-[#F0F2F5]'
                }`}
              >
                English
              </button>
            </div>
          )}
        </div>

        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-4">
              {inputMode === 'record' ? (
                <>
                  <div className="rounded-lg bg-[#F5F6F8] px-4 py-3.5 text-sm leading-relaxed text-[#2A303C]">
                    <div className="text-xs font-medium text-[#5B6270] mb-1">
                      {t(COPY.profiles.promptHint, locale)}
                    </div>
                    <p>{RECORD_PROMPTS[promptLang]}</p>
                  </div>

                  <div className="rounded-xl bg-[#121418] p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs font-mono text-[#9BA3B4] tabular-nums">
                      <span>{isRecording ? 'RECORDING' : pendingBlob ? 'SAMPLE READY' : 'MIC STANDBY'}</span>
                      <span className={isRecording ? 'text-[#F87171]' : 'text-[#E3E7EF]'}>
                        {formatDuration(pendingAnalysis ? pendingAnalysis.durationSec : elapsedSec)}
                      </span>
                    </div>
                    <LiveMicVisualizer stream={stream} active={isRecording} dark height={82} />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={startRecording}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] transition-colors whitespace-nowrap shrink-0"
                      >
                        <Mic className="h-4 w-4" />
                        {t(COPY.profiles.startRec, locale)}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopRecording}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#121417] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#262B35] transition-colors whitespace-nowrap shrink-0"
                      >
                        <Square className="h-4 w-4 fill-current" />
                        {t(COPY.profiles.stopRec, locale)}
                      </button>
                    )}

                    {pendingBlob && !isRecording && (
                      <>
                        <button
                          type="button"
                          onClick={() => togglePlayBlob('pending', pendingBlob)}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
                        >
                          {playingId === 'pending' ? (
                            <Pause className="h-4 w-4" />
                          ) : (
                            <Play className="h-4 w-4" />
                          )}
                          {playingId === 'pending' ? 'Pause' : 'Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            stopAllAudio();
                            setPendingBlob(null);
                            setPendingAnalysis(null);
                            setElapsedSec(0);
                          }}
                          className="text-sm font-medium text-[#5B6270] hover:text-[#121417] px-2 py-2"
                        >
                          {t(COPY.profiles.discardRec, locale)}
                        </button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFileChange(e.dataTransfer.files?.[0] || null);
                  }}
                  className="rounded-xl border border-dashed border-[#C7CDD8] bg-[#F8F9FB] px-6 py-10 text-center space-y-3"
                >
                  <Upload className="h-7 w-7 text-[#5B6270] mx-auto" />
                  <p className="text-sm text-[#2A303C] max-w-sm mx-auto">
                    {t(COPY.profiles.uploadPrompt, locale)}
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                  />
                  <div className="flex items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#121417] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#242830] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Upload className="h-4 w-4" />
                      {t(COPY.profiles.browseFile, locale)}
                    </button>
                    {pendingBlob && (
                      <button
                        type="button"
                        onClick={() => togglePlayBlob('pending', pendingBlob)}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
                      >
                        {playingId === 'pending' ? (
                          <Pause className="h-4 w-4" />
                        ) : (
                          <Play className="h-4 w-4" />
                        )}
                        Preview
                      </button>
                    )}
                  </div>
                </div>
              )}

              {micError && (
                <div className="rounded-lg border border-[#F5C6C2] bg-[#FEF2F1] px-4 py-3 text-sm text-[#9B2219]">
                  {micError}
                </div>
              )}
            </div>

            {/* Right: Live Analysis & Save */}
            <div className="lg:col-span-5 space-y-5 lg:border-l lg:border-[#E3E6EC] lg:pl-6">
              <div>
                <label
                  htmlFor="profile-name-input"
                  className="block text-xs font-medium text-[#5B6270] mb-1.5"
                >
                  {t(COPY.profiles.voiceNameLabel, locale)}
                </label>
                <input
                  id="profile-name-input"
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder={t(COPY.profiles.voiceNamePlaceholder, locale)}
                  className="w-full rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-sm text-[#121417] placeholder:text-[#8E96A4] focus:border-[#121417] focus:outline-none"
                />
              </div>

              {isAnalyzing ? (
                <div className="rounded-lg bg-[#F5F6F8] p-4 text-sm text-[#5B6270]">
                  {locale === 'hinglish'
                    ? 'Aawaz ka pitch, speed aur tone analyze ho raha hai...'
                    : 'Analyzing pitch, speaking pace, and spectral tone...'}
                </div>
              ) : pendingAnalysis ? (
                <div className="space-y-4">
                  <WaveformView
                    peaks={pendingAnalysis.waveformPeaks}
                    progress={playProgress.pending || 0}
                    height={44}
                  />

                  <div className="grid grid-cols-3 gap-3 text-left border-t border-b border-[#E3E6EC] py-3">
                    <div>
                      <div className="text-xs text-[#5B6270]">Pitch</div>
                      <div className="font-mono text-sm font-semibold text-[#121417] tabular-nums">
                        {pendingAnalysis.pitchHz > 0 ? `${pendingAnalysis.pitchHz} Hz` : 'Auto'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[#5B6270]">Pace</div>
                      <div className="font-mono text-sm font-semibold text-[#121417] tabular-nums">
                        {pendingAnalysis.estimatedWpm} WPM
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-[#5B6270]">Level</div>
                      <div className="font-mono text-sm font-semibold text-[#121417] tabular-nums">
                        {pendingAnalysis.rmsDb} dB
                      </div>
                    </div>
                  </div>

                  {/* Spectral Balance */}
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-[#5B6270]">Spectral Tone Profile</div>
                    {(
                      [
                        ['Warmth', pendingAnalysis.spectral.warmth],
                        ['Mid Body', pendingAnalysis.spectral.body],
                        ['Clarity', pendingAnalysis.spectral.presence],
                        ['Air', pendingAnalysis.spectral.air],
                      ] as const
                    ).map(([label, val]) => (
                      <div key={label} className="flex items-center gap-3 text-xs">
                        <span className="w-16 text-[#5B6270] shrink-0">{label}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-[#E8EBF0] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#121417]"
                            style={{ width: `${val}%` }}
                          />
                        </div>
                        <span className="w-8 text-right font-mono text-[#5B6270] tabular-nums">
                          {val}
                        </span>
                      </div>
                    ))}
                  </div>

                  <p className="text-xs text-[#5B6270]">{pendingAnalysis.qualityNote}</p>

                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={isSaving}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#121417] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#242830] disabled:opacity-50 transition-colors"
                  >
                    <Check className="h-4 w-4" />
                    {isSaving ? 'Saving...' : t(COPY.profiles.saveProfile, locale)}
                  </button>
                </div>
              ) : (
                <div className="rounded-lg bg-[#F5F6F8] p-4 text-sm text-[#5B6270] leading-relaxed">
                  {locale === 'hinglish'
                    ? 'Jab aap sample record ya upload kar lenge, yahan aapka real pitch (Hz), speaking pace (WPM) aur vocal EQ profile dikhega.'
                    : 'After recording or uploading a sample, your detected pitch (Hz), speaking pace (WPM), and spectral tone balance will appear here.'}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Saved Profiles List */}
      <section className="space-y-4">
        <h2 className="text-lg font-bold text-[#121417]">
          {t(COPY.profiles.savedTitle, locale)}
        </h2>

        {profiles.length === 0 ? (
          <div className="rounded-xl border border-[#E3E6EC] bg-white px-6 py-10 text-center text-sm text-[#5B6270]">
            {t(COPY.profiles.emptySaved, locale)}
          </div>
        ) : (
          <div className="divide-y divide-[#E3E6EC] rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
            {profiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              const isPlaying = playingId === profile.id;

              return (
                <div
                  key={profile.id}
                  className="flex flex-col gap-4 p-5 md:flex-row md:items-center md:justify-between hover:bg-[#FAFBFC] transition-colors"
                >
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => togglePlayBlob(profile.id, profile.audioBlob)}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-[#121417] text-white hover:bg-[#C93528] transition-colors shrink-0"
                      aria-label={isPlaying ? `Pause ${profile.name}` : `Play ${profile.name}`}
                    >
                      {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-[#121417] truncate">
                          {profile.name}
                        </h3>
                        {isActive && (
                          <span className="text-xs font-medium text-[#0E7A56]">
                            · {t(COPY.profiles.activeBadge, locale)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5B6270] tabular-nums">
                        <span>{profile.analysis.pitchHz > 0 ? `${profile.analysis.pitchHz} Hz (${profile.analysis.pitchLabel})` : 'Auto Pitch'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{profile.analysis.estimatedWpm} WPM</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDuration(profile.analysis.durationSec)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="w-full md:w-44 shrink-0">
                    <WaveformView
                      peaks={profile.analysis.waveformPeaks}
                      progress={playProgress[profile.id] || 0}
                      height={32}
                    />
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => onSelectProfile(profile.id)}
                        className="rounded-lg border border-[#D4D9E2] bg-white px-3 py-1.5 text-xs font-medium text-[#121417] hover:bg-[#F0F2F5] transition-colors whitespace-nowrap"
                      >
                        {t(COPY.profiles.useVoice, locale)}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDownloadSample(profile)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3 py-1.5 text-xs font-medium text-[#121417] hover:bg-[#F0F2F5] transition-colors whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t(COPY.profiles.downloadSample, locale)}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (playingId === profile.id) stopAllAudio();
                        onDeleteProfile(profile.id);
                      }}
                      className="rounded-lg p-1.5 text-[#7C8494] hover:bg-[#FEF2F1] hover:text-[#C93528] transition-colors"
                      aria-label={`Delete ${profile.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

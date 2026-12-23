import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import {
  decodeBlobToAudioBuffer,
  detectScriptLanguage,
  encodeWavBlob,
  formatClock,
  generateSrtContent,
  masterAudioToWav,
  triggerDownload,
} from '../lib/audioEngine';
import { SAMPLE_SCRIPTS } from '../lib/i18n';
import type { ExportRecord, Locale, MasteringSettings } from '../types/studio';

interface TextToVoiceViewProps {
  locale: Locale;
  script: string;
  onChangeScript: (val: string) => void;
  mastering: MasteringSettings;
  onSaveExport: (record: ExportRecord) => Promise<void>;
}

const TEST_LINE_HI = 'नमस्ते, यह आपके डिवाइस की सिस्टम आवाज़ का टेस्ट है।';
const TEST_LINE_EN = 'Hello, this is a preview of this built-in system voice.';

export function TextToVoiceView({
  locale,
  script,
  onChangeScript,
  mastering,
  onSaveExport,
}: TextToVoiceViewProps) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedUri, setSelectedUri] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | 'hi' | 'en'>('all');
  const [pitch, setPitch] = useState(1.0);
  const [rate, setRate] = useState(1.0);
  const [volume, setVolume] = useState(1.0);

  const [speechState, setSpeechState] = useState<'idle' | 'speaking' | 'paused'>('idle');
  const [activeCharIdx, setActiveCharIdx] = useState<number>(-1);
  const [notice, setNotice] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    if (!supported) return;

    const loadVoices = () => {
      const all = window.speechSynthesis.getVoices() || [];
      const sorted = [...all].sort((a, b) => {
        const rank = (lang: string) => {
          const l = lang.toLowerCase();
          if (l.startsWith('hi')) return 0;
          if (l === 'en-in') return 1;
          if (l.startsWith('en')) return 2;
          return 3;
        };
        return rank(a.lang) - rank(b.lang) || a.name.localeCompare(b.name);
      });
      setVoices(sorted);

      if (sorted.length > 0 && !selectedUri) {
        const detected = detectScriptLanguage(script);
        const match =
          sorted.find((v) => v.lang.toLowerCase() === detected.toLowerCase()) ||
          sorted.find((v) => v.lang.toLowerCase().startsWith(detected.slice(0, 2))) ||
          sorted[0];
        if (match) setSelectedUri(match.voiceURI);
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  const filteredVoices = useMemo(() => {
    if (langFilter === 'all') return voices;
    return voices.filter((v) => v.lang.toLowerCase().startsWith(langFilter));
  }, [voices, langFilter]);

  const selectedVoice = useMemo(
    () => voices.find((v) => v.voiceURI === selectedUri) || null,
    [voices, selectedUri],
  );

  const wordCount = useMemo(() => {
    const trimmed = script.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [script]);

  const estSeconds = useMemo(() => {
    if (wordCount === 0) return 0;
    return Math.round((wordCount / Math.max(85, 145 * rate)) * 60);
  }, [wordCount, rate]);

  const speakText = (text: string, voiceOverride?: SpeechSynthesisVoice, trackBoundary = true) => {
    if (!supported || !text.trim()) return;
    window.speechSynthesis.cancel();

    const u = new SpeechSynthesisUtterance(text);
    const chosen = voiceOverride || selectedVoice;
    if (chosen) {
      u.voice = chosen;
      u.lang = chosen.lang;
    } else {
      u.lang = detectScriptLanguage(text);
    }
    u.pitch = pitch;
    u.rate = rate;
    u.volume = volume;

    if (trackBoundary) {
      u.onboundary = (event) => {
        if (typeof event.charIndex === 'number') {
          setActiveCharIdx(event.charIndex);
        }
      };
    }

    u.onend = () => {
      setSpeechState('idle');
      setActiveCharIdx(-1);
    };
    u.onerror = () => {
      setSpeechState('idle');
      setActiveCharIdx(-1);
    };

    setSpeechState('speaking');
    window.speechSynthesis.speak(u);
  };

  const handlePlayToggle = () => {
    if (!supported || !script.trim()) return;
    setNotice(null);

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
    speakText(script, undefined, true);
  };

  const handleStop = () => {
    if (supported) window.speechSynthesis.cancel();
    setSpeechState('idle');
    setActiveCharIdx(-1);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleTestVoice = (voice: SpeechSynthesisVoice) => {
    setSelectedUri(voice.voiceURI);
    const sampleLine = voice.lang.toLowerCase().startsWith('hi') ? TEST_LINE_HI : TEST_LINE_EN;
    speakText(sampleLine, voice, false);
  };

  const handleCaptureWav = async () => {
    if (!supported || !script.trim()) return;
    setNotice(null);

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setNotice(
        locale === 'hinglish'
          ? 'Is browser mein system voice direct WAV capture supported nahi hai. Aap Play dabakar sun sakte hain, ya Chrome/Edge desktop par "Share tab audio" on karke capture kar sakte hain.'
          : 'Direct tab-audio WAV capture is not available in this browser view. Play works immediately, or open in desktop Chrome/Edge to capture tab audio as WAV.',
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      const audioTracks = displayStream.getAudioTracks();
      if (audioTracks.length === 0) {
        displayStream.getTracks().forEach((tr) => tr.stop());
        setNotice(
          locale === 'hinglish'
            ? 'Share popup mein "Share tab audio" switch ON karein taaki system voice WAV mein record ho sake.'
            : 'Enable "Share tab audio" in the browser prompt so the system voice can be saved as WAV.',
        );
        return;
      }

      const audioStream = new MediaStream(audioTracks);
      displayStream.getVideoTracks().forEach((tr) => tr.stop());

      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(audioStream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        audioStream.getTracks().forEach((tr) => tr.stop());
        setIsCapturing(false);
        setSpeechState('idle');
        setActiveCharIdx(-1);

        const rawBlob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (rawBlob.size < 200) return;

        try {
          const mastered = await masterAudioToWav(rawBlob, {
            ...mastering,
            pitchSemitones: 0,
            trimSilence: true,
          });
          triggerDownload(mastered.wavBlob, `svara_system_voice_${Date.now()}.wav`);

          await onSaveExport({
            id: `exp_${Date.now()}`,
            title: `System Voice — ${script.trim().slice(0, 32)}`,
            source: 'tts-capture',
            durationSec: mastered.durationSec,
            sampleRate: mastered.sampleRate,
            sizeBytes: mastered.wavBlob.size,
            createdAt: Date.now(),
            audioBlob: mastered.wavBlob,
            scriptText: script,
            waveformPeaks: mastered.waveformPeaks,
            appliedPreset: mastering.eqPreset,
          });

          setNotice(
            locale === 'hinglish'
              ? 'System voice WAV file download ho gayi aur Exports mein save ho gayi!'
              : 'System voice WAV downloaded and saved to your Exports library.',
          );
        } catch {
          const decoded = await decodeBlobToAudioBuffer(rawBlob);
          triggerDownload(encodeWavBlob(decoded), `svara_system_voice_${Date.now()}.wav`);
        }
      };

      setIsCapturing(true);
      recorder.start(100);
      window.speechSynthesis.cancel();

      const u = new SpeechSynthesisUtterance(script);
      if (selectedVoice) {
        u.voice = selectedVoice;
        u.lang = selectedVoice.lang;
      } else {
        u.lang = detectScriptLanguage(script);
      }
      u.pitch = pitch;
      u.rate = rate;
      u.volume = volume;
      u.onboundary = (event) => {
        if (typeof event.charIndex === 'number') setActiveCharIdx(event.charIndex);
      };
      u.onend = () => {
        setTimeout(() => {
          if (recorder.state !== 'inactive') recorder.stop();
        }, 350);
      };
      u.onerror = () => {
        if (recorder.state !== 'inactive') recorder.stop();
      };
      setSpeechState('speaking');
      window.speechSynthesis.speak(u);
    } catch {
      setIsCapturing(false);
      setNotice(
        locale === 'hinglish'
          ? 'Is preview window mein tab-audio capture blocked ho sakta hai. Direct sunne ke liye "Play Voice" bilkul free kaam karta hai!'
          : 'Tab-audio capture was cancelled or blocked by this preview frame. Direct playback via Play Voice works instantly.',
      );
    }
  };

  const handleDownloadSrt = () => {
    if (!script.trim()) return;
    const srt = generateSrtContent(script, Math.round(145 * rate), mastering.pauseBetweenLinesMs);
    triggerDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), 'system_voice_subtitles.srt');
  };

  // Highlight active word/line slice during live playback
  const readProgressPct = useMemo(() => {
    if (speechState === 'idle' || activeCharIdx < 0 || script.length === 0) return 0;
    return Math.min(100, Math.round((activeCharIdx / script.length) * 100));
  }, [speechState, activeCharIdx, script.length]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#121417]">
            {locale === 'hinglish' ? 'Seedha Text to Voice' : 'Direct Text to Voice'}
          </h1>
          <p className="mt-1 text-sm text-[#5B6270] max-w-2xl">
            {locale === 'hinglish'
              ? 'Koi voice record karne ki zaroorat nahi — script dalein aur turant apne device ki built-in system aawaz mein sunein.'
              : 'No voice sample needed—paste any script and hear it immediately using your device’s built-in system voices.'}
          </p>
        </div>

        <div className="text-xs text-[#5B6270] tabular-nums">
          {voices.length} system voices available <span aria-hidden="true">·</span> 100% Free Offline
        </div>
      </div>

      {!supported && (
        <div className="rounded-xl border border-[#F5C6C2] bg-[#FEF2F1] p-5 text-sm text-[#7D1D16]">
          Your browser does not support built-in Speech Synthesis. Please open this app in Chrome, Edge, or Safari.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Script Input + Playback */}
        <section className="lg:col-span-8 rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E6EC] px-6 py-4 bg-[#FAFBFC]">
            <label htmlFor="tts-voice-select" className="text-xs font-semibold text-[#121417]">
              {locale === 'hinglish' ? 'System Voice Chunein' : 'Select System Voice'}
            </label>

            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#E9ECF2]">
              {(
                [
                  ['all', 'All'],
                  ['hi', 'Hindi'],
                  ['en', 'English'],
                ] as const
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLangFilter(code)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    langFilter === code
                      ? 'bg-white text-[#121417] shadow-sm'
                      : 'text-[#5B6270] hover:text-[#121417]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-6 space-y-5">
            <select
              id="tts-voice-select"
              value={selectedUri}
              onChange={(e) => setSelectedUri(e.target.value)}
              className="w-full rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-sm text-[#121417] focus:border-[#121417] focus:outline-none"
            >
              {filteredVoices.length === 0 ? (
                <option value="">
                  {locale === 'hinglish'
                    ? 'Is language ki koi system voice installed nahi hai'
                    : 'No installed system voices for this language'}
                </option>
              ) : (
                filteredVoices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} — {v.lang}
                  </option>
                ))
              )}
            </select>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="tts-script-box" className="text-xs font-semibold text-[#121417]">
                  {locale === 'hinglish' ? 'Script Likhein ya Paste Karein' : 'Script Text'}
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
                      onClick={() => {
                        handleStop();
                        onChangeScript('');
                      }}
                      className="px-2 py-1 text-xs font-medium text-[#7C8494] hover:text-[#C93528] transition-colors"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <textarea
                id="tts-script-box"
                value={script}
                onChange={(e) => onChangeScript(e.target.value)}
                rows={8}
                placeholder={
                  locale === 'hinglish'
                    ? 'Yahan apna script dalein — Play dabate hi system ki aawaz aa jayegi...'
                    : 'Paste or type your script here and click Play Voice...'
                }
                className="w-full rounded-xl border border-[#E3E6EC] bg-[#FAFBFC] p-4 text-[15px] leading-relaxed text-[#121417] placeholder:text-[#8E96A4] focus:border-[#121417] focus:bg-white focus:outline-none resize-y studio-scroll"
              />

              {/* Subtle Playback Progress Bar */}
              {speechState !== 'idle' && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-[#E6E9EF] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#C93528] transition-all duration-150"
                      style={{ width: `${Math.max(4, readProgressPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#5B6270] tabular-nums">
                    <span className="text-[#0E7A56] font-medium">
                      {speechState === 'paused' ? 'Paused' : 'Speaking now...'}
                    </span>
                    <span className="font-mono">{readProgressPct}%</span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B6270] tabular-nums">
                <span>
                  <strong className="text-[#121417] font-semibold">{wordCount}</strong> words
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="text-[#121417] font-semibold">{script.length}</strong> chars
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  est. <strong className="text-[#121417] font-mono font-semibold">{formatClock(estSeconds)}</strong>
                </span>
              </div>
            </div>

            {/* Action Controls */}
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#E3E6EC]">
              <button
                type="button"
                onClick={handlePlayToggle}
                disabled={!supported || !script.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#C93528] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#AD2B20] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                {speechState === 'speaking' ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4 ml-0.5" />
                )}
                {speechState === 'speaking'
                  ? 'Pause'
                  : speechState === 'paused'
                    ? 'Resume'
                    : locale === 'hinglish'
                      ? 'System Voice Suno'
                      : 'Play System Voice'}
              </button>

              {speechState !== 'idle' && (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop
                </button>
              )}

              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <button
                  type="button"
                  onClick={handleCaptureWav}
                  disabled={!supported || !script.trim() || isCapturing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  {isCapturing ? 'Capturing...' : 'Capture WAV'}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadSrt}
                  disabled={!script.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3.5 py-2.5 text-xs font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Download SRT
                </button>
              </div>
            </div>

            {notice && (
              <div className="rounded-lg bg-[#F5F6F8] border border-[#DCE0E8] px-4 py-3 text-xs leading-relaxed text-[#2A303C]">
                {notice}
              </div>
            )}
          </div>
        </section>

        {/* Right: Voice Controls & Quick Voice List */}
        <aside className="lg:col-span-4 space-y-5">
          <div className="rounded-xl border border-[#E3E6EC] bg-white p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#121417]">
                {locale === 'hinglish' ? 'Aawaz Controls' : 'Voice Controls'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setPitch(1.0);
                  setRate(1.0);
                  setVolume(1.0);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#5B6270] hover:text-[#121417]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">Pitch</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {pitch.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.8}
                  step={0.05}
                  value={pitch}
                  onChange={(e) => setPitch(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">Speed</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {rate.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={rate}
                  onChange={(e) => setRate(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#5B6270]">Volume</span>
                  <span className="font-mono font-medium text-[#121417] tabular-nums">
                    {Math.round(volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>
            </div>
          </div>

          {/* Installed Voices Audition List */}
          <div className="rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
            <div className="border-b border-[#E3E6EC] px-5 py-3.5 text-xs font-bold text-[#121417]">
              {locale === 'hinglish'
                ? 'Installed Voices Test Karein'
                : 'Audition Installed Voices'}
            </div>

            {filteredVoices.length === 0 ? (
              <div className="p-5 text-xs text-[#5B6270]">
                {locale === 'hinglish'
                  ? 'Koi voice nahi mili. Filter ko "All" par rakhein.'
                  : 'No voices match this filter. Switch filter to All.'}
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto studio-scroll divide-y divide-[#E3E6EC]">
                {filteredVoices.slice(0, 24).map((v) => {
                  const isSelected = v.voiceURI === selectedUri;
                  return (
                    <div
                      key={v.voiceURI}
                      className={`flex items-center justify-between gap-3 px-5 py-2.5 text-xs transition-colors ${
                        isSelected ? 'bg-[#FAFBFC]' : 'hover:bg-[#FAFBFC]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedUri(v.voiceURI)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div
                          className={`truncate ${
                            isSelected ? 'font-semibold text-[#121417]' : 'text-[#2A303C]'
                          }`}
                        >
                          {v.name}
                        </div>
                        <div className="text-[11px] text-[#7C8494] font-mono">{v.lang}</div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleTestVoice(v)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#D4D9E2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#121417] hover:bg-[#121417] hover:text-white hover:border-[#121417] transition-colors shrink-0"
                      >
                        <Volume2 className="h-3 w-3" />
                        Test
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

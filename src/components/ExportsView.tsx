import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, Pause, Play, Search, Trash2 } from 'lucide-react';
import {
  formatBytes,
  formatDuration,
  generateSrtContent,
  triggerDownload,
} from '../lib/audioEngine';
import { COPY, t } from '../lib/i18n';
import type { ExportRecord, ExportSource, Locale } from '../types/studio';
import { WaveformView } from './WaveformView';

interface ExportsViewProps {
  locale: Locale;
  exportsList: ExportRecord[];
  onDeleteExport: (id: string) => Promise<void>;
  onOpenBooth: () => void;
}

const SOURCE_LABELS: Record<ExportSource, Record<Locale, string>> = {
  'cloned-voice': { hinglish: 'Cloned Voice', en: 'Cloned Voice' },
  'booth-take': { hinglish: 'Booth Take', en: 'Booth Take' },
  'imported-voice': { hinglish: 'Mastered Import', en: 'Mastered Import' },
  'tts-capture': { hinglish: 'Speech Capture', en: 'Speech Capture' },
  'voice-sample': { hinglish: 'Voice Sample', en: 'Voice Sample' },
};

export function ExportsView({
  locale,
  exportsList,
  onDeleteExport,
  onOpenBooth,
}: ExportsViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'cloned-voice' | 'booth-take' | 'imported-voice'>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, number>>({});

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => stopAudio();
  }, []);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setPlayingId(null);
  };

  const togglePlay = (record: ExportRecord) => {
    if (playingId === record.id) {
      stopAudio();
      return;
    }
    stopAudio();
    const url = URL.createObjectURL(record.audioBlob);
    urlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    setPlayingId(record.id);

    audio.ontimeupdate = () => {
      if (audio.duration > 0) {
        setProgress((prev) => ({
          ...prev,
          [record.id]: audio.currentTime / audio.duration,
        }));
      }
    };
    audio.onended = () => {
      setProgress((prev) => ({ ...prev, [record.id]: 0 }));
      stopAudio();
    };
    audio.play().catch(() => stopAudio());
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return exportsList.filter((item) => {
      const matchesFilter = filter === 'all' || item.source === filter;
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        (item.voiceProfileName || '').toLowerCase().includes(q);
      return matchesFilter && matchesQuery;
    });
  }, [exportsList, query, filter]);

  const handleDownloadWav = (record: ExportRecord) => {
    const slug =
      record.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') ||
      'svara_export';
    triggerDownload(record.audioBlob, `${slug}.wav`);
  };

  const handleDownloadSrt = (record: ExportRecord) => {
    if (!record.scriptText) return;
    const srt = generateSrtContent(record.scriptText, 140, 350);
    const slug =
      record.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') ||
      'svara_subtitles';
    triggerDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${slug}.srt`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#121417]">
            {t(COPY.exports.heading, locale)}
          </h1>
          <p className="mt-1 text-sm text-[#5B6270] max-w-2xl">
            {t(COPY.exports.subheading, locale)}
          </p>
        </div>

        <div className="text-xs text-[#5B6270] tabular-nums">
          {exportsList.length} files stored locally
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#E9ECF2] self-start overflow-x-auto max-w-full">
          {(
            [
              ['all', t(COPY.exports.allFilter, locale)],
              ['cloned-voice', 'Cloned Voice'],
              ['booth-take', t(COPY.exports.takesFilter, locale)],
              ['imported-voice', t(COPY.exports.importsFilter, locale)],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === key
                  ? 'bg-white text-[#121417] shadow-sm'
                  : 'text-[#5B6270] hover:text-[#121417]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="h-4 w-4 text-[#7C8494] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(COPY.exports.searchPlaceholder, locale)}
            className="w-full rounded-lg border border-[#D4D9E2] bg-white pl-9 pr-3 py-2 text-sm text-[#121417] placeholder:text-[#8E96A4] focus:border-[#121417] focus:outline-none"
          />
        </div>
      </div>

      {/* List */}
      {exportsList.length === 0 ? (
        <div className="rounded-xl border border-[#E3E6EC] bg-white px-6 py-14 text-center space-y-3">
          <h2 className="text-base font-bold text-[#121417]">
            {t(COPY.exports.emptyTitle, locale)}
          </h2>
          <p className="text-sm text-[#5B6270] max-w-md mx-auto">
            {t(COPY.exports.emptyBody, locale)}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onOpenBooth}
              className="rounded-lg bg-[#121417] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#242830] transition-colors whitespace-nowrap"
            >
              {t(COPY.exports.goToBooth, locale)}
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-[#E3E6EC] bg-white px-6 py-10 text-center text-sm text-[#5B6270]">
          No matching exports found.
        </div>
      ) : (
        <div className="divide-y divide-[#E3E6EC] rounded-xl border border-[#E3E6EC] bg-white overflow-hidden">
          {filtered.map((record) => {
            const isPlaying = playingId === record.id;
            const dateStr = new Date(record.createdAt).toLocaleDateString(undefined, {
              day: 'numeric',
              month: 'short',
            });

            return (
              <div
                key={record.id}
                className="flex flex-col gap-4 p-5 md:flex-row md:items-center md:justify-between hover:bg-[#FAFBFC] transition-colors"
              >
                <div className="flex items-center gap-4 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => togglePlay(record)}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#121417] text-white hover:bg-[#C93528] transition-colors shrink-0"
                    aria-label={isPlaying ? `Pause ${record.title}` : `Play ${record.title}`}
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-[#121417] truncate">
                      {record.title}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5B6270] tabular-nums">
                      <span>{t(SOURCE_LABELS[record.source], locale)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDuration(record.durationSec)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(record.sizeBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dateStr}</span>
                      {record.voiceProfileName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{record.voiceProfileName}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="w-full md:w-44 shrink-0">
                  <WaveformView
                    peaks={record.waveformPeaks}
                    progress={progress[record.id] || 0}
                    height={32}
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDownloadWav(record)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#121417] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#242830] transition-colors whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    WAV
                  </button>
                  {record.scriptText && (
                    <button
                      type="button"
                      onClick={() => handleDownloadSrt(record)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D9E2] bg-white px-3 py-1.5 text-xs font-medium text-[#121417] hover:bg-[#F0F2F5] transition-colors whitespace-nowrap"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      SRT
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (playingId === record.id) stopAudio();
                      onDeleteExport(record.id);
                    }}
                    className="rounded-lg p-1.5 text-[#7C8494] hover:bg-[#FEF2F1] hover:text-[#C93528] transition-colors"
                    aria-label={`Delete ${record.title}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

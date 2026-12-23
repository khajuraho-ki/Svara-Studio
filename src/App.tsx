import { useEffect, useMemo, useState } from 'react';
import { BoothView } from './components/BoothView';
import { ExportsView } from './components/ExportsView';
import { LocalCloneModal } from './components/LocalCloneModal';
import { ProfilesView } from './components/ProfilesView';
import { StudioView } from './components/StudioView';
import { TextToVoiceView } from './components/TextToVoiceView';
import { detectScriptLanguage } from './lib/audioEngine';
import {
  deleteExportRecord,
  deleteVoiceProfile,
  getAllExports,
  getAllVoiceProfiles,
  saveExportRecord,
  saveVoiceProfile,
} from './lib/db';
import { COPY, DEFAULT_SCRIPT_HINGLISH, t } from './lib/i18n';
import type {
  ExportRecord,
  Locale,
  MasteringSettings,
  StudioTab,
  VoiceProfile,
} from './types/studio';

const PREFS_KEY = 'svara_studio_prefs_v1';

const DEFAULT_MASTERING: MasteringSettings = {
  pitchSemitones: 0,
  speedRate: 1.0,
  eqPreset: 'youtube',
  warmthGainDb: 0,
  presenceGainDb: 0,
  highPassHz: 95,
  pauseBetweenLinesMs: 350,
  normalizeAudio: true,
  trimSilence: true,
  compressVoice: true,
};

function loadInitialPrefs(): {
  locale: Locale;
  script: string;
  activeProfileId: string | null;
  mastering: MasteringSettings;
} {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return {
        locale: 'hinglish',
        script: DEFAULT_SCRIPT_HINGLISH,
        activeProfileId: null,
        mastering: DEFAULT_MASTERING,
      };
    }
    const parsed = JSON.parse(raw);
    return {
      locale: parsed.locale === 'en' ? 'en' : 'hinglish',
      script: typeof parsed.script === 'string' ? parsed.script : DEFAULT_SCRIPT_HINGLISH,
      activeProfileId: typeof parsed.activeProfileId === 'string' ? parsed.activeProfileId : null,
      mastering: { ...DEFAULT_MASTERING, ...(parsed.mastering || {}) },
    };
  } catch {
    return {
      locale: 'hinglish',
      script: DEFAULT_SCRIPT_HINGLISH,
      activeProfileId: null,
      mastering: DEFAULT_MASTERING,
    };
  }
}

export default function App() {
  const initial = useMemo(() => loadInitialPrefs(), []);

  const [tab, setTab] = useState<StudioTab>('studio');
  const [locale, setLocale] = useState<Locale>(initial.locale);
  const [script, setScript] = useState<string>(initial.script);
  const [mastering, setMastering] = useState<MasteringSettings>(initial.mastering);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(initial.activeProfileId);

  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [localGuideOpen, setLocalGuideOpen] = useState(false);

  useEffect(() => {
    Promise.all([getAllVoiceProfiles(), getAllExports()])
      .then(([loadedProfiles, loadedExports]) => {
        setProfiles(loadedProfiles);
        setExportsList(loadedExports);
        setActiveProfileId((prev) => {
          if (prev && loadedProfiles.some((p) => p.id === prev)) return prev;
          return loadedProfiles[0]?.id || null;
        });
      })
      .finally(() => setHydrated(true));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ locale, script, activeProfileId, mastering }),
      );
    } catch {
      // ignore quota errors
    }
  }, [locale, script, activeProfileId, mastering]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) || null,
    [profiles, activeProfileId],
  );

  const handleSaveProfile = async (profile: VoiceProfile) => {
    await saveVoiceProfile(profile);
    setProfiles((prev) => [profile, ...prev.filter((p) => p.id !== profile.id)]);
    setActiveProfileId(profile.id);
  };

  const handleDeleteProfile = async (id: string) => {
    await deleteVoiceProfile(id);
    setProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (activeProfileId === id) {
        setActiveProfileId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleSaveExport = async (record: ExportRecord) => {
    await saveExportRecord(record);
    setExportsList((prev) => [record, ...prev.filter((e) => e.id !== record.id)]);
  };

  const handleDeleteExport = async (id: string) => {
    await deleteExportRecord(id);
    setExportsList((prev) => prev.filter((e) => e.id !== id));
  };

  const navItems: Array<{ id: StudioTab; label: string }> = [
    { id: 'studio', label: t(COPY.nav.studio, locale) },
    { id: 'tts', label: t(COPY.nav.tts, locale) },
    { id: 'profiles', label: t(COPY.nav.profiles, locale) },
    { id: 'booth', label: t(COPY.nav.booth, locale) },
    { id: 'exports', label: t(COPY.nav.exports, locale) },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F6F8] text-[#121417]">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E3E6EC] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setTab('studio')}
            className="text-lg font-bold tracking-tight text-[#121417] whitespace-nowrap shrink-0 cursor-pointer"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Svara Studio
          </button>

          {/* Zone 2: 4 concise single-line text navigation links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5B6270]"
          >
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[#121417] font-semibold' : 'hover:text-[#121417]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#C93528]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setTab('profiles')}
              className="rounded-lg bg-[#121417] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C93528] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t(COPY.nav.newVoice, locale)}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Tab Navigation Strip (compact, non-sticky) */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center gap-1 overflow-x-auto border-b border-[#E3E6EC] bg-white px-4 py-2"
      >
        {navItems.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#121417] text-white'
                  : 'text-[#5B6270] hover:bg-[#F0F2F5] hover:text-[#121417]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 sm:px-6 lg:px-8 py-8">
        {!hydrated ? (
          <div className="space-y-4 py-4">
            <div className="h-8 w-52 rounded-md bg-[#E6E9EF]" />
            <div className="h-64 w-full rounded-xl bg-[#E6E9EF]" />
          </div>
        ) : (
          <>
            {tab === 'studio' && (
              <StudioView
                locale={locale}
                script={script}
                onChangeScript={setScript}
                profiles={profiles}
                activeProfile={activeProfile}
                onSelectProfile={setActiveProfileId}
                onQuickSaveProfile={handleSaveProfile}
                mastering={mastering}
                onChangeMastering={setMastering}
                onOpenProfiles={() => setTab('profiles')}
                onOpenBooth={() => setTab('booth')}
                onOpenLocalGuide={() => setLocalGuideOpen(true)}
                onSaveExport={handleSaveExport}
              />
            )}

            {tab === 'tts' && (
              <TextToVoiceView
                locale={locale}
                script={script}
                onChangeScript={setScript}
                mastering={mastering}
                onSaveExport={handleSaveExport}
              />
            )}

            {tab === 'profiles' && (
              <ProfilesView
                locale={locale}
                profiles={profiles}
                activeProfileId={activeProfileId}
                onSelectProfile={(id) => {
                  setActiveProfileId(id);
                  setTab('studio');
                }}
                onSaveProfile={handleSaveProfile}
                onDeleteProfile={handleDeleteProfile}
              />
            )}

            {tab === 'booth' && (
              <BoothView
                locale={locale}
                script={script}
                activeProfile={activeProfile}
                mastering={mastering}
                onSaveExport={handleSaveExport}
              />
            )}

            {tab === 'exports' && (
              <ExportsView
                locale={locale}
                exportsList={exportsList}
                onDeleteExport={handleDeleteExport}
                onOpenBooth={() => setTab('booth')}
              />
            )}
          </>
        )}
      </main>

      {/* Quiet Footer with Language Switch & Local Guide */}
      <footer className="border-t border-[#E3E6EC] bg-white">
        <div className="mx-auto flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between max-w-[1280px] px-4 sm:px-6 lg:px-8 py-4 text-xs text-[#5B6270]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Svara Studio</span>
            <span aria-hidden="true">·</span>
            <span>
              {locale === 'hinglish'
                ? '100% Free · Zero API · Browser mein private storage'
                : '100% Free · Zero API · Stored privately on your device'}
            </span>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setLocalGuideOpen(true)}
              className="hover:text-[#121417] underline decoration-[#C7CDD8] underline-offset-4 transition-colors whitespace-nowrap"
            >
              {locale === 'hinglish' ? 'Free Local AI Guide' : 'Free Local AI Guide'}
            </button>

            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#F0F2F5]">
              <button
                type="button"
                onClick={() => setLocale('hinglish')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  locale === 'hinglish'
                    ? 'bg-white text-[#121417] shadow-sm'
                    : 'text-[#5B6270] hover:text-[#121417]'
                }`}
              >
                Hinglish
              </button>
              <button
                type="button"
                onClick={() => setLocale('en')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  locale === 'en'
                    ? 'bg-white text-[#121417] shadow-sm'
                    : 'text-[#5B6270] hover:text-[#121417]'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>
      </footer>

      <LocalCloneModal
        open={localGuideOpen}
        onClose={() => setLocalGuideOpen(false)}
        locale={locale}
        scriptText={script}
        language={activeProfile?.language || detectScriptLanguage(script)}
        activeProfile={activeProfile}
      />
    </div>
  );
}

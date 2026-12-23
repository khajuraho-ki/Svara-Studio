import { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import {
  convertBlobToWav,
  generateLocalPythonClonerScript,
  triggerDownload,
} from '../lib/audioEngine';
import { generateFreeColabServerCode } from '../lib/voiceCloner';
import type { Locale, VoiceProfile } from '../types/studio';

interface LocalCloneModalProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  scriptText: string;
  language: string;
  activeProfile: VoiceProfile | null;
}

export function LocalCloneModal({
  open,
  onClose,
  locale,
  scriptText,
  language,
  activeProfile,
}: LocalCloneModalProps) {
  const [mode, setMode] = useState<'colab' | 'local'>('colab');
  const [copied, setCopied] = useState(false);
  const [busySample, setBusySample] = useState(false);

  if (!open) return null;

  const sampleFileName = activeProfile
    ? `${activeProfile.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'my_voice'}.wav`
    : 'my_voice.wav';

  const colabCode = generateFreeColabServerCode();
  const pythonCode = generateLocalPythonClonerScript(scriptText, language, sampleFileName);
  const activeCode = mode === 'colab' ? colabCode : pythonCode;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadScript = () => {
    const filename = mode === 'colab' ? 'svara_colab_server.py' : 'clone_voice.py';
    const blob = new Blob([activeCode], { type: 'text/x-python;charset=utf-8' });
    triggerDownload(blob, filename);
  };

  const handleDownloadSample = async () => {
    if (!activeProfile) return;
    setBusySample(true);
    try {
      const wavBlob = await convertBlobToWav(activeProfile.audioBlob);
      triggerDownload(wavBlob, sampleFileName);
    } finally {
      setBusySample(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clone-guide-title"
    >
      <div className="w-full max-w-2xl rounded-xl border border-[#E3E6EC] bg-white shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-[#E3E6EC] px-6 py-5">
          <div>
            <h2
              id="clone-guide-title"
              className="text-lg font-bold text-[#121417]"
            >
              {locale === 'hinglish'
                ? 'Free Unlimited Voice Clone Server Guide'
                : 'Free Unlimited Voice Clone Server Guide'}
            </h2>
            <p className="mt-1 text-sm text-[#5B6270]">
              {locale === 'hinglish'
                ? 'Agar public free server busy ho, to 2 minute mein apna private free Google Colab link banayein aur Svara Studio mein paste karein.'
                : 'When public Spaces hit queue limits, spin up your own private free Google Colab GPU server in 2 minutes and plug it straight into Svara Studio.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#5B6270] hover:bg-[#F0F2F5] hover:text-[#121417] transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-[#E3E6EC] px-6 py-3 bg-[#FAFBFC]">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#E9ECF2]">
            <button
              type="button"
              onClick={() => {
                setMode('colab');
                setCopied(false);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'colab'
                  ? 'bg-white text-[#121417] shadow-sm'
                  : 'text-[#5B6270] hover:text-[#121417]'
              }`}
            >
              Free Google Colab (Recommended)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('local');
                setCopied(false);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'local'
                  ? 'bg-white text-[#121417] shadow-sm'
                  : 'text-[#5B6270] hover:text-[#121417]'
              }`}
            >
              Local PC Script (XTTS-v2)
            </button>
          </div>
        </div>

        <div className="overflow-y-auto studio-scroll px-6 py-5 space-y-5">
          {mode === 'colab' ? (
            <div className="space-y-2 text-sm text-[#5B6270]">
              <p className="font-semibold text-[#121417]">
                {locale === 'hinglish' ? '3 Simple Steps (Free T4 GPU):' : '3 Simple Steps (Free T4 GPU):'}
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 leading-relaxed">
                <li>
                  {locale === 'hinglish'
                    ? 'Google Colab kholein → Runtime → Change runtime type → T4 GPU chunein.'
                    : 'Open Google Colab → Runtime → Change runtime type → select T4 GPU.'}
                </li>
                <li>
                  {locale === 'hinglish'
                    ? 'Neeche diya code copy karke ek cell mein paste aur Run karein.'
                    : 'Copy the cell below, paste it into a notebook cell, and click Run.'}
                </li>
                <li>
                  {locale === 'hinglish'
                    ? 'Output mein ek https://xxxx.gradio.live link aayega — use Studio ke "My Free Colab / Local Server URL" mein paste karein!'
                    : 'Copy the printed https://xxxx.gradio.live link and paste it into Studio → "My Free Colab / Local Server URL".'}
                </li>
              </ol>
            </div>
          ) : (
            <div className="space-y-2 text-sm text-[#5B6270]">
              <p className="font-semibold text-[#121417]">
                {locale === 'hinglish' ? 'Offline Local PC Steps:' : 'Offline Local PC Steps:'}
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 leading-relaxed">
                <li>
                  {locale === 'hinglish'
                    ? 'Dono downloaded files ek folder mein rakhein.'
                    : 'Put both downloaded files in the same folder.'}
                </li>
                <li>
                  {locale === 'hinglish' ? 'Terminal mein install karein: ' : 'Install once: '}
                  <code className="font-mono text-xs bg-[#F0F2F5] px-1.5 py-0.5 rounded text-[#121417]">
                    pip install TTS torch
                  </code>
                </li>
                <li>
                  {locale === 'hinglish' ? 'Run karein: ' : 'Run: '}
                  <code className="font-mono text-xs bg-[#F0F2F5] px-1.5 py-0.5 rounded text-[#121417]">
                    python clone_voice.py
                  </code>
                </li>
              </ol>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-2 rounded-lg bg-[#121417] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#242830] transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="h-4 w-4 text-[#4ADE80]" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied' : 'Copy Code'}
            </button>

            <button
              type="button"
              onClick={handleDownloadScript}
              className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              {mode === 'colab' ? 'Download Server .py' : 'Download clone_voice.py'}
            </button>

            {mode === 'local' && (
              <button
                type="button"
                onClick={handleDownloadSample}
                disabled={!activeProfile || busySample}
                className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                {activeProfile
                  ? busySample
                    ? 'Converting...'
                    : `Download ${sampleFileName}`
                  : 'No Voice Sample Selected'}
              </button>
            )}
          </div>

          <pre className="rounded-lg bg-[#121418] p-4 text-xs leading-relaxed text-[#E3E7EF] font-mono overflow-x-auto monitor-scroll">
            <code>{activeCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}

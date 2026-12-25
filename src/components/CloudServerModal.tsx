import { useState } from 'react';
import { Check, Copy, Download, ExternalLink, X } from 'lucide-react';
import { triggerDownload } from '../lib/audioEngine';
import { buildColabNotebookBlob, getFreeCloudServerPython } from '../lib/cloudCloner';
import type { Locale } from '../types/studio';

interface CloudServerModalProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  serverUrl: string;
  onChangeServerUrl: (url: string) => void;
  onSaveAndTest: (url: string) => void;
}

export function CloudServerModal({
  open,
  onClose,
  locale,
  serverUrl,
  onChangeServerUrl,
  onSaveAndTest,
}: CloudServerModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const code = getFreeCloudServerPython();

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadNotebook = () => {
    triggerDownload(buildColabNotebookBlob(), 'Svara_Studio_Free_Voice_Clone_Server.ipynb');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-setup-title"
    >
      <div className="w-full max-w-2xl rounded-xl border border-[#E3E6EC] bg-white shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-[#E3E6EC] px-6 py-5">
          <div>
            <h2 id="cloud-setup-title" className="text-lg font-bold text-[#121417]">
              {locale === 'hinglish'
                ? 'Free Cloud GPU Setup (0 MB Mobile Download)'
                : 'Free Cloud GPU Setup (0 MB Mobile Download)'}
            </h2>
            <p className="mt-1 text-sm text-[#5B6270]">
              {locale === 'hinglish'
                ? 'Model cloud GPU (Google Colab ya Kaggle) par hi chalega — phone mein 0 MB download, zero API key, Hindi + English unlimited cloning!'
                : 'The AI model runs entirely on free Google Colab or Kaggle cloud GPUs—0 MB download on your phone, zero API keys, unlimited Hindi + English cloning.'}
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

        <div className="overflow-y-auto studio-scroll px-6 py-5 space-y-5">
          {/* Quick Paste URL */}
          <div className="rounded-lg bg-[#F5F6F8] p-4 space-y-2.5">
            <label
              htmlFor="modal-cloud-url"
              className="block text-xs font-semibold text-[#121417]"
            >
              {locale === 'hinglish'
                ? 'Apna https://xxxx.gradio.live link yahan paste karein:'
                : 'Paste your https://xxxx.gradio.live link here:'}
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="modal-cloud-url"
                type="url"
                value={serverUrl}
                onChange={(e) => onChangeServerUrl(e.target.value)}
                placeholder="https://xxxx.gradio.live"
                className="flex-1 rounded-lg border border-[#D4D9E2] bg-white px-3 py-2 text-xs font-mono text-[#121417] focus:border-[#121417] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  onSaveAndTest(serverUrl);
                  onClose();
                }}
                disabled={!serverUrl.trim()}
                className="rounded-lg bg-[#C93528] px-4 py-2 text-xs font-semibold text-white hover:bg-[#AD2B20] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                Save & Test
              </button>
            </div>
          </div>

          {/* 3 Steps */}
          <div className="space-y-2 text-sm text-[#5B6270]">
            <p className="font-semibold text-[#121417]">
              {locale === 'hinglish' ? 'Link kaise banayein (ek baar 2 minute):' : 'How to get your free link (2 min):'}
            </p>
            <ol className="list-decimal pl-5 space-y-1.5 leading-relaxed">
              <li>
                {locale === 'hinglish'
                  ? 'Niche se Notebook (.ipynb) download karein aur Google Colab ya Kaggle par upload karein.'
                  : 'Download the .ipynb notebook below and upload it to Google Colab or Kaggle.'}
              </li>
              <li>
                {locale === 'hinglish'
                  ? 'GPU on karein (Colab: Runtime → T4 GPU · Kaggle: Accelerator → GPU T4 x2, Internet ON).'
                  : 'Enable GPU (Colab: Runtime → T4 GPU · Kaggle: Accelerator → GPU T4 x2, Internet ON).'}
              </li>
              <li>
                {locale === 'hinglish'
                  ? 'Play/Run dabayein — 2 minute baad jo https://xxxx.gradio.live link aaye, use upar paste karein!'
                  : 'Run the cell—paste the printed https://xxxx.gradio.live link above!'}
              </li>
            </ol>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDownloadNotebook}
              className="inline-flex items-center gap-2 rounded-lg bg-[#121417] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#242830] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              Download .ipynb Notebook
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-2 rounded-lg border border-[#D4D9E2] bg-white px-4 py-2.5 text-sm font-medium text-[#121417] hover:bg-[#F5F6F8] transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="h-4 w-4 text-[#0E7A56]" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied' : 'Copy Python Cell'}
            </button>

            <a
              href="https://colab.research.google.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#121417] underline decoration-[#C7CDD8] underline-offset-4 hover:decoration-[#121417] whitespace-nowrap"
            >
              Open Google Colab
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <a
              href="https://www.kaggle.com/code"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#121417] underline decoration-[#C7CDD8] underline-offset-4 hover:decoration-[#121417] whitespace-nowrap"
            >
              Open Kaggle
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <pre className="rounded-lg bg-[#121418] p-4 text-xs leading-relaxed text-[#E3E7EF] font-mono overflow-x-auto monitor-scroll">
            <code>{code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}

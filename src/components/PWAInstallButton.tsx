import { useState } from 'react';
import { Download } from 'lucide-react';
import { Language } from '../types/studio';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  lang: Language;
}

export default function PWAInstallButton({ lang }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const label = lang === 'fa' ? 'نصب اپلیکیشن Pixora' : 'Install Pixora App';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] transition-colors cursor-pointer whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-[#d1d5db] hover:text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] transition-colors cursor-pointer whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-xl bg-[#181b21] border border-[#2c313b] p-6 space-y-4 text-start">
            <h3 className="text-base font-semibold text-[#f3f4f6]">
              {lang === 'fa' ? 'نصب Pixora روی دستگاه' : 'Install Pixora'}
            </h3>
            {isIOS ? (
              <p className="text-xs leading-relaxed text-[#c5cad3]">
                {lang === 'fa'
                  ? 'در Safari دکمه Share را بزنید و سپس گزینه Add to Home Screen را انتخاب کنید.'
                  : 'In Safari, tap the Share button and then select Add to Home Screen.'}
              </p>
            ) : (
              <div className="space-y-2 text-xs leading-relaxed text-[#c5cad3]">
                <p>
                  {lang === 'fa'
                    ? 'ابتدا اپ را از دکمه Publish در بالای صفحه منتشر کنید تا لینک مستقیم باز شود.'
                    : 'First publish the app using the Publish panel so it opens at its own URL.'}
                </p>
                <p>
                  {lang === 'fa'
                    ? 'سپس روی اندروید یا دسکتاپ داخل Chrome/Edge منوی مرورگر را باز کرده و گزینه Install app یا Add to Home Screen را بزنید.'
                    : 'Then open the app in Chrome or Edge on Android/desktop and select Install app or Add to Home Screen.'}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 text-xs font-semibold text-[#121316] bg-[#f0a43b] hover:bg-[#f5b357] rounded-md cursor-pointer"
            >
              {lang === 'fa' ? 'متوجه شدم' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

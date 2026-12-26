import {
  SlidersHorizontal,
  Maximize2,
  Scissors,
  Eraser,
  Sparkles,
  ArrowLeftRight,
  ArrowUpLeft,
  ArrowUpRight,
  FolderOpen,
} from 'lucide-react';
import { Language, WorkspaceId } from '../types/studio';
import { getTranslations } from '../i18n/translations';
import PWAInstallButton from './PWAInstallButton';
import FileMenuGuideButton from './FileMenuGuideButton';
import PixoraLogo3D from './PixoraLogo3D';

interface DashboardViewProps {
  lang: Language;
  savedCount: number;
  onToggleLang: (next: Language) => void;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  onGuideToFileMenu: () => void;
}

export default function DashboardView({
  lang,
  savedCount,
  onToggleLang,
  onSelectWorkspace,
  onGuideToFileMenu,
}: DashboardViewProps) {
  const t = getTranslations(lang);
  const OpenArrow = lang === 'fa' ? ArrowUpLeft : ArrowUpRight;

  const workspaceCards: {
    id: WorkspaceId;
    title: string;
    desc: string;
    icon: typeof SlidersHorizontal;
  }[] = [
    {
      id: 'editor',
      title: t.dashboard.wsEditorTitle,
      desc: t.dashboard.wsEditorDesc,
      icon: SlidersHorizontal,
    },
    {
      id: 'resizer',
      title: t.dashboard.wsResizerTitle,
      desc: t.dashboard.wsResizerDesc,
      icon: Maximize2,
    },
    {
      id: 'bgremover',
      title: t.dashboard.wsBgTitle,
      desc: t.dashboard.wsBgDesc,
      icon: Scissors,
    },
    {
      id: 'watermark',
      title: t.dashboard.wsWatermarkTitle,
      desc: t.dashboard.wsWatermarkDesc,
      icon: Eraser,
    },
    {
      id: 'enhancer',
      title: t.dashboard.wsEnhancerTitle,
      desc: t.dashboard.wsEnhancerDesc,
      icon: Sparkles,
    },
    {
      id: 'converter',
      title: t.dashboard.wsConverterTitle,
      desc: t.dashboard.wsConverterDesc,
      icon: ArrowLeftRight,
    },
  ];

  return (
    <div className="max-w-[1280px] mx-auto px-4 md:px-8 pt-10 md:pt-14 pb-24 md:pb-14 space-y-14">
      {/* Studio Hero + Single File Menu Guide */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
        <div className="lg:col-span-5 flex flex-col justify-center space-y-5">
          <h1
            className="text-3xl md:text-4xl font-bold tracking-tight text-[#f3f4f6] leading-[1.22]"
            style={{ textWrap: 'balance' }}
          >
            {t.dashboard.headline}
          </h1>
          <p className="text-[15px] leading-relaxed text-[#a1a7b3] max-w-prose">
            {t.dashboard.subhead}
          </p>
          <div className="flex items-center gap-4 pt-2 text-xs text-[#8b929f]">
            <span>HTML5 Canvas</span>
            <span aria-hidden="true">·</span>
            <span>IndexedDB</span>
            <span aria-hidden="true">·</span>
            <span>SVG / PDF / ZIP</span>
          </div>
        </div>

        <div className="lg:col-span-7 flex">
          <div className="w-full min-h-[240px] flex flex-col items-center justify-center text-center p-8 rounded-xl border border-[#2c313b] bg-[#171a20] space-y-4">
            <div className="w-12 h-12 rounded-lg bg-[#22262e] border border-[#2c313b] flex items-center justify-center text-[#f0a43b]">
              <FolderOpen className="w-5 h-5" aria-hidden="true" />
            </div>
            <p className="text-base font-semibold text-[#f3f4f6]">
              {lang === 'fa'
                ? 'تمام عملیات فایل فقط از منوی «فایل‌ها» در نوار بالا انجام می‌شود'
                : 'All file operations happen exclusively in the Files menu above'}
            </p>
            <p className="text-xs text-[#9ca3af] max-w-md leading-relaxed">
              {lang === 'fa'
                ? `ساخت فایل جدید، آپلود و باز کردن عکس، افزودن تصویر به لایه، پروژه‌های اخیر (${savedCount})، ذخیره، ذخیره با نام دیگر، دانلود نهایی و حذف پروژه همگی فقط در قسمت «فایل‌ها» قرار دارند.`
                : `New canvas, upload & open image, place image layer, recent projects (${savedCount}), save, save as, final export, and delete project all live solely inside the Files menu.`}
            </p>
            <FileMenuGuideButton lang={lang} onGuideToFileMenu={onGuideToFileMenu} />
            <div
              className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px] font-mono text-[#d1d5db]"
              dir="ltr"
            >
              <span className="px-2.5 py-1 rounded bg-[#121316] border border-[#2c313b]">
                Files → New (Ctrl+Alt+N)
              </span>
              <span className="px-2.5 py-1 rounded bg-[#121316] border border-[#2c313b]">
                Files → Open (Ctrl+O)
              </span>
              <span className="px-2.5 py-1 rounded bg-[#121316] border border-[#2c313b]">
                Files → Save (Ctrl+S)
              </span>
              <span className="px-2.5 py-1 rounded bg-[#121316] border border-[#2c313b]">
                Files → Save As (Ctrl+Shift+S)
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Workspaces Overview */}
      <section className="space-y-5">
        <div className="flex items-center justify-between border-b border-[#252830] pb-3">
          <h2 className="text-base font-semibold text-[#f3f4f6]">
            {t.dashboard.workspacesTitle}
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {workspaceCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onSelectWorkspace(card.id)}
                className="group text-start flex flex-col justify-between p-6 rounded-lg bg-[#171a20] border border-[#252830] hover:border-[#3c424f] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0a43b]"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <Icon className="w-5 h-5 text-[#f0a43b]" aria-hidden="true" />
                    <OpenArrow
                      className="w-4 h-4 text-[#6b7280] group-hover:text-[#f3f4f6] transition-colors"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="text-base font-semibold text-[#f3f4f6] mb-2">
                    {card.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[#9ca3af]">
                    {card.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quiet footer with language switch */}
      <footer className="pt-8 border-t border-[#252830] flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#8b929f]">
        <div className="flex items-center gap-2.5">
          <PixoraLogo3D size="xs" />
          <span className="font-display font-semibold text-[#d1d5db]">{t.brand}</span>
          <span aria-hidden="true">·</span>
          <span>
            {lang === 'fa'
              ? 'پردازش و ذخیره‌سازی محلی در مرورگر'
              : 'Local browser processing & IndexedDB storage'}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <PWAInstallButton lang={lang} />
          <div
            className="inline-flex items-center gap-1 p-1 rounded-md bg-[#171a20] border border-[#252830]"
            role="group"
            aria-label="Language"
          >
            <button
              type="button"
              onClick={() => onToggleLang('fa')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                lang === 'fa'
                  ? 'bg-[#2c313b] text-[#f3f4f6]'
                  : 'text-[#9ca3af] hover:text-[#f3f4f6]'
              }`}
            >
              فارسی
            </button>
            <button
              type="button"
              onClick={() => onToggleLang('en')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                lang === 'en'
                  ? 'bg-[#2c313b] text-[#f3f4f6]'
                  : 'text-[#9ca3af] hover:text-[#f3f4f6]'
              }`}
            >
              EN
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

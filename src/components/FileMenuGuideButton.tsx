import { ArrowUpLeft, ArrowUpRight, FolderOpen } from 'lucide-react';
import { Language } from '../types/studio';

interface FileMenuGuideButtonProps {
  lang: Language;
  onGuideToFileMenu: () => void;
  compact?: boolean;
}

/**
 * Guides the user upward to the single unified "Files" menu in the TopBar.
 * Never opens a file picker itself — all file actions happen strictly inside TopBar's Files menu.
 */
export default function FileMenuGuideButton({
  lang,
  onGuideToFileMenu,
  compact = false,
}: FileMenuGuideButtonProps) {
  const isFa = lang === 'fa';
  const DirArrow = isFa ? ArrowUpRight : ArrowUpLeft;

  return (
    <button
      type="button"
      onClick={onGuideToFileMenu}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border border-[#f0a43b]/60 bg-[#f0a43b]/12 text-[#f0a43b] hover:bg-[#f0a43b]/20 hover:border-[#f0a43b] transition-colors font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0a43b] ${
        compact ? 'px-3.5 py-2 text-xs' : 'px-4 py-2.5 text-xs sm:text-sm'
      }`}
    >
      <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>
        {isFa
          ? 'هدایت به منوی «فایل‌ها» برای آپلود فایل'
          : 'Go to Files menu to upload'}
      </span>
      <DirArrow className="w-4 h-4 shrink-0" aria-hidden="true" />
    </button>
  );
}

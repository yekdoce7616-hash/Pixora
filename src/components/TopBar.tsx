import { useEffect, useRef, useState } from 'react';
import {
  LayoutGrid,
  SlidersHorizontal,
  Maximize2,
  Scissors,
  Eraser,
  Sparkles,
  ArrowLeftRight,
  ChevronDown,
  FilePlus2,
  FolderOpen,
  Save,
  Download,
  X,
  Trash2,
  Columns2,
  ImagePlus,
  Clock,
} from 'lucide-react';
import { Language, ProjectRecord, WorkspaceId } from '../types/studio';
import { getTranslations } from '../i18n/translations';
import { formatBytes } from '../utils/imageEncoding';
import PixoraLogo3D from './PixoraLogo3D';

interface TopBarProps {
  workspace: WorkspaceId;
  lang: Language;
  hasActiveFile: boolean;
  projects: ProjectRecord[];
  guideRequestId?: number;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  onImportClick: () => void;
  onNewFile: () => void;
  onOpenSecondFile: () => void;
  onAddImageLayer: () => void;
  onOpenProject: (project: ProjectRecord, targetWs?: WorkspaceId) => void;
  onDeleteSavedProject: (id: string) => void;
  onClearSavedProjects: () => void;
  onSaveFile: () => void;
  onSaveAsFile: () => void;
  onFinalExport: () => void;
  onCloseFile: () => void;
  onDeleteProject: () => void;
}

export default function TopBar({
  workspace,
  lang,
  hasActiveFile,
  projects,
  guideRequestId = 0,
  onSelectWorkspace,
  onImportClick,
  onNewFile,
  onOpenSecondFile,
  onAddImageLayer,
  onOpenProject,
  onDeleteSavedProject,
  onClearSavedProjects,
  onSaveFile,
  onSaveAsFile,
  onFinalExport,
  onCloseFile,
  onDeleteProject,
}: TopBarProps) {
  const t = getTranslations(lang);
  const isFa = lang === 'fa';
  const isRtl = isFa;

  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [guidePulse, setGuidePulse] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!guideRequestId) return;
    setFileMenuOpen(true);
    setGuidePulse(true);
    const timer = window.setTimeout(() => setGuidePulse(false), 1900);
    return () => window.clearTimeout(timer);
  }, [guideRequestId]);

  useEffect(() => {
    if (!fileMenuOpen) {
      setRecentOpen(false);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFileMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [fileMenuOpen]);

  const navItems: { id: WorkspaceId; label: string; icon: typeof LayoutGrid }[] = [
    { id: 'dashboard', label: t.nav.dashboard, icon: LayoutGrid },
    { id: 'editor', label: t.nav.editor, icon: SlidersHorizontal },
    { id: 'resizer', label: t.nav.resizer, icon: Maximize2 },
    { id: 'bgremover', label: t.nav.bgremover, icon: Scissors },
    { id: 'watermark', label: t.nav.watermark, icon: Eraser },
    { id: 'enhancer', label: t.nav.enhancer, icon: Sparkles },
    { id: 'converter', label: t.nav.converter, icon: ArrowLeftRight },
  ];

  const runAction = (fn: () => void) => {
    setFileMenuOpen(false);
    fn();
  };

  // Single unified Photoshop-style File menu for ALL file actions in the entire app
  const fileMenuButton = (
    <div ref={menuWrapRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={fileMenuOpen}
        onClick={() => setFileMenuOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0a43b] ${
          fileMenuOpen
            ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
            : 'bg-[#1c1f26] border-[#2c313b] text-[#f3f4f6] hover:bg-[#252932] hover:border-[#4b5563]'
        } ${guidePulse ? 'pixora-file-guide-pulse' : ''}`}
      >
        <span>{isFa ? 'فایل‌ها' : 'Files'}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform ${fileMenuOpen ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {fileMenuOpen && (
        <div
          role="menu"
          className={`absolute top-[calc(100%+8px)] ${
            isRtl ? 'right-0' : 'left-0'
          } w-72 max-h-[82vh] overflow-y-auto rounded-lg bg-[#171a20] border border-[#2c313b] shadow-2xl py-1.5 z-50 text-xs`}
        >
          <div className="px-3 py-1.5 mb-1 border-b border-[#252830] text-[10px] font-medium text-[#9ca3af]">
            {isFa
              ? 'مدیریت متمرکز همه فایل‌ها، آپلود و خروجی'
              : 'All file uploads, saves & exports live here'}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(onNewFile)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#f3f4f6] hover:bg-[#f0a43b]/15 hover:text-[#f0a43b] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'فایل جدید...' : 'New File...'}</span>
            </span>
            <kbd className="text-[10px] font-mono text-[#8b929f]" dir="ltr">
              Ctrl+Alt+N
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(onImportClick)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#f3f4f6] hover:bg-[#f0a43b]/15 hover:text-[#f0a43b] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'باز کردن (Open)...' : 'Open...'}</span>
            </span>
            <kbd className="text-[10px] font-mono text-[#8b929f]" dir="ltr">
              Ctrl+O
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(onOpenSecondFile)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#d1d5db] hover:bg-[#22262e] hover:text-[#f3f4f6] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Columns2 className="w-3.5 h-3.5 text-[#38bdf8]" aria-hidden="true" />
              <span>{isFa ? 'باز کردن فایل دوم...' : 'Open 2nd File...'}</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!hasActiveFile}
            onClick={() => runAction(onAddImageLayer)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#d1d5db] hover:bg-[#22262e] hover:text-[#f3f4f6] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ImagePlus className="w-3.5 h-3.5 text-[#f0a43b]" aria-hidden="true" />
              <span>{isFa ? 'افزودن تصویر به لایه...' : 'Place Image Layer...'}</span>
            </span>
          </button>

          {/* Expandable Recent Projects inside File menu */}
          <button
            type="button"
            role="menuitem"
            onClick={() => setRecentOpen((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#d1d5db] hover:bg-[#22262e] hover:text-[#f3f4f6] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-[#9ca3af]" aria-hidden="true" />
              <span>
                {isFa ? `پروژه‌های اخیر (${projects.length})` : `Recent Files (${projects.length})`}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${recentOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {recentOpen && (
            <div className="mx-2 my-1 rounded-md bg-[#121316] border border-[#252830] max-h-52 overflow-y-auto divide-y divide-[#1f232b]">
              {projects.length === 0 ? (
                <p className="p-3 text-[11px] text-[#8b929f] text-center">
                  {isFa ? 'هنوز پروژه‌ای ذخیره نشده است.' : 'No saved projects yet.'}
                </p>
              ) : (
                <>
                  {projects.map((proj) => (
                    <div
                      key={proj.id}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-[#1a1d24]"
                    >
                      <button
                        type="button"
                        onClick={() => runAction(() => onOpenProject(proj, proj.lastWorkspace))}
                        className="flex items-center gap-2 min-w-0 flex-1 text-start cursor-pointer"
                      >
                        <img
                          src={proj.thumbnailUrl}
                          alt=""
                          className="w-7 h-7 rounded object-cover shrink-0 bg-[#0d0e11]"
                        />
                        <div className="min-w-0">
                          <p className="text-[11px] text-[#f3f4f6] truncate" dir="ltr">
                            {proj.name}
                          </p>
                          <p className="text-[10px] font-mono text-[#8b929f]" dir="ltr">
                            {proj.width}×{proj.height} · {formatBytes(proj.sizeBytes)}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSavedProject(proj.id)}
                        aria-label={t.actions.delete}
                        className="p-1 text-[#6b7280] hover:text-[#f87171] rounded cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => onClearSavedProjects()}
                    className="w-full py-1.5 text-[10px] text-[#9ca3af] hover:text-[#fca5a5] cursor-pointer"
                  >
                    {t.dashboard.clearHistory}
                  </button>
                </>
              )}
            </div>
          )}

          <div className="my-1.5 h-px bg-[#252830]" role="separator" />

          <button
            type="button"
            role="menuitem"
            disabled={!hasActiveFile}
            onClick={() => runAction(onSaveFile)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#f3f4f6] hover:bg-[#f0a43b]/15 hover:text-[#f0a43b] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'ذخیره (Save)' : 'Save'}</span>
            </span>
            <kbd className="text-[10px] font-mono text-[#8b929f]" dir="ltr">
              Ctrl+S
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!hasActiveFile}
            onClick={() => runAction(onSaveAsFile)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#f3f4f6] hover:bg-[#f0a43b]/15 hover:text-[#f0a43b] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'ذخیره با نام دیگر (Save As)...' : 'Save As...'}</span>
            </span>
            <kbd className="text-[10px] font-mono text-[#8b929f]" dir="ltr">
              Ctrl+Shift+S
            </kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!hasActiveFile}
            onClick={() => runAction(onFinalExport)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[#f0a43b] hover:bg-[#f0a43b]/15 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer font-semibold"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'دانلود نهایی (همه تغییرات)...' : 'Final Export...'}</span>
            </span>
          </button>

          <div className="my-1.5 h-px bg-[#252830]" role="separator" />

          <button
            type="button"
            role="menuitem"
            disabled={!hasActiveFile}
            onClick={() => runAction(onCloseFile)}
            className="w-full px-3 py-2 flex items-center gap-2 text-[#d1d5db] hover:bg-[#22262e] hover:text-[#f3f4f6] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isFa ? 'بستن فایل' : 'Close File'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!hasActiveFile}
            onClick={() => runAction(onDeleteProject)}
            className="w-full px-3 py-2 flex items-center gap-2 text-[#fca5a5] hover:bg-[#dc2626]/20 hover:text-[#fecaca] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isFa ? 'حذف کل پروژه...' : 'Delete Project...'}</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <header className="sticky top-0 z-30 h-16 bg-[#121316]/95 backdrop-blur-sm border-b border-[#252830] px-3 md:px-6 flex items-center justify-between gap-3 md:gap-5">
        {/* Top-Right Corner: 3D Animated Pixora Logo + Wordmark (+ File Menu in RTL) */}
        <div
          className={`inline-flex items-center gap-2.5 md:gap-4 shrink-0 ${
            isRtl ? 'order-1' : 'order-3'
          }`}
        >
          {isRtl && (
            <button
              type="button"
              onClick={() => onSelectWorkspace('dashboard')}
              className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-[#f3f4f6] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0a43b] rounded"
            >
              <PixoraLogo3D size="sm" />
              <span>{t.brand}</span>
            </button>
          )}
          {isRtl && fileMenuButton}
          {!isRtl && (
            <button
              type="button"
              onClick={() => onSelectWorkspace('dashboard')}
              className="inline-flex items-center gap-2.5 flex-row-reverse font-display text-lg font-bold tracking-tight text-[#f3f4f6] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0a43b] rounded"
            >
              <PixoraLogo3D size="sm" />
              <span>{t.brand}</span>
            </button>
          )}
        </div>

        {/* Center Zone: Clean single-line text nav links */}
        <nav
          aria-label="Workspaces"
          className="order-2 hidden md:flex items-center gap-4 lg:gap-6 text-sm font-medium"
        >
          {navItems.map((item) => {
            const active = workspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectWorkspace(item.id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0a43b] rounded ${
                  active ? 'text-[#f3f4f6]' : 'text-[#9ca3af] hover:text-[#f3f4f6]'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#f0a43b]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Action Zone: Navigation only (File menu holds ALL file actions) */}
        <div
          className={`flex items-center gap-2 shrink-0 min-w-[72px] ${
            isRtl ? 'order-3 justify-end' : 'order-1 justify-start'
          }`}
        >
          {!isRtl && fileMenuButton}
          {workspace !== 'editor' && (
            <button
              type="button"
              onClick={() => onSelectWorkspace('editor')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#d1d5db] hover:text-[#f3f4f6] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#f0a43b] shrink-0" aria-hidden="true" />
              <span>{t.nav.editor}</span>
            </button>
          )}
        </div>
      </header>

      {/* Compact mobile bottom navigation bar */}
      <nav
        aria-label="Mobile Workspaces"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-[#16181d]/95 backdrop-blur-sm border-t border-[#252830] grid grid-cols-7"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = workspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectWorkspace(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                active ? 'text-[#f0a43b]' : 'text-[#9ca3af]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-full px-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}

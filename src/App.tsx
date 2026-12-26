/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Columns2, Square, Trash2, Upload, X } from 'lucide-react';
import {
  ActiveImage,
  Adjustments,
  BgExportState,
  ConverterExportState,
  EditorExportSnapshot,
  EnhancerExportState,
  Language,
  ProjectRecord,
  ResizerExportState,
  WatermarkExportState,
  WorkspaceId,
} from './types/studio';
import { getTranslations } from './i18n/translations';
import {
  clearAllProjects,
  createThumbnail,
  deleteProjectRecord,
  listProjects,
  loadSavedLanguage,
  saveLanguage,
  saveProjectRecord,
  updateProjectWorkspace,
} from './utils/indexedDb';
import { readFileAsDataUrl } from './utils/imageEncoding';
import TopBar from './components/TopBar';
import DashboardView from './components/DashboardView';
import PhotoEditorView from './components/PhotoEditorView';
import ResizerView from './components/ResizerView';
import BgRemoverView from './components/BgRemoverView';
import WatermarkRemoverView from './components/WatermarkRemoverView';
import ConverterView from './components/ConverterView';
import AiEnhancerView from './components/AiEnhancerView';
import SplashScreen from './components/SplashScreen';
import HoverColorSplash from './components/HoverColorSplash';
import FileMenuGuideButton from './components/FileMenuGuideButton';
import ExportHubModal from './components/ExportHubModal';
import { NewFileModal, NewFilePayload, SaveAsModal } from './components/FileMenuModals';

const PANE_WORKSPACES: WorkspaceId[] = [
  'editor',
  'resizer',
  'bgremover',
  'watermark',
  'enhancer',
  'converter',
];

export default function App() {
  const [lang, setLang] = useState<Language>(() => loadSavedLanguage());
  const [workspace, setWorkspace] = useState<WorkspaceId>('dashboard');
  const [secondaryWorkspace, setSecondaryWorkspace] = useState<WorkspaceId>('editor');
  const [docs, setDocs] = useState<ActiveImage[]>([]);
  const [primaryDocId, setPrimaryDocId] = useState<string | null>(null);
  const [secondaryDocId, setSecondaryDocId] = useState<string | null>(null);
  const [dualMode, setDualMode] = useState(false);
  const [activePane, setActivePane] = useState<'primary' | 'secondary'>('primary');
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [pendingAdjustments, setPendingAdjustments] = useState<Partial<Adjustments> | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [fileMenuGuideId, setFileMenuGuideId] = useState(0);
  const [pendingDeleteDoc, setPendingDeleteDoc] = useState<ActiveImage | null>(null);
  const [visitedWorkspaces, setVisitedWorkspaces] = useState<WorkspaceId[]>(['editor']);

  const handleGuideToFileMenu = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setFileMenuGuideId((n) => n + 1);
  }, []);
  const [editedDocs, setEditedDocs] = useState<
    Record<
      string,
      { dataUrl: string; width: number; height: number; sizeBytes: number; signature: string }
    >
  >({});

  const [showNewFileModal, setShowNewFileModal] = useState(false);
  const [saveAsData, setSaveAsData] = useState<{
    name: string;
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);

  const [exportHubData, setExportHubData] = useState<{
    doc: ActiveImage;
    editorSnap: EditorExportSnapshot | null;
    watermarkState: WatermarkExportState | null;
    bgState: BgExportState | null;
    enhancerState: EnhancerExportState | null;
    resizerState: ResizerExportState | null;
    converterState: ConverterExportState | null;
  } | null>(null);

  const globalInputRef = useRef<HTMLInputElement | null>(null);
  const secondFileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const editorCompositeGetterRef = useRef<(() => EditorExportSnapshot | null) | null>(null);
  const addLayerTriggerRef = useRef<(() => void) | null>(null);
  const watermarkStateGetterRef = useRef<(() => WatermarkExportState | null) | null>(null);
  const bgStateGetterRef = useRef<(() => BgExportState | null) | null>(null);
  const enhanceStateGetterRef = useRef<(() => EnhancerExportState | null) | null>(null);
  const resizeStateGetterRef = useRef<(() => ResizerExportState | null) | null>(null);
  const convertStateGetterRef = useRef<(() => ConverterExportState | null) | null>(null);

  const t = getTranslations(lang);
  const primaryDoc = docs.find((d) => d.id === primaryDocId) || docs[0] || null;
  const secondaryDoc = docs.find((d) => d.id === secondaryDocId) || null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const handleRegisterEditorComposite = useCallback(
    (getter: (() => EditorExportSnapshot | null) | null) => {
      editorCompositeGetterRef.current = getter;
    },
    []
  );

  const handleRegisterAddLayerTrigger = useCallback((trigger: (() => void) | null) => {
    addLayerTriggerRef.current = trigger;
  }, []);

  const handleRegisterWatermarkState = useCallback(
    (getter: (() => WatermarkExportState | null) | null) => {
      watermarkStateGetterRef.current = getter;
    },
    []
  );

  const handleRegisterBgState = useCallback(
    (getter: (() => BgExportState | null) | null) => {
      bgStateGetterRef.current = getter;
    },
    []
  );

  const handleRegisterEnhanceState = useCallback(
    (getter: (() => EnhancerExportState | null) | null) => {
      enhanceStateGetterRef.current = getter;
    },
    []
  );

  const handleRegisterResizeState = useCallback(
    (getter: (() => ResizerExportState | null) | null) => {
      resizeStateGetterRef.current = getter;
    },
    []
  );

  const handleRegisterConvertState = useCallback(
    (getter: (() => ConverterExportState | null) | null) => {
      convertStateGetterRef.current = getter;
    },
    []
  );

  const handleOpenFinalExport = useCallback(() => {
    if (!primaryDoc) return;
    const liveEditorSnap = editorCompositeGetterRef.current?.() || null;
    if (liveEditorSnap) {
      setEditedDocs((prev) =>
        prev[primaryDoc.id]?.signature === liveEditorSnap.signature
          ? prev
          : { ...prev, [primaryDoc.id]: liveEditorSnap }
      );
    }
    const fallbackEdited = editedDocs[primaryDoc.id];
    const editorSnap =
      liveEditorSnap ||
      (fallbackEdited
        ? {
            dataUrl: fallbackEdited.dataUrl,
            width: fallbackEdited.width,
            height: fallbackEdited.height,
            sizeBytes: fallbackEdited.sizeBytes,
            signature: fallbackEdited.signature,
          }
        : null);
    setExportHubData({
      doc: primaryDoc,
      editorSnap,
      watermarkState: watermarkStateGetterRef.current?.() || null,
      bgState: bgStateGetterRef.current?.() || null,
      enhancerState: enhanceStateGetterRef.current?.() || null,
      resizerState: resizeStateGetterRef.current?.() || null,
      converterState: convertStateGetterRef.current?.() || null,
    });
  }, [primaryDoc, editedDocs]);

  const syncPrimaryEditorComposite = useCallback(() => {
    if (!primaryDoc) return;
    const getter = editorCompositeGetterRef.current;
    if (!getter) return;
    const snap = getter();
    if (!snap) return;
    setEditedDocs((prev) => {
      if (prev[primaryDoc.id]?.signature === snap.signature) return prev;
      return {
        ...prev,
        [primaryDoc.id]: snap,
      };
    });
  }, [primaryDoc]);

  const navigateWorkspace = useCallback(
    (nextWs: WorkspaceId) => {
      if (workspace === 'editor' && nextWs !== 'editor') {
        syncPrimaryEditorComposite();
      }
      if (nextWs !== 'dashboard') {
        setVisitedWorkspaces((prev) => (prev.includes(nextWs) ? prev : [...prev, nextWs]));
      }
      setWorkspace(nextWs);
    },
    [syncPrimaryEditorComposite, workspace]
  );

  const getEffectiveDoc = useCallback(
    (doc: ActiveImage | null): ActiveImage | null => {
      if (!doc) return null;
      const edited = editedDocs[doc.id];
      if (!edited) return doc;
      return {
        ...doc,
        dataUrl: edited.dataUrl,
        width: edited.width,
        height: edited.height,
        sizeBytes: edited.sizeBytes,
      };
    },
    [editedDocs]
  );

  const refreshProjects = useCallback(async () => {
    const rows = await listProjects();
    setProjects(rows);
  }, []);

  // Build latest combined snapshot across Editor & Watermark Remover for Save / Save As
  const getLatestCombinedDoc = useCallback(() => {
    const base = primaryDoc;
    if (!base) return null;
    const liveEditor = editorCompositeGetterRef.current?.() || null;
    if (liveEditor) {
      setEditedDocs((prev) =>
        prev[base.id]?.signature === liveEditor.signature
          ? prev
          : { ...prev, [base.id]: liveEditor }
      );
    }
    const wm = watermarkStateGetterRef.current?.() || null;
    if (wm?.hasChanges && wm.dataUrl) {
      return {
        dataUrl: wm.dataUrl,
        width: wm.width,
        height: wm.height,
        sizeBytes: Math.max(
          256,
          Math.round(((wm.dataUrl.length - wm.dataUrl.indexOf(',') - 1) * 3) / 4)
        ),
        mimeType: 'image/png',
        name: base.name,
      };
    }
    if (liveEditor) {
      return {
        dataUrl: liveEditor.dataUrl,
        width: liveEditor.width,
        height: liveEditor.height,
        sizeBytes: liveEditor.sizeBytes,
        mimeType: base.mimeType || 'image/png',
        name: base.name,
      };
    }
    const fallback = editedDocs[base.id];
    return {
      dataUrl: fallback?.dataUrl || base.dataUrl,
      width: fallback?.width || base.width,
      height: fallback?.height || base.height,
      sizeBytes: fallback?.sizeBytes || base.sizeBytes,
      mimeType: base.mimeType || 'image/png',
      name: base.name,
    };
  }, [editedDocs, primaryDoc]);

  const handleSaveFile = useCallback(async () => {
    if (!primaryDoc) return;
    const latest = getLatestCombinedDoc();
    if (!latest) return;
    try {
      const thumbnailUrl = await createThumbnail(latest.dataUrl, 420);
      const record: ProjectRecord = {
        id: primaryDoc.id,
        name: latest.name,
        thumbnailUrl,
        imageDataUrl: latest.dataUrl,
        mimeType: latest.mimeType,
        sizeBytes: latest.sizeBytes,
        width: latest.width,
        height: latest.height,
        lastWorkspace: workspace === 'dashboard' ? 'editor' : workspace,
        updatedAt: Date.now(),
      };
      await saveProjectRecord(record);
      void refreshProjects();
      showToast(
        lang === 'fa'
          ? `فایل «${latest.name}» با موفقیت ذخیره شد.`
          : `Saved "${latest.name}".`
      );
    } catch {
      showToast(lang === 'fa' ? 'ذخیره فایل ناموفق بود.' : 'Failed to save file.');
    }
  }, [getLatestCombinedDoc, lang, primaryDoc, refreshProjects, showToast, workspace]);

  const handleOpenSaveAs = useCallback(() => {
    if (!primaryDoc) return;
    const latest = getLatestCombinedDoc();
    if (!latest) return;
    setSaveAsData({
      name: latest.name,
      dataUrl: latest.dataUrl,
      width: latest.width,
      height: latest.height,
    });
  }, [getLatestCombinedDoc, primaryDoc]);

  const handleSaveAsToHistory = useCallback(
    async (payload: {
      name: string;
      dataUrl: string;
      mimeType: string;
      width: number;
      height: number;
      sizeBytes: number;
    }) => {
      const thumbnailUrl = await createThumbnail(payload.dataUrl, 420);
      const record: ProjectRecord = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: payload.name,
        thumbnailUrl,
        imageDataUrl: payload.dataUrl,
        mimeType: payload.mimeType,
        sizeBytes: payload.sizeBytes,
        width: payload.width,
        height: payload.height,
        lastWorkspace: workspace === 'dashboard' ? 'editor' : workspace,
        updatedAt: Date.now(),
      };
      await saveProjectRecord(record);
      void refreshProjects();
      showToast(
        lang === 'fa'
          ? `فایل «${payload.name}» ذخیره و دانلود شد.`
          : `Saved and downloaded "${payload.name}".`
      );
    },
    [lang, refreshProjects, showToast, workspace]
  );

  // Sync HTML lang/dir whenever language changes
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    saveLanguage(lang);
  }, [lang]);

  // Load IndexedDB recent projects on boot
  useEffect(() => {
    void listProjects().then(setProjects);
  }, []);

  const commitDocument = useCallback(
    async (
      payload: {
        name: string;
        dataUrl: string;
        mimeType: string;
        sizeBytes: number;
        width: number;
        height: number;
      },
      targetWorkspace: WorkspaceId,
      targetPane: 'primary' | 'secondary' = 'primary',
      persistToHistory = true
    ) => {
      const newId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const next: ActiveImage = {
        id: newId,
        ...payload,
        addedAt: Date.now(),
      };

      setDocs((prev) => [...prev, next].slice(-8));

      if (targetPane === 'secondary') {
        setSecondaryDocId(newId);
        setSecondaryWorkspace(targetWorkspace === 'dashboard' ? 'editor' : targetWorkspace);
        setDualMode(true);
        setActivePane('secondary');
        if (workspace === 'dashboard') {
          setWorkspace('editor');
        }
        showToast(
          lang === 'fa'
            ? 'فایل دوم در پنجره دوم باز شد.'
            : 'Opened second file in dual window.'
        );
      } else {
        setPendingAdjustments(null);
        setPrimaryDocId(newId);
        setVisitedWorkspaces((prev) =>
          targetWorkspace !== 'dashboard' && !prev.includes(targetWorkspace)
            ? [...prev, targetWorkspace]
            : prev
        );
        setWorkspace(targetWorkspace);
        setActivePane('primary');
        showToast(getTranslations(lang).editor.workspaceResetToast);
      }

      if (persistToHistory) {
        const thumbnailUrl = await createThumbnail(payload.dataUrl, 420);
        const record: ProjectRecord = {
          id: newId,
          name: payload.name,
          thumbnailUrl,
          imageDataUrl: payload.dataUrl,
          mimeType: payload.mimeType,
          sizeBytes: payload.sizeBytes,
          width: payload.width,
          height: payload.height,
          lastWorkspace: targetWorkspace,
          updatedAt: Date.now(),
        };
        await saveProjectRecord(record);
        void refreshProjects();
      }
    },
    [lang, refreshProjects, showToast, workspace]
  );

  const handleCreateNewFile = useCallback(
    async (payload: NewFilePayload) => {
      const targetWs: WorkspaceId = workspace === 'dashboard' ? 'editor' : workspace;
      await commitDocument(payload, targetWs, 'primary', true);
      showToast(
        lang === 'fa'
          ? `فایل جدید «${payload.name}» ایجاد و در همه بخش‌ها باز شد.`
          : `Created "${payload.name}" across all workspaces.`
      );
    },
    [commitDocument, lang, showToast, workspace]
  );

  // Global Photoshop-style File Menu keyboard shortcuts
  useEffect(() => {
    const onFileShortcut = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'o' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        globalInputRef.current?.click();
      } else if (key === 's' && e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleOpenSaveAs();
      } else if (key === 's' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        void handleSaveFile();
      } else if (key === 'n' && e.altKey) {
        e.preventDefault();
        setShowNewFileModal(true);
      }
    };
    window.addEventListener('keydown', onFileShortcut);
    return () => window.removeEventListener('keydown', onFileShortcut);
  }, [handleOpenSaveAs, handleSaveFile]);

  const handleImportFiles = useCallback(
    async (files: FileList | File[], targetPane: 'primary' | 'secondary' = 'primary') => {
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (list.length === 0) {
        showToast(t.errors.invalidFile);
        return;
      }

      const first = list[0];
      if (first.size > 20 * 1024 * 1024) {
        showToast(t.errors.imageTooLarge);
        return;
      }

      try {
        const info = await readFileAsDataUrl(first);
        const targetWs: WorkspaceId =
          workspace === 'dashboard' ? 'editor' : targetPane === 'secondary' ? secondaryWorkspace : workspace;
        await commitDocument(
          {
            name: first.name,
            ...info,
          },
          targetWs,
          targetPane,
          true
        );

        // If user selected 2+ images at once, open the second image in the second window
        if (list.length >= 2 && targetPane === 'primary') {
          const second = list[1];
          if (second.size <= 20 * 1024 * 1024) {
            const secondInfo = await readFileAsDataUrl(second);
            await commitDocument(
              {
                name: second.name,
                ...secondInfo,
              },
              targetWs,
              'secondary',
              true
            );
          }
        }
      } catch {
        showToast(t.errors.readFailed);
      }
    },
    [
      commitDocument,
      secondaryWorkspace,
      showToast,
      t.errors.imageTooLarge,
      t.errors.invalidFile,
      t.errors.readFailed,
      workspace,
    ]
  );

  const handleOpenProject = (proj: ProjectRecord, targetWs?: WorkspaceId) => {
    const ws = targetWs && targetWs !== 'dashboard' ? targetWs : 'editor';
    const nextDoc: ActiveImage = {
      id: `${proj.id}-${Date.now()}`,
      name: proj.name,
      dataUrl: proj.imageDataUrl,
      mimeType: proj.mimeType,
      sizeBytes: proj.sizeBytes,
      width: proj.width,
      height: proj.height,
      addedAt: Date.now(),
    };
    setPendingAdjustments(null);
    setDocs((prev) => [...prev, nextDoc].slice(-8));
    setPrimaryDocId(nextDoc.id);
    setVisitedWorkspaces((prev) => (prev.includes(ws) ? prev : [...prev, ws]));
    setWorkspace(ws);
    setActivePane('primary');
    void updateProjectWorkspace(proj.id, ws).then(refreshProjects);
  };

  const handleCloseDoc = (id: string) => {
    setEditedDocs((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setDocs((prev) => {
      const remaining = prev.filter((d) => d.id !== id);
      if (primaryDocId === id) {
        setPrimaryDocId(remaining[0]?.id || null);
      }
      if (secondaryDocId === id) {
        const fallback = remaining.find((d) => d.id !== primaryDocId)?.id || null;
        setSecondaryDocId(fallback);
        if (!fallback) setDualMode(false);
      }
      return remaining;
    });
  };

  const handleToggleDualMode = () => {
    if (!dualMode) {
      if (workspace === 'editor') syncPrimaryEditorComposite();
      setDualMode(true);
      if (!secondaryDocId) {
        const other = docs.find((d) => d.id !== primaryDoc?.id);
        if (other) {
          setSecondaryDocId(other.id);
        } else if (primaryDoc) {
          // If only 1 file is open, keep secondary empty so user can drop/open 2nd file
          setSecondaryDocId(null);
        }
      }
      if (workspace === 'dashboard') {
        navigateWorkspace('editor');
      }
    } else {
      setDualMode(false);
      setActivePane('primary');
    }
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProjectRecord(id);
    await refreshProjects();
  };

  const handleClearProjects = async () => {
    await clearAllProjects();
    setProjects([]);
  };

  const handleConfirmDeleteProject = async () => {
    const target = pendingDeleteDoc;
    if (!target) return;
    setPendingDeleteDoc(null);

    // Close from open tabs and update active panes cleanly
    setEditedDocs((prev) => {
      if (!prev[target.id]) return prev;
      const next = { ...prev };
      delete next[target.id];
      return next;
    });
    const remaining = docs.filter((d) => d.id !== target.id);
    setDocs(remaining);
    if (primaryDocId === target.id) {
      setPrimaryDocId(remaining[0]?.id || null);
    }
    if (secondaryDocId === target.id) {
      const nextPrimaryId = primaryDocId === target.id ? remaining[0]?.id || null : primaryDocId;
      const fallback = remaining.find((d) => d.id !== nextPrimaryId)?.id || null;
      setSecondaryDocId(fallback);
      if (!fallback) setDualMode(false);
    }

    // Also delete matching saved record(s) from IndexedDB history
    const savedMatches = projects.filter(
      (p) => p.id === target.id || target.id.startsWith(`${p.id}-`)
    );
    await Promise.all(savedMatches.map((p) => deleteProjectRecord(p.id)));
    if (savedMatches.length === 0) {
      await deleteProjectRecord(target.id);
    }
    await refreshProjects();

    if (remaining.length === 0) {
      setWorkspace('dashboard');
      setDualMode(false);
    }

    showToast(
      lang === 'fa'
        ? 'پروژه و فایل به‌طور کامل حذف شدند.'
        : 'Project and file deleted completely.'
    );
  };

  // Allow Escape to dismiss the delete confirmation modal
  useEffect(() => {
    if (!pendingDeleteDoc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingDeleteDoc(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDeleteDoc]);

  const handleApplySuggestionsToEditor = (adj: Partial<Adjustments>) => {
    setPendingAdjustments(adj);
    navigateWorkspace('editor');
  };

  const makeSendHandler = (pane: 'primary' | 'secondary') => async (
    dataUrl: string,
    name: string,
    mimeType: string,
    width: number,
    height: number,
    sizeBytes: number,
    target: 'editor' | 'enhancer' | 'converter'
  ) => {
    await commitDocument(
      { dataUrl, name, mimeType, width, height, sizeBytes },
      target,
      pane,
      false
    );
  };

  const getWorkspaceLabel = (ws: WorkspaceId) => {
    if (ws === 'editor') return t.nav.editor;
    if (ws === 'resizer') return t.nav.resizer;
    if (ws === 'bgremover') return t.nav.bgremover;
    if (ws === 'watermark') return t.nav.watermark;
    if (ws === 'enhancer') return t.nav.enhancer;
    if (ws === 'converter') return t.nav.converter;
    return t.nav.dashboard;
  };

  const renderWorkspacePane = (
    ws: WorkspaceId,
    doc: ActiveImage | null,
    pane: 'primary' | 'secondary',
    compact: boolean
  ) => {
    const onImport = () =>
      pane === 'secondary'
        ? secondFileInputRef.current?.click()
        : globalInputRef.current?.click();
    const onSend = makeSendHandler(pane);
    const isFocused = dualMode ? activePane === pane : workspace === ws;
    const effectiveDoc = getEffectiveDoc(doc);
    const effectiveDocs = docs.map((d) => getEffectiveDoc(d)!);

    if (ws === 'editor') {
      return (
        <PhotoEditorView
          lang={lang}
          activeImage={doc}
          pendingAdjustments={pane === 'primary' ? pendingAdjustments : null}
          onClearPendingAdjustments={() => setPendingAdjustments(null)}
          onImportClick={onImport}
          onGuideToFileMenu={handleGuideToFileMenu}
          onSendImageToWorkspace={onSend}
          compact={compact}
          isActivePane={isFocused}
          onRegisterCompositeGetter={pane === 'primary' ? handleRegisterEditorComposite : undefined}
          onRegisterAddLayerTrigger={pane === 'primary' ? handleRegisterAddLayerTrigger : undefined}
        />
      );
    }

    if (ws === 'resizer') {
      return (
        <ResizerView
          lang={lang}
          activeImage={effectiveDoc}
          onGoToEditor={() => navigateWorkspace('editor')}
          onGuideToFileMenu={handleGuideToFileMenu}
          onSendImageToWorkspace={onSend}
          onRegisterResizeState={pane === 'primary' ? handleRegisterResizeState : undefined}
        />
      );
    }

    if (ws === 'bgremover') {
      return (
        <BgRemoverView
          lang={lang}
          activeImage={effectiveDoc}
          onGoToEditor={() => navigateWorkspace('editor')}
          onGuideToFileMenu={handleGuideToFileMenu}
          onSendImageToWorkspace={onSend}
          isActive={isFocused}
          onRegisterBgState={pane === 'primary' ? handleRegisterBgState : undefined}
        />
      );
    }

    if (ws === 'watermark') {
      return (
        <WatermarkRemoverView
          lang={lang}
          activeImage={effectiveDoc}
          onGoToEditor={() => navigateWorkspace('editor')}
          onGuideToFileMenu={handleGuideToFileMenu}
          onSendImageToWorkspace={onSend}
          isActive={isFocused}
          onRegisterWatermarkState={
            pane === 'primary' ? handleRegisterWatermarkState : undefined
          }
        />
      );
    }

    if (ws === 'enhancer') {
      return (
        <AiEnhancerView
          lang={lang}
          activeImage={effectiveDoc}
          onGoToEditor={() => navigateWorkspace('editor')}
          onGuideToFileMenu={handleGuideToFileMenu}
          onApplySuggestionsToEditor={handleApplySuggestionsToEditor}
          isActive={isFocused}
          onRegisterEnhanceState={pane === 'primary' ? handleRegisterEnhanceState : undefined}
        />
      );
    }

    return (
      <ConverterView
        lang={lang}
        activeImage={effectiveDoc}
        openImages={effectiveDocs}
        onGoToEditor={() => navigateWorkspace('editor')}
        onGuideToFileMenu={handleGuideToFileMenu}
        onRegisterConvertState={pane === 'primary' ? handleRegisterConvertState : undefined}
      />
    );
  };

  return (
    <div className="min-h-screen bg-[#121316] text-[#f3f4f6] flex flex-col">
      <input
        ref={globalInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleImportFiles(e.target.files, 'primary');
            e.target.value = '';
          }
        }}
      />
      <input
        ref={secondFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleImportFiles(e.target.files, 'secondary');
            e.target.value = '';
          }
        }}
      />

      <TopBar
        workspace={workspace}
        lang={lang}
        hasActiveFile={Boolean(primaryDoc)}
        projects={projects}
        guideRequestId={fileMenuGuideId}
        onSelectWorkspace={navigateWorkspace}
        onImportClick={() => globalInputRef.current?.click()}
        onNewFile={() => setShowNewFileModal(true)}
        onOpenSecondFile={() => secondFileInputRef.current?.click()}
        onAddImageLayer={() => {
          if (workspace !== 'editor') navigateWorkspace('editor');
          window.setTimeout(() => addLayerTriggerRef.current?.(), 40);
        }}
        onOpenProject={handleOpenProject}
        onDeleteSavedProject={(id) => void handleDeleteProject(id)}
        onClearSavedProjects={() => void handleClearProjects()}
        onSaveFile={() => void handleSaveFile()}
        onSaveAsFile={handleOpenSaveAs}
        onFinalExport={handleOpenFinalExport}
        onCloseFile={() => {
          if (primaryDoc) handleCloseDoc(primaryDoc.id);
        }}
        onDeleteProject={() => {
          const target =
            dualMode && activePane === 'secondary' && secondaryDoc
              ? secondaryDoc
              : primaryDoc;
          if (target) setPendingDeleteDoc(target);
        }}
      />

      {/* Open Files & Dual-Window Simultaneous Editing Bar */}
      {workspace !== 'dashboard' && docs.length > 0 && (
        <div className="bg-[#14161b] border-b border-[#252830] px-3 md:px-4 h-10 flex items-center justify-between gap-2 overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {docs.map((doc) => {
              const isPrimary = primaryDoc?.id === doc.id;
              const isSecondary = dualMode && secondaryDoc?.id === doc.id;
              const active = isPrimary || isSecondary;
              return (
                <div
                  key={doc.id}
                  onClick={() => {
                    if (dualMode && activePane === 'secondary') {
                      setSecondaryDocId(doc.id);
                    } else {
                      setPrimaryDocId(doc.id);
                    }
                  }}
                  className={`group flex items-center gap-1.5 px-2 py-1 rounded text-[11px] max-w-[170px] border cursor-pointer shrink-0 transition-colors ${
                    isPrimary
                      ? 'bg-[#22262e] border-[#f0a43b]/70 text-[#f3f4f6]'
                      : isSecondary
                        ? 'bg-[#1c2330] border-[#38bdf8]/70 text-[#f3f4f6]'
                        : active
                          ? 'bg-[#22262e] border-[#3c424f] text-[#f3f4f6]'
                          : 'bg-transparent border-transparent text-[#9ca3af] hover:bg-[#1c1f26] hover:text-[#f3f4f6]'
                  }`}
                >
                  <img
                    src={getEffectiveDoc(doc)?.dataUrl || doc.dataUrl}
                    alt=""
                    className="w-4 h-4 rounded-[3px] object-cover shrink-0"
                  />
                  <span className="truncate" dir="ltr">
                    {doc.name}
                  </span>
                  {dualMode && (isPrimary || isSecondary) && (
                    <span
                      className={`text-[9px] font-bold px-1 rounded ${
                        isPrimary
                          ? 'bg-[#f0a43b]/20 text-[#f0a43b]'
                          : 'bg-[#38bdf8]/20 text-[#38bdf8]'
                      }`}
                    >
                      {isPrimary ? '1' : '2'}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={t.actions.close}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseDoc(doc.id);
                    }}
                    className="text-[#6b7280] hover:text-[#f87171] p-0.5 rounded cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}

          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleDualMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                dualMode
                  ? 'bg-[#f0a43b]/15 border-[#f0a43b] text-[#f0a43b]'
                  : 'bg-[#1c1f26] border-[#2c313b] text-[#d1d5db] hover:border-[#4b5563]'
              }`}
            >
              {dualMode ? (
                <>
                  <Square className="w-3 h-3" aria-hidden="true" />
                  <span>{lang === 'fa' ? 'حالت تک‌پنجره' : 'Single Window'}</span>
                </>
              ) : (
                <>
                  <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{lang === 'fa' ? 'دو پنجره هم‌زمان' : 'Dual Window'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 min-h-0">
        {workspace === 'dashboard' && (
          <DashboardView
            lang={lang}
            savedCount={projects.length}
            onToggleLang={setLang}
            onSelectWorkspace={navigateWorkspace}
            onGuideToFileMenu={handleGuideToFileMenu}
          />
        )}

        {!dualMode &&
          visitedWorkspaces.map((ws) => (
            <div key={ws} className={workspace === ws ? 'block' : 'hidden'}>
              {renderWorkspacePane(ws, primaryDoc, 'primary', false)}
            </div>
          ))}

        {workspace !== 'dashboard' && dualMode && (
          <div className="grid grid-cols-1 xl:grid-cols-2 min-h-[calc(100vh-6.5rem)] xl:h-[calc(100vh-6.5rem)] pb-14 md:pb-0 divide-y xl:divide-y-0 xl:divide-x divide-[#252830]">
            {/* Window 1 */}
            <section
              onMouseDown={() => setActivePane('primary')}
              className={`flex flex-col min-h-[560px] xl:min-h-0 overflow-hidden border-t-2 transition-colors ${
                activePane === 'primary' ? 'border-[#f0a43b]' : 'border-transparent'
              }`}
            >
              <div className="h-9 px-3 bg-[#171a20] border-b border-[#252830] flex items-center justify-between gap-2 shrink-0 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#f0a43b]/20 text-[#f0a43b] font-bold">
                    {lang === 'fa' ? 'پنجره ۱' : 'Win 1'}
                  </span>
                  <select
                    value={primaryDoc?.id || ''}
                    onChange={(e) => setPrimaryDocId(e.target.value || null)}
                    className="bg-[#121316] border border-[#2c313b] rounded px-1.5 py-0.5 text-[#f3f4f6] max-w-[140px] truncate cursor-pointer"
                  >
                    {docs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <select
                  value={workspace}
                  onChange={(e) => navigateWorkspace(e.target.value as WorkspaceId)}
                  className="bg-[#121316] border border-[#2c313b] rounded px-1.5 py-0.5 text-[#d1d5db] cursor-pointer"
                >
                  {PANE_WORKSPACES.map((ws) => (
                    <option key={ws} value={ws}>
                      {getWorkspaceLabel(ws)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto">
                {renderWorkspacePane(workspace, primaryDoc, 'primary', true)}
              </div>
            </section>

            {/* Window 2 */}
            <section
              onMouseDown={() => setActivePane('secondary')}
              className={`flex flex-col min-h-[560px] xl:min-h-0 overflow-hidden border-t-2 transition-colors ${
                activePane === 'secondary' ? 'border-[#38bdf8]' : 'border-transparent'
              }`}
            >
              <div className="h-9 px-3 bg-[#171a20] border-b border-[#252830] flex items-center justify-between gap-2 shrink-0 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#38bdf8]/20 text-[#38bdf8] font-bold">
                    {lang === 'fa' ? 'پنجره ۲' : 'Win 2'}
                  </span>
                  <select
                    value={secondaryDoc?.id || ''}
                    onChange={(e) => setSecondaryDocId(e.target.value || null)}
                    className="bg-[#121316] border border-[#2c313b] rounded px-1.5 py-0.5 text-[#f3f4f6] max-w-[140px] truncate cursor-pointer"
                  >
                    <option value="">
                      {lang === 'fa' ? 'انتخاب از فایل‌های باز...' : 'Choose open file...'}
                    </option>
                    {docs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={secondaryWorkspace}
                    onChange={(e) => setSecondaryWorkspace(e.target.value as WorkspaceId)}
                    className="bg-[#121316] border border-[#2c313b] rounded px-1.5 py-0.5 text-[#d1d5db] cursor-pointer"
                  >
                    {PANE_WORKSPACES.map((ws) => (
                      <option key={ws} value={ws}>
                        {getWorkspaceLabel(ws)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setDualMode(false)}
                    aria-label={t.actions.close}
                    className="p-1 text-[#8b929f] hover:text-[#f87171] rounded cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto">
                {secondaryDoc ? (
                  renderWorkspacePane(secondaryWorkspace, secondaryDoc, 'secondary', true)
                ) : (
                  <div className="h-full min-h-[420px] flex flex-col items-center justify-center p-8 text-center space-y-4">
                    <div className="w-12 h-12 rounded-xl bg-[#1a1d24] border border-[#2c313b] flex items-center justify-center text-[#38bdf8]">
                      <Upload className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h3 className="text-base font-semibold text-[#f3f4f6]">
                      {lang === 'fa' ? 'پنجره دوم آماده است' : 'Window 2 is ready'}
                    </h3>
                    <p className="text-xs text-[#9ca3af] max-w-xs leading-relaxed">
                      {lang === 'fa'
                        ? 'برای باز کردن فایل دوم، از منوی «فایل‌ها ← باز کردن فایل دوم...» در نوار بالای برنامه استفاده کنید.'
                        : 'Use Files → Open 2nd File... in the top bar to load a second image side by side.'}
                    </p>
                    <FileMenuGuideButton
                      lang={lang}
                      onGuideToFileMenu={handleGuideToFileMenu}
                      compact
                    />
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 md:bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#1c1f26] border border-[#f0a43b]/50 text-xs font-medium text-[#f3f4f6] shadow-xl whitespace-nowrap"
        >
          {toast}
        </div>
      )}

      {pendingDeleteDoc && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPendingDeleteDoc(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl bg-[#171a20] border border-[#2c313b] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#dc2626]/15 border border-[#dc2626]/35 flex items-center justify-center text-[#fca5a5] shrink-0">
                <Trash2 className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <h2 className="text-sm font-semibold text-[#f3f4f6]">
                  {lang === 'fa' ? 'حذف کل پروژه و فایل؟' : 'Delete entire project & file?'}
                </h2>
                <p className="text-xs text-[#9ca3af] leading-relaxed">
                  {lang === 'fa'
                    ? 'این فایل از پنجره‌های باز و تاریخچه ذخیره‌شده پروژه به‌طور کامل حذف می‌شود.'
                    : 'This will close the file and permanently remove it from saved project history.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#121316] border border-[#252830]">
              <img
                src={pendingDeleteDoc.dataUrl}
                alt=""
                className="w-10 h-10 rounded object-cover shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#f3f4f6] truncate" dir="ltr">
                  {pendingDeleteDoc.name}
                </p>
                <p className="text-[11px] font-mono text-[#8b929f]" dir="ltr">
                  {pendingDeleteDoc.width} × {pendingDeleteDoc.height} px
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingDeleteDoc(null)}
                className="px-3.5 py-2 text-xs font-medium text-[#d1d5db] bg-[#1c1f26] hover:bg-[#252932] border border-[#2c313b] rounded-md cursor-pointer"
              >
                {t.actions.cancel}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteProject()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#dc2626] hover:bg-[#ef4444] rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === 'fa' ? 'بله، حذف کامل' : 'Delete Project'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {exportHubData && (
        <ExportHubModal
          lang={lang}
          doc={exportHubData.doc}
          editorSnap={exportHubData.editorSnap}
          watermarkState={exportHubData.watermarkState}
          bgState={exportHubData.bgState}
          enhancerState={exportHubData.enhancerState}
          resizerState={exportHubData.resizerState}
          converterState={exportHubData.converterState}
          onClose={() => setExportHubData(null)}
        />
      )}

      {showNewFileModal && (
        <NewFileModal
          lang={lang}
          onClose={() => setShowNewFileModal(false)}
          onCreate={handleCreateNewFile}
        />
      )}

      {saveAsData && (
        <SaveAsModal
          lang={lang}
          defaultName={saveAsData.name}
          sourceDataUrl={saveAsData.dataUrl}
          width={saveAsData.width}
          height={saveAsData.height}
          onClose={() => setSaveAsData(null)}
          onSaveCopyToHistory={handleSaveAsToHistory}
        />
      )}

      {showSplash && <SplashScreen onDone={() => setShowSplash(false)} />}
      <HoverColorSplash />
    </div>
  );
}

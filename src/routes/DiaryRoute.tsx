import { StatTile } from '../components/ui/StatTile';
import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  Calendar,
  CheckCircle,
  Clock,
  ChevronRight,
  FileText,
  X,
  Volume2,
  AlertCircle,
  RefreshCw,
  Trash2,
  Flag,
  Lock,
  Unlock,
  User as UserIcon,
  MapPin,
  Image as ImageIcon,
  Truck,
  Wrench,
  Users,
  ShieldAlert,
  Ruler,
  Receipt,
  Pencil,
  Save,
  History,
  Filter,
  Sparkles,
  ListChecks,
  Printer,
  WifiOff
} from 'lucide-react';
import { DiaryEntry, EntryFlag, Project, UserProfile } from '../lib/types';
import { supabase } from '../lib/supabase';
import { matchVietnameseSearch } from '../lib/vietnamese';
import { Toast } from '../components/Toast';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { printDiaryReport, type DiaryExportMode } from '../lib/diaryExport';
import { processAudioWithGemini } from '../lib/geminiFallback';
import { removeFromOfflineQueue } from '../lib/offlineDb';
import { canDeleteEntry, canEditEntry, canUnlockEntry, displayName, isEntryLocked } from '../lib/session';
import { ExtractionEditor, FlagQuestion } from '../components/ExtractionEditor';
import { MeetingNotesView } from '../components/MeetingNotesView';
import { addEntryToInbox, fetchTodoForEntry } from '../lib/inboxData';
import { extractFromText } from '../lib/geminiFallback';
import type { TodoItem } from '../lib/types';
import {
  changedSections,
  cleanExtraction,
  editableExtraction,
  revisionNote,
  type EntryEditDraft
} from '../lib/entryEdit';
import { resolveDiaryMedia, storagePathFor, useSignedDiaryMedia } from '../lib/diaryMedia';
import { ReceiptCaptureModal } from '../components/ReceiptCaptureModal';
import { ExpenseFormModal, type ExpenseDraft, type ExpenseFormMode } from '../components/ExpenseFormModal';
import { dateLocale, t } from '../lib/i18n';
import { DIARY_CATEGORIES, normalizeDiaryCategory, type DiaryCategory } from '../lib/diaryCategories';
import { diaryCategoryText } from '../lib/diaryCategoryText';

interface DiaryRouteProps {
  entries: DiaryEntry[];
  profiles: Record<string, UserProfile>;
  profile: UserProfile | null;
  userId?: string;
  projects: Project[];
  activeProject: Project | null;
  onRefresh: () => void;
  /** Set when the to-do list's "view source entry" action fires; opens that entry's detail sheet once. */
  openEntryId?: string | null;
  onOpenEntryHandled?: () => void;
  /** Pagination & offline cache props (Phase 4). */
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  offlineCachedAt?: string | null;
  onRequestAllProjects?: () => void;
}

export const DiaryRoute: React.FC<DiaryRouteProps> = ({
  entries,
  profiles,
  profile,
  userId,
  projects,
  activeProject,
  onRefresh,
  openEntryId,
  onOpenEntryHandled,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  offlineCachedAt = null,
  onRequestAllProjects
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [scopeToActiveProject, setScopeToActiveProject] = useState(true);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  // Phone only: the filter panel behind the "Lọc" button.
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  const [activeEntry, setActiveEntry] = useState<DiaryEntry | null>(null);
  const [entryToDelete, setEntryToDelete] = useState<DiaryEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [retryingEntryId, setRetryingEntryId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportMode, setExportMode] = useState<DiaryExportMode>('internal');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);

  useEffect(() => {
    if (!scopeToActiveProject) {
      onRequestAllProjects?.();
    }
  }, [scopeToActiveProject, onRequestAllProjects]);

  // "This photo is actually an invoice", on an entry that is already saved.
  // Capture-time conversion lives in CaptureRoute; this is the same journey
  // for a photo someone only recognises as a receipt later, looking back
  // through the week's entries.
  const [invoiceCapture, setInvoiceCapture] = useState<{
    file: Blob;
    projectId: string;
  } | null>(null);
  const [expenseForm, setExpenseForm] = useState<{
    mode: ExpenseFormMode;
    projectId: string;
    initial?: Partial<ExpenseDraft>;
    ocr?: { confidenceScore?: number; aiReasoning?: string; imageType?: string };
    imagePath?: string | null;
  } | null>(null);
  const [fetchingPhoto, setFetchingPhoto] = useState<string | null>(null);

  // Editing the open entry. `editOriginal` is the state the form opened
  // with, so Save can say what changed and Close can warn about losing it.
  const [editDraft, setEditDraft] = useState<EntryEditDraft | null>(null);
  const [editOriginal, setEditOriginal] = useState<EntryEditDraft | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // The open entry's change history (filed / unlocked / amended).
  const [revisions, setRevisions] = useState<
    Array<{ id: string; action: string; note: string | null; changed_by: string | null; created_at: string }>
  >([]);

  // The open entry's to-do (for "Thêm vào Cần xử lý"), and edit-form AI.
  const [entryTodo, setEntryTodo] = useState<TodoItem | null | undefined>(undefined);
  const [addingToInbox, setAddingToInbox] = useState(false);
  const [analyzingEdit, setAnalyzingEdit] = useState(false);

  // File/lock sign-off dialog
  const [fileTarget, setFileTarget] = useState<DiaryEntry | null>(null);
  const [signOffName, setSignOffName] = useState('');

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info'; open: boolean }>({
    message: '',
    type: 'success',
    open: false
  });

  const showToast = (message: string, type: 'success' | 'error' | 'info') =>
    setToast({ message, type, open: true });

  const projectsById = useMemo(() => {
    const map: Record<string, Project> = {};
    projects.forEach((p) => (map[p.id] = p));
    return map;
  }, [projects]);

  // The fixed list (lib/diaryCategories.ts), always in the same order, with
  // how many entries each has. Old wordings are mapped onto the list here.
  const availableCategories: DiaryCategory[] = [...DIARY_CATEGORIES];
  const categoryCounts = useMemo(() => {
    const counts = new Map<DiaryCategory, number>();
    for (const e of entries) {
      if (scopeToActiveProject && activeProject && e.entry_meta?.project_id !== activeProject.id) continue;
      const c = normalizeDiaryCategory(e.extracted_data?.category);
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return counts;
  }, [entries, scopeToActiveProject, activeProject]);

  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      // Scope to the site selected in the header — the common case is
      // "what happened on my site", not "everything everywhere".
      if (scopeToActiveProject && activeProject) {
        if (entry.entry_meta?.project_id !== activeProject.id) return false;
      }

      const textToMatch = `${entry.transcription || ''} ${diaryCategoryText(entry.extracted_data?.category)} ${
        entry.extracted_data?.summary_vi || ''
      } ${entry.entry_meta?.log_number || ''} ${displayName(profiles[entry.created_by || ''])}`;

      if (searchQuery && !matchVietnameseSearch(textToMatch, searchQuery)) return false;

      if (selectedCategory !== 'all' && normalizeDiaryCategory(entry.extracted_data?.category) !== selectedCategory) return false;
      if (selectedStatus !== 'all' && entry.status !== selectedStatus) return false;

      if (flaggedOnly) {
        const flagged =
          entry.entry_flags?.some((f) => f.is_flagged) || entry.extracted_data?.is_flagged || false;
        if (!flagged) return false;
      }

      const entryDate = entry.entry_meta?.work_date || new Date(entry.created_at).toISOString().split('T')[0];
      if (startDate && entryDate < startDate) return false;
      if (endDate && entryDate > endDate) return false;

      return true;
    });
  }, [
    entries,
    profiles,
    searchQuery,
    selectedCategory,
    selectedStatus,
    flaggedOnly,
    startDate,
    endDate,
    scopeToActiveProject,
    activeProject
  ]);

  /** Group by the day the work happened so the list reads like a diary. */
  const groupedEntries = useMemo(() => {
    const groups: Array<{ date: string; items: DiaryEntry[] }> = [];
    const byDate: Record<string, DiaryEntry[]> = {};

    filteredEntries.forEach((e) => {
      const d = e.entry_meta?.work_date || new Date(e.created_at).toISOString().split('T')[0];
      (byDate[d] = byDate[d] || []).push(e);
    });

    Object.keys(byDate)
      .sort((a, b) => (a < b ? 1 : -1))
      .forEach((date) => groups.push({ date, items: byDate[date] }));

    return groups;
  }, [filteredEntries]);

  /**
   * Loadable URLs for everything on screen.
   *
   * `diary-assets` is private, so what the database holds is a storage path
   * and `media[ref]` is its signed URL. A reference that is missing from the
   * map either failed to sign or is not ours; every render site below treats
   * an absent key as "no image", which is also what it does for the legacy
   * rows written while the bucket was public.
   */
  const mediaRefs = useMemo(() => {
    const refs: Array<string | null | undefined> = [];
    for (const e of filteredEntries) {
      refs.push(e.photo_url, e.voice_url);
      for (const p of e.entry_photos ?? []) refs.push(p.photo_url);
    }
    if (activeEntry) {
      refs.push(activeEntry.photo_url, activeEntry.voice_url);
      for (const p of activeEntry.entry_photos ?? []) refs.push(p.photo_url);
    }
    return refs;
  }, [filteredEntries, activeEntry]);

  const media = useSignedDiaryMedia(mediaRefs);

  // Jump-to-entry from the weekly to-do list. Runs once entries has loaded
  // the target; if the id never shows up (still fetching, or stale) this is
  // simply a no-op rather than an error.
  useEffect(() => {
    if (!openEntryId) return;
    const found = entries.find((e) => e.id === openEntryId);
    if (found) {
      setActiveEntry(found);
      onOpenEntryHandled?.();
    }
  }, [openEntryId, entries, onOpenEntryHandled]);

  // --- File / lock ---------------------------------------------------------
  // Filing is what turns a note into a record: content, time and author are
  // frozen from here on. The database enforces this with a trigger, so this
  // button is the affordance, not the security boundary. signOff is a typed
  // name captured in the dialog below -- a deliberate confirmation act, kept
  // separate from locked_by/locked_at which are just the system's own log of
  // who clicked the button and when.
  const fileEntry = async (entry: DiaryEntry, signOff: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isEntryLocked(entry)) return;

    const now = new Date().toISOString();
    try {
      // Order matters: the guard trigger on diary_entries rejects updates to an
      // entry that entry_meta already reports as locked, so the status has to be
      // written before the lock lands, not after.
      const { error } = await supabase.from('diary_entries').update({ status: 'filed' }).eq('id', entry.id);
      if (error) throw error;

      const { error: metaErr } = await supabase.from('entry_meta').upsert(
        {
          entry_id: entry.id,
          locked_at: now,
          locked_by: userId ?? null,
          signed_off_by: userId ?? null,
          signed_off_name: signOff,
          signed_off_at: now
        },
        { onConflict: 'entry_id' }
      );
      if (metaErr) throw metaErr;

      showToast(t('Đã lưu kho & khóa nhật ký. Bản ghi này không sửa được nữa.'), 'success');
      setActiveEntry(null);
      setFileTarget(null);
      onRefresh();
    } catch (err: any) {
      showToast(t('Lỗi khi lưu kho: ') + (err.message || t('Thử lại')), 'error');
    }
  };

  const unlockEntry = async (entry: DiaryEntry, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      // The trigger rejects this for anyone who isn't an admin and writes an
      // entry_revisions row so the unlock itself is on the record.
      const { error: metaErr } = await supabase
        .from('entry_meta')
        .update({ locked_at: null, locked_by: null })
        .eq('entry_id', entry.id);
      if (metaErr) throw metaErr;

      const { error } = await supabase.from('diary_entries').update({ status: 'draft' }).eq('id', entry.id);
      if (error) throw error;

      showToast(t('Đã mở khóa. Việc mở khóa này được ghi vào lịch sử thay đổi.'), 'info');
      setActiveEntry(null);
      onRefresh();
    } catch (err: any) {
      showToast(t('Không mở khóa được: ') + (err.message || t('Chỉ quản lý mới mở khóa được')), 'error');
    }
  };

  // --- Edit ----------------------------------------------------------------
  // Who may edit is decided by the database, not here: a draft by its author
  // or an admin (siteop_entries_update), a filed entry by an admin only
  // (siteop_guard_locked_entry). canEditEntry mirrors those rules so the
  // button only appears where the save will be accepted.
  //
  // Editing a filed entry does NOT unlock it. It stays filed, keeps its
  // sign-off, and the change is written to entry_revisions as 'amended' with
  // the sections that changed -- so the record shows it was corrected after
  // filing, and by whom.

  const draftFromEntry = (entry: DiaryEntry): EntryEditDraft => ({
    transcription: entry.transcription || '',
    workDate: entry.entry_meta?.work_date || '',
    extracted: editableExtraction(entry.extracted_data, 'Khác')
  });

  const startEditing = (entry: DiaryEntry) => {
    const draft = draftFromEntry(entry);
    setEditOriginal(draft);
    setEditDraft(draft);
  };

  const editDirty = Boolean(editDraft && editOriginal && changedSections(editOriginal, editDraft).length > 0);

  const stopEditing = () => {
    setEditDraft(null);
    setEditOriginal(null);
  };

  /** Close the sheet, or leave edit mode, without silently dropping edits. */
  const confirmDiscard = (): boolean =>
    !editDirty || window.confirm(t('Bỏ các thay đổi chưa lưu?'));

  const closeSheet = () => {
    if (!confirmDiscard()) return;
    stopEditing();
    setActiveEntry(null);
  };

  const saveEdit = async (entry: DiaryEntry, thenFile: boolean) => {
    if (!editDraft || !editOriginal || savingEdit) return;
    const locked = isEntryLocked(entry);
    const sections = changedSections(editOriginal, editDraft);

    if (sections.length === 0) {
      stopEditing();
      if (thenFile) {
        setSignOffName((prev) => prev || displayName(profile));
        setFileTarget(entry);
      }
      return;
    }
    if (!navigator.onLine) {
      showToast(t('Cần có mạng để sửa nhật ký đã lưu. Thử lại khi có sóng.'), 'error');
      return;
    }

    setSavingEdit(true);
    try {
      const extracted = cleanExtraction(editDraft.extracted);
      const transcription = editDraft.transcription.trim();

      const { error } = await supabase
        .from('diary_entries')
        .update({ transcription: transcription || null, extracted_data: extracted })
        .eq('id', entry.id);
      if (error) throw error;

      if (editDraft.workDate !== editOriginal.workDate) {
        const { error: metaErr } = await supabase
          .from('entry_meta')
          .upsert({ entry_id: entry.id, work_date: editDraft.workDate || null }, { onConflict: 'entry_id' });
        if (metaErr) throw metaErr;
      }

      // Un-flagging has to clear entry_flags too: the list treats an entry as
      // flagged if either source says so, so clearing only extracted_data
      // would leave it flagged.
      if (!extracted.is_flagged && editOriginal.extracted.is_flagged !== extracted.is_flagged) {
        await supabase.from('entry_flags').update({ is_flagged: false }).eq('entry_id', entry.id);
      }

      const { error: revErr } = await supabase.from('entry_revisions').insert({
        entry_id: entry.id,
        changed_by: userId ?? null,
        action: 'amended',
        note: revisionNote(sections, locked)
      });

      const updated: DiaryEntry = {
        ...entry,
        transcription: transcription || null,
        extracted_data: extracted,
        entry_meta: entry.entry_meta
          ? { ...entry.entry_meta, work_date: editDraft.workDate || null }
          : entry.entry_meta,
        entry_flags: extracted.is_flagged
          ? entry.entry_flags
          : entry.entry_flags?.map((f) => ({ ...f, is_flagged: false }))
      };
      setActiveEntry(updated);
      stopEditing();
      onRefresh();
      void loadRevisions(entry.id);

      if (revErr) {
        // The content is saved; only the history line failed. Say so rather
        // than report a clean success on a record that should be audited.
        showToast(t('Đã lưu, nhưng không ghi được lịch sử thay đổi: ') + revErr.message, 'error');
      } else {
        showToast(
          locked ? t('Đã lưu bản sửa. Nhật ký vẫn khóa; lần sửa được ghi vào lịch sử.') : t('Đã lưu thay đổi.'),
          'success'
        );
      }

      if (thenFile && !locked) {
        setSignOffName((prev) => prev || displayName(profile));
        setFileTarget(updated);
      }
    } catch (err: any) {
      showToast(t('Không lưu được: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const loadRevisions = async (entryId: string) => {
    const { data, error } = await supabase
      .from('entry_revisions')
      .select('id, action, note, changed_by, created_at')
      .eq('entry_id', entryId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (!error && data) setRevisions(data as any);
  };

  useEffect(() => {
    setRevisions([]);
    // A different entry (or none) is now open: edit mode belonged to the last one.
    setEditDraft(null);
    setEditOriginal(null);
    setEntryTodo(undefined);
    if (activeEntry?.id) {
      void loadRevisions(activeEntry.id);
      void fetchTodoForEntry(activeEntry.id).then(setEntryTodo);
    }
    // Only when a different entry opens; saves reload it themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntry?.id]);

  /** Puts the open entry on the Báo Cáo inbox (works on locked entries too). */
  const handleAddToInbox = async (entry: DiaryEntry) => {
    setAddingToInbox(true);
    try {
      setEntryTodo(await addEntryToInbox(entry));
      showToast(t('Đã thêm vào Cần xử lý ở Báo Cáo.'), 'success');
    } catch (err: any) {
      showToast(t('Không thêm được: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setAddingToInbox(false);
    }
  };

  /** "AI phân tích" in the edit form: fills the fields from the typed text.
   *  A flag already set is kept; the AI can add one, never remove it. */
  const analyzeEditText = async () => {
    if (!editDraft?.transcription.trim()) return;
    setAnalyzingEdit(true);
    try {
      const result = await extractFromText(editDraft.transcription.trim());
      if (result.error) throw new Error(result.error);
      setEditDraft((d) =>
        d
          ? {
              ...d,
              extracted: {
                ...d.extracted,
                ...(result.extracted_data || {}),
                materials: result.extracted_data?.materials ?? d.extracted.materials,
                labor: result.extracted_data?.labor ?? d.extracted.labor,
                is_flagged: Boolean(d.extracted.is_flagged || result.extracted_data?.is_flagged)
              }
            }
          : d
      );
      showToast(
        result.extracted_data?.is_flagged
          ? t('AI đã phân tích và đề xuất gắn cờ Cần chú ý. Kiểm tra rồi bấm Lưu.')
          : t('AI đã phân tích nội dung. Kiểm tra rồi bấm Lưu.'),
        'success'
      );
    } catch (err: any) {
      showToast(t('AI không phân tích được: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setAnalyzingEdit(false);
    }
  };

  const retryTranscription = async (entry: DiaryEntry, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!entry.voice_url || retryingEntryId) return;

    setRetryingEntryId(entry.id);
    try {
      // Normal case: the entry holds a storage path, which goes to the route
      // as-is -- the server fetches the file, so no recording is ever pushed
      // through Vercel's 4.5MB request cap. Legacy entries whose audio was
      // inlined as a data: URL are sent inline (small by nature).
      let result;
      if (entry.voice_url.startsWith('data:')) {
        const match = entry.voice_url.match(/^data:([^;]+);base64,/);
        result = await processAudioWithGemini(entry.id, {
          audioBase64: entry.voice_url,
          mimeType: match ? match[1] : 'audio/mp4'
        });
      } else {
        const path = storagePathFor(entry.voice_url);
        if (!path) throw new Error(t('Không tìm được file ghi âm trong kho lưu trữ'));
        result = await processAudioWithGemini(entry.id, { audioPath: path });
      }
      if (result.error) throw new Error(result.error);

      if (activeEntry?.id === entry.id) {
        setActiveEntry((prev) =>
          prev
            ? {
                ...prev,
                transcription: result.text ?? prev.transcription,
                extracted_data: result.extracted_data ?? prev.extracted_data
              }
            : null
        );
      }

      showToast(t('Đã thử lại chuyển văn bản thành công!'), 'success');
      onRefresh();
    } catch (err: any) {
      showToast(t('Lỗi khi thử lại chuyển văn bản: ') + (err.message || t('Vui lòng thử lại sau')), 'error');
    } finally {
      setRetryingEntryId(null);
    }
  };

  const untranscribedDrafts = useMemo(
    () =>
      entries.filter((e) => {
        if (scopeToActiveProject && activeProject && e.entry_meta?.project_id !== activeProject.id) return false;
        return Boolean(e.voice_url) && !(e.transcription || '').trim();
      }),
    [entries, scopeToActiveProject, activeProject]
  );

  const handleTranscribeAll = async () => {
    if (batchProgress || retryingEntryId || untranscribedDrafts.length === 0) return;
    const queue = [...untranscribedDrafts];
    setBatchProgress({ done: 0, total: queue.length });
    let succeeded = 0;

    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i];
      setRetryingEntryId(entry.id);
      try {
        let result;
        if (entry.voice_url!.startsWith('data:')) {
          const match = entry.voice_url!.match(/^data:([^;]+);base64,/);
          result = await processAudioWithGemini(entry.id, {
            audioBase64: entry.voice_url!,
            mimeType: match ? match[1] : 'audio/mp4'
          });
        } else {
          const path = storagePathFor(entry.voice_url!);
          if (path) {
            result = await processAudioWithGemini(entry.id, { audioPath: path });
          }
        }
        if (result && !result.error) succeeded += 1;
      } catch {
        /* continue with remaining drafts */
      }
      setBatchProgress({ done: i + 1, total: queue.length });
      if (i < queue.length - 1) {
        // Short breather between calls to stay friendly to free-tier rate limits.
        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    setRetryingEntryId(null);
    setBatchProgress(null);
    onRefresh();
    if (succeeded > 0) {
      showToast(`${t('Đã chép lời')} ${succeeded}/${queue.length} ${t('bản ghi âm.')}`, 'success');
    } else {
      showToast(t('Không chép lời được bản ghi nào. Kiểm tra mạng rồi thử lại.'), 'error');
    }
  };

  const handleExportPdf = async () => {
    if (exportingPdf || filteredEntries.length === 0) return;
    setExportingPdf(true);
    try {
      const dateRangeLabel =
        startDate || endDate ? `${startDate || '…'} → ${endDate || '…'}` : undefined;
      await printDiaryReport(filteredEntries, {
        project: scopeToActiveProject ? activeProject : null,
        profiles,
        mode: exportMode,
        dateRangeLabel
      });
      setShowExportDialog(false);
    } catch (err: any) {
      showToast(t('Không xuất được PDF: ') + (err?.message || t('Thử lại')), 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  /**
   * Turn a site photo on a saved entry into an invoice.
   *
   * The photo is COPIED into the expense flow, not moved: it stays on the
   * diary entry, because it is still a record of what happened that day, and
   * because a locked entry must not change. The receipt image the ledger
   * keeps is uploaded separately by the capture modal.
   *
   * Reachable on a locked entry for the same reason -- nothing here writes to
   * the diary.
   */
  const convertPhotoToInvoice = async (entry: DiaryEntry, photoRef: string) => {
    // Expenses are project-scoped and RLS enforces it, so the expense has to
    // land on the entry's own project rather than whatever is selected now.
    const projectId = entry.entry_meta?.project_id || activeProject?.id || null;
    if (!projectId) {
      showToast(t('Nhật ký này chưa gắn công trình. Chọn công trình trước đã.'), 'error');
      return;
    }

    setFetchingPhoto(photoRef);
    try {
      const src = media[photoRef] ?? (await resolveDiaryMedia(photoRef));
      if (!src) throw new Error(t('không tìm được ảnh trong kho lưu trữ'));
      const res = await fetch(src);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setInvoiceCapture({ file: await res.blob(), projectId });
    } catch (err: any) {
      showToast(t('Không tải được ảnh: ') + (err.message || t('vui lòng thử lại')), 'error');
    } finally {
      setFetchingPhoto(null);
    }
  };

  // Stored references are storage paths now, but legacy rows hold full public
  // URLs; storagePathFor() handles both, and returns null for inline data
  // URLs, which have no file to delete.
  const extractStoragePath = storagePathFor;

  const handleConfirmDelete = async () => {
    if (!entryToDelete) return;

    setIsDeleting(true);
    try {
      const paths: string[] = [];
      const voicePath = extractStoragePath(entryToDelete.voice_url);
      if (voicePath) paths.push(voicePath);
      (entryToDelete.entry_photos || []).forEach((p) => {
        const path = extractStoragePath(p.photo_url);
        if (path) paths.push(path);
      });
      const coverPath = extractStoragePath(entryToDelete.photo_url);
      if (coverPath && !paths.includes(coverPath)) paths.push(coverPath);

      if (paths.length > 0) {
        try {
          await supabase.storage.from('diary-assets').remove(paths);
        } catch (err) {
          console.warn(t('Không thể xóa tệp storage liên quan:'), err);
        }
      }

      const { error } = await supabase.from('diary_entries').delete().eq('id', entryToDelete.id);
      if (error) throw error;

      if (entryToDelete.id.startsWith('offline_')) await removeFromOfflineQueue(entryToDelete.id);
      if (activeEntry?.id === entryToDelete.id) setActiveEntry(null);

      showToast(t('Đã xóa nhật ký'), 'success');
      setEntryToDelete(null);
      onRefresh();
    } catch (err: any) {
      showToast(t('Lỗi khi xóa nhật ký: ') + (err.message || t('Vui lòng thử lại sau')), 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Desk KPI row: the site's diary at a glance, before any filter.
  const kpi = useMemo(() => {
    const scoped = entries.filter(
      (e) => !(scopeToActiveProject && activeProject) || e.entry_meta?.project_id === activeProject.id
    );
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    const weekAgoStr = weekAgo.toISOString().split('T')[0];
    const dateOf = (e: DiaryEntry) =>
      e.entry_meta?.work_date || new Date(e.created_at).toISOString().split('T')[0];
    return {
      total: scoped.length,
      lastWeek: scoped.filter((e) => dateOf(e) >= weekAgoStr).length,
      flagged: scoped.filter(
        (e) => e.entry_flags?.some((f) => f.is_flagged) || e.extracted_data?.is_flagged
      ).length,
      drafts: scoped.filter((e) => e.status === 'draft').length
    };
  }, [entries, scopeToActiveProject, activeProject]);

  const STATUS_FILTERS: Array<{ id: string; label: string; hint: string }> = [
    { id: 'all', label: t('Tất cả'), hint: t('Cả bản nháp và nhật ký đã lưu kho') },
    { id: 'draft', label: t('Bản nháp'), hint: t('Chưa lưu kho — vẫn sửa được') },
    { id: 'filed', label: t('Đã lưu kho'), hint: t('Đã lưu kho và khóa — chỉ admin sửa được') }
  ];

  // How many filters differ from the defaults; shown on the phone "Lọc" button.
  const activeFilterCount =
    (selectedStatus !== 'all' ? 1 : 0) +
    (selectedCategory !== 'all' ? 1 : 0) +
    (flaggedOnly ? 1 : 0) +
    (startDate ? 1 : 0) +
    (endDate ? 1 : 0) +
    (activeProject && !scopeToActiveProject ? 1 : 0);

  const clearDiaryFilters = () => {
    setSelectedStatus('all');
    setSelectedCategory('all');
    setFlaggedOnly(false);
    setStartDate('');
    setEndDate('');
    setScopeToActiveProject(true);
  };

  const formatDayLabel = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const today = new Date();
    const isToday = date.toDateString() === today.toDateString();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const base = date.toLocaleDateString(dateLocale(), { weekday: 'long', day: '2-digit', month: '2-digit' });
    if (isToday) return `${t('Hôm nay')} · ${base}`;
    if (isYesterday) return `${t('Hôm qua')} · ${base}`;
    return base;
  };

  return (
    <div className="w-full max-w-md mx-auto px-5 pt-5 pb-28 space-y-4 lg:max-w-[1180px] lg:mx-0 lg:px-5 lg:pt-5 lg:pb-10">
      <Toast
        message={toast.message}
        type={toast.type}
        isOpen={toast.open}
        onClose={() => setToast((prev) => ({ ...prev, open: false }))}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="hidden lg:block text-xl font-bold text-ink tracking-tight">{t('Nhật Ký Công Trình')}</h1>
          <p className="text-sm text-ink-soft lg:text-ink-faint lg:mt-0.5">
            {filteredEntries.length} {t('nhật ký')}
            {scopeToActiveProject && activeProject ? ` · ${activeProject.name}` : t(' · tất cả công trình')}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={onRefresh}
            icon={<RefreshCw className="w-4 h-4" />}
            aria-label={t('Làm mới')}
            title={t('Làm mới')}
          >
            <span className="hidden sm:inline">{t('Làm mới')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowExportDialog(true)}
            disabled={filteredEntries.length === 0}
            icon={<Printer className="w-4 h-4" />}
          >
            {t('Xuất PDF')}
          </Button>
        </div>
      </div>

      {offlineCachedAt && (
        <div className="rounded-[12px] bg-warning-soft border border-warning/30 px-3 py-2 flex items-center gap-2 text-xs text-ink">
          <WifiOff className="w-4 h-4 text-warning shrink-0" />
          <span>
            {t('Chế độ ngoại tuyến — đang xem bản lưu lúc')}{' '}
            <strong className="font-mono">
              {new Date(offlineCachedAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}
            </strong>
          </span>
        </div>
      )}

      {untranscribedDrafts.length > 0 && (
        <div className="rounded-[12px] bg-accent-soft border border-accent/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-ink min-w-0">
            <Sparkles className="w-4 h-4 text-accent shrink-0" />
            <span>
              <strong>{untranscribedDrafts.length}</strong> {t('bản ghi âm đồng bộ chưa được AI chép lời.')}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleTranscribeAll}
            disabled={batchProgress !== null || retryingEntryId !== null}
            icon={<RefreshCw className={`w-3.5 h-3.5 ${batchProgress ? 'animate-spin' : ''}`} />}
          >
            {batchProgress
              ? `${t('Đang xử lý')} ${batchProgress.done}/${batchProgress.total}…`
              : t('Chép lời tất cả')}
          </Button>
        </div>
      )}

      {/* Desk KPI row, same tiles as Chi Phí. The two actionable ones are
          buttons that apply their filter. */}
      <div className="hidden lg:grid grid-cols-4 gap-2.5">
        <StatTile label={t('Tổng nhật ký')} value={kpi.total} />
        <StatTile label={t('7 ngày qua')} value={kpi.lastWeek} tone="info" />
        <button type="button" className="text-left h-full" onClick={() => setFlaggedOnly((v) => !v)}>
          <StatTile
            label={t('Cần chú ý')}
            value={kpi.flagged}
            tone={kpi.flagged > 0 ? 'warn' : 'neutral'}
            sub={flaggedOnly ? t('Đang lọc — bấm để bỏ') : undefined}
          />
        </button>
        <button
          type="button"
          className="text-left h-full"
          onClick={() => setSelectedStatus(selectedStatus === 'draft' ? 'all' : 'draft')}
        >
          <StatTile
            label={t('Bản nháp')}
            value={kpi.drafts}
            tone={kpi.drafts > 0 ? 'warn' : 'neutral'}
            sub={selectedStatus === 'draft' ? t('Đang lọc — bấm để bỏ') : undefined}
          />
        </button>
      </div>

      {/* Search + filters. One toolbar card at desk width, as on Chi Phí. */}
      <div className="space-y-3 lg:bg-surface lg:border lg:border-border lg:rounded-[12px] lg:p-3.5 lg:shadow-sm">
      <div className="flex gap-2">
      <div className="relative flex-1 min-w-0">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-soft" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('Tìm từ khóa, thợ nề, xi măng, tên người ghi...')}
          className="field w-full pl-10 pr-11 py-2.5 text-sm"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-1 top-1/2 -translate-y-1/2 icon-btn icon-btn-sm"
            aria-label={t('Xóa tìm kiếm')}
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
        {/* Phone: filters live behind this button, as on Chi Phí, so nothing
            has to scroll sideways. The count says how many are on. */}
        <button
          type="button"
          onClick={() => setShowMobileFilters((v) => !v)}
          aria-expanded={showMobileFilters}
          className={`lg:hidden shrink-0 inline-flex items-center gap-1.5 px-3 rounded-[10px] border text-sm font-bold transition cursor-pointer ${
            showMobileFilters || activeFilterCount > 0
              ? 'bg-cta text-cta-ink border-cta'
              : 'bg-paper text-ink border-border-strong'
          }`}
        >
          <Filter className="w-4 h-4" />
          {t('Lọc')}
          {activeFilterCount > 0 && (
            <span className="bg-paper text-cta rounded-full text-xs leading-5 px-1.5">{activeFilterCount}</span>
          )}
        </button>
      </div>

      {/* Mobile quick-status pills: lets phone users see & filter Flagged / Drafts in 1 tap. */}
      <div className="flex lg:hidden flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setFlaggedOnly(false);
            setSelectedStatus('all');
          }}
          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
            !flaggedOnly && selectedStatus === 'all'
              ? 'bg-cta text-cta-ink border-cta'
              : 'bg-paper text-ink border-border-strong'
          }`}
        >
          {t('Tất cả')} ({kpi.total})
        </button>
        <button
          type="button"
          onClick={() => setFlaggedOnly((v) => !v)}
          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
            flaggedOnly
              ? 'bg-cta text-cta-ink border-cta'
              : 'bg-paper text-ink border-border-strong'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          <span>{t('Cần chú ý')} ({kpi.flagged})</span>
        </button>
        <button
          type="button"
          onClick={() => setSelectedStatus(selectedStatus === 'draft' ? 'all' : 'draft')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
            selectedStatus === 'draft'
              ? 'bg-cta text-cta-ink border-cta'
              : 'bg-paper text-ink border-border-strong'
          }`}
        >
          {t('Bản nháp')} ({kpi.drafts})
        </button>
      </div>

      {/* Phone filter panel. Every control is full-width or a fixed grid, so
          it fits a 360px screen with no sideways scrolling. */}
      {showMobileFilters && (
        <div className="lg:hidden card p-3 space-y-3">
          <div>
            <span className="block text-xs font-bold text-ink-soft mb-1">{t('Trạng thái')}</span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-[10px] bg-card-alt">
              {STATUS_FILTERS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setSelectedStatus(st.id)}
                  className={`min-h-9 py-1.5 rounded-[8px] text-xs font-bold leading-tight transition cursor-pointer px-1 ${
                    selectedStatus === st.id ? 'bg-paper text-ink shadow-sm' : 'text-ink-soft'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="m-cat" className="block text-xs font-bold text-ink-soft mb-1">{t('Hạng mục')}</label>
            <select
              id="m-cat"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="field w-full px-3 py-2.5 text-sm font-bold cursor-pointer"
            >
              <option value="all">{t('Tất cả hạng mục')}</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>{diaryCategoryText(cat)} ({categoryCounts.get(cat) ?? 0})</option>
              ))}
            </select>
          </div>

          <div className={`grid gap-2 ${activeProject ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => setFlaggedOnly((v) => !v)}
              className={`min-h-10 py-1.5 px-2 rounded-[10px] border text-xs font-bold leading-tight flex items-center justify-center gap-1.5 transition cursor-pointer ${
                flaggedOnly ? 'bg-warning text-paper border-warning' : 'bg-paper text-ink-soft border-border-subtle'
              }`}
            >
              <Flag className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('Cần chú ý')}</span>
            </button>
            {activeProject && (
              <button
                type="button"
                onClick={() => setScopeToActiveProject((v) => !v)}
                title={scopeToActiveProject ? t('Chỉ công trình này') : t('Mọi công trình')}
                className={`min-h-10 py-1.5 px-2 rounded-[10px] border text-xs font-bold leading-tight flex items-center justify-center gap-1.5 transition cursor-pointer min-w-0 ${
                  scopeToActiveProject ? 'bg-accent text-accent-ink border-accent' : 'bg-paper text-ink-soft border-border-subtle'
                }`}
              >
                <MapPin className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {scopeToActiveProject ? activeProject.code || activeProject.name : t('Mọi công trình')}
                </span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="min-w-0">
              <label className="block text-xs font-bold text-ink-soft mb-1">{t('Từ ngày')}</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="field w-full min-w-0 px-2.5 py-2 text-sm" />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-bold text-ink-soft mb-1">{t('Đến ngày')}</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="field w-full min-w-0 px-2.5 py-2 text-sm" />
            </div>
          </div>

          {activeFilterCount > 0 && (
            <Button variant="ghost" size="sm" onClick={clearDiaryFilters} icon={<X className="w-4 h-4" />}>
              {t('Xóa bộ lọc')}
            </Button>
          )}
        </div>
      )}

      {/* Desk filters: every chip visible (they wrap -- a sideways-scrolling
          row with a hidden scrollbar cut categories off with no hint), and each
          group labelled so it is clear what it filters. */}
      <div className="hidden lg:block space-y-3">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          {activeProject && (
            <FilterGroup label={t('Công trình')}>
              <Chip active={scopeToActiveProject} tone="accent" onClick={() => setScopeToActiveProject(true)}
                title={t('Chỉ nhật ký của công trình đang chọn')}>
                {activeProject.code || activeProject.name}
              </Chip>
              <Chip active={!scopeToActiveProject} tone="accent" onClick={() => setScopeToActiveProject(false)}
                title={t('Nhật ký của mọi công trình')}>
                {t('Tất cả công trình')}
              </Chip>
            </FilterGroup>
          )}

          <FilterGroup label={t('Trạng thái')}>
            {STATUS_FILTERS.map((s) => (
              <Chip key={s.id} active={selectedStatus === s.id} tone="ink" onClick={() => setSelectedStatus(s.id)} title={s.hint}>
                {s.label}
              </Chip>
            ))}
          </FilterGroup>

          <FilterGroup label={t('Gắn cờ')}>
            <Chip active={flaggedOnly} tone="warning" onClick={() => setFlaggedOnly((v) => !v)}
              title={t('Chỉ hiện nhật ký được gắn cờ Cần chú ý')}>
              <Flag className="w-4 h-4" />{t('Chỉ Cần chú ý')}
            </Chip>
          </FilterGroup>
        </div>

        <FilterGroup label={t('Hạng mục')}>
          <Chip active={selectedCategory === 'all'} tone="accent" onClick={() => setSelectedCategory('all')}>
            {t('Tất cả hạng mục')}
          </Chip>
          {availableCategories.map((cat) => (
            <Chip key={cat} active={selectedCategory === cat} tone="accent" onClick={() => setSelectedCategory(cat)}>
              {diaryCategoryText(cat)}
              <span className="font-normal opacity-70">{categoryCounts.get(cat) ?? 0}</span>
            </Chip>
          ))}
        </FilterGroup>

        <div className="grid grid-cols-2 gap-2 lg:max-w-md">
          <div>
            <label className="block text-xs font-bold text-ink-soft mb-1">{t('Từ ngày')}</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="field w-full px-2.5 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-ink-soft mb-1">{t('Đến ngày')}</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="field w-full px-2.5 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      </div>

      {/* List */}
      {filteredEntries.length === 0 ? (
        <div className="card p-8 text-center space-y-3 my-4">
          <FileText className="w-10 h-10 text-ink-faint mx-auto" />
          <p className="text-base font-bold text-ink">{t('Chưa tìm thấy nhật ký nào')}</p>
          <p className="text-sm text-ink-soft">{t('Thử đổi bộ lọc, hoặc qua tab Ghi Nhận để tạo nhật ký mới cho công trình này.')}</p>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedEntries.map((group) => (
            <div key={group.date} className="space-y-3">
              <div className="flex items-center gap-2 sticky top-0 lg:top-14 z-10 bg-paper py-1.5">
                <span className="label-micro">{formatDayLabel(group.date)}</span>
                <span className="flex-1 h-px bg-border" />
                <span className="text-xs font-bold text-ink-soft">{group.items.length}</span>
              </div>

              {group.items.map((entry) => {
                const ext = entry.extracted_data;
                const category = ext ? diaryCategoryText(ext.category) : t('Chưa phân loại');
                const meta = entry.entry_meta;
                const locked = isEntryLocked(entry);
                const author = profiles[entry.created_by || ''];
                const project = meta?.project_id ? projectsById[meta.project_id] : null;

                const flag: EntryFlag | null =
                  entry.entry_flags?.find((f) => f.is_flagged) ||
                  (ext?.is_flagged
                    ? {
                        id: 'ext_' + entry.id,
                        entry_id: entry.id,
                        summary_bullet: ext.summary_bullet || ext.summary_vi || '',
                        is_flagged: true,
                        flag_reason: ext.summary_bullet || ext.summary_vi || null,
                        created_at: entry.created_at
                      }
                    : null);
                const isFlagged = Boolean(flag?.is_flagged);

                const snippet =
                  entry.transcription && entry.transcription.length > 110
                    ? entry.transcription.substring(0, 110) + '...'
                    : entry.transcription || t('Chưa có ghi chép văn bản...');

                const needsRetry = !!entry.voice_url && !entry.transcription;
                const isRetrying = retryingEntryId === entry.id;
                const photoCount = entry.entry_photos?.length || (entry.photo_url ? 1 : 0);

                return (
                  <div
                    key={entry.id}
                    onClick={() => setActiveEntry(entry)}
                    className="p-4 rounded-card bg-card border border-border hover:border-border-strong active:scale-[0.99] transition-all cursor-pointer space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {meta?.log_number && (
                          <span className="font-mono text-sm font-bold text-accent bg-accent/12 px-2 py-0.5 rounded-[6px] border border-accent/30 shrink-0">
                            {meta.log_number}
                          </span>
                        )}
                        {entry.extracted_data?.meeting_notes && (
                          <Badge tone="info" className="gap-1 !h-auto !px-2 !py-0.5 !normal-case !tracking-normal shrink-0">
                            <Users className="w-3 h-3" />
                            <span>{t('Họp')}</span>
                          </Badge>
                        )}
                        <span className="text-sm text-ink-soft truncate">
                          {new Date(entry.created_at).toLocaleTimeString(dateLocale(), {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isFlagged && (
                          <Badge tone="warning" className="gap-1 !h-auto !px-2 !py-0.5 !normal-case !tracking-normal">
                            <Flag className="w-3.5 h-3.5 fill-current" />
                            <span className="hidden xs:inline">{t('Chú ý')}</span>
                          </Badge>
                        )}

                        {locked ? (
                          <Badge
                            tone="primary"
                            className="gap-1 !h-auto !px-2.5 !py-1 !normal-case !tracking-normal"
                            title={`${t('Đã khóa lúc')} ${new Date(meta!.locked_at!).toLocaleString(dateLocale())}`}
                          >
                            <Lock className="w-3.5 h-3.5" />{t('Đã khóa')}</Badge>
                        ) : (
                          <Badge tone="warning" className="gap-1 !h-auto !px-2.5 !py-1 !normal-case !tracking-normal">
                            <Clock className="w-3.5 h-3.5" />{t('Nháp')}</Badge>
                        )}
                      </div>
                    </div>

                    <div className="flex gap-3">
                      {entry.photo_url && media[entry.photo_url] && (
                        <div className="relative shrink-0">
                          <img
                            src={media[entry.photo_url]}
                            alt=""
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                            className="w-16 h-16 rounded-[12px] object-cover border border-border bg-card-alt"
                          />
                          {photoCount > 1 && (
                            <span className="absolute -bottom-1 -right-1 pill px-1.5 py-0 bg-ink text-paper text-xs">
                              <ImageIcon className="w-3 h-3" />
                              {photoCount}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <p className="text-sm text-ink line-clamp-2 leading-relaxed">{snippet}</p>

                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge tone="neutral" className="!h-auto !px-2 !py-0.5 !normal-case !tracking-normal">
                            {category}
                          </Badge>

                          {project && !scopeToActiveProject && (
                            <Badge tone="info" className="gap-1 !h-auto !px-2 !py-0.5 !normal-case !tracking-normal">
                              <MapPin className="w-3 h-3" />
                              {project.code || project.name}
                            </Badge>
                          )}

                          {needsRetry && (
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={(e) => retryTranscription(entry, e)}
                              disabled={retryingEntryId !== null}
                              icon={isRetrying ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <AlertCircle className="w-3.5 h-3.5" />}
                            >
                              {isRetrying ? t('Đang thử lại...') : t('Chưa có văn bản')}
                            </Button>
                          )}
                        </div>

                        {/* Attribution. A daily log with no author is not a record. */}
                        <div className="flex items-center gap-1.5 text-xs text-ink-soft">
                          <UserIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{displayName(author)}</span>
                        </div>
                      </div>

                      <ChevronRight className="w-5 h-5 text-ink-faint self-center shrink-0" />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

          {hasMore && onLoadMore && (
            <div className="pt-2 flex justify-center">
              <Button
                variant="secondary"
                size="md"
                onClick={onLoadMore}
                disabled={loadingMore}
                icon={loadingMore ? <RefreshCw className="w-4 h-4 animate-spin" /> : undefined}
              >
                {loadingMore ? t('Đang tải thêm…') : t('Tải thêm nhật ký')}
              </Button>
            </div>
          )}
        </div>
      )}

      {showExportDialog && (
        <Dialog
          title={t('Xuất báo cáo nhật ký (PDF)')}
          onClose={() => !exportingPdf && setShowExportDialog(false)}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => setShowExportDialog(false)}
                disabled={exportingPdf}
              >
                {t('Hủy')}
              </Button>
              <Button
                variant="primary"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                icon={<Printer className="w-4 h-4" />}
              >
                {exportingPdf ? t('Đang chuẩn bị…') : t('In / Lưu PDF')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 pb-1">
            <p className="text-xs text-ink-soft">
              {t('Sẽ xuất')} <strong>{filteredEntries.length}</strong> {t('nhật ký theo bộ lọc hiện tại.')}
            </p>
            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => setExportMode('internal')}
                className={`p-3 rounded-[12px] border text-left transition cursor-pointer ${
                  exportMode === 'internal'
                    ? 'bg-accent-soft border-accent'
                    : 'bg-paper border-border-strong hover:bg-card-alt'
                }`}
              >
                <p className="text-sm font-bold text-ink">{t('Báo cáo nội bộ đầy đủ')}</p>
                <p className="text-xs text-ink-soft mt-0.5">
                  {t('Bao gồm toàn bộ nội dung, vật tư, nhân công, chậm trễ, an toàn, ảnh và dấu xác nhận.')}
                </p>
              </button>
              <button
                type="button"
                onClick={() => setExportMode('client')}
                className={`p-3 rounded-[12px] border text-left transition cursor-pointer ${
                  exportMode === 'client'
                    ? 'bg-accent-soft border-accent'
                    : 'bg-paper border-border-strong hover:bg-card-alt'
                }`}
              >
                <p className="text-sm font-bold text-ink">{t('Báo cáo gửi chủ đầu tư')}</p>
                <p className="text-xs text-ink-soft mt-0.5">
                  {t('Bản gọn sạch gồm tóm tắt tiến độ, nhân công, vật tư, hình ảnh hiện trường; ẩn cờ cảnh báo nội bộ.')}
                </p>
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Detail sheet */}
      {activeEntry &&
        (() => {
          const meta = activeEntry.entry_meta;
          const locked = isEntryLocked(activeEntry);
          const author = profiles[activeEntry.created_by || ''];
          const project = meta?.project_id ? projectsById[meta.project_id] : null;
          const photos =
            activeEntry.entry_photos && activeEntry.entry_photos.length > 0
              ? activeEntry.entry_photos
              : activeEntry.photo_url
              ? [{ id: 'cover', entry_id: activeEntry.id, photo_url: activeEntry.photo_url, sort_order: 0 }]
              : [];

          return (
            <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 scrim animate-fade-in">
              <div
                className={`w-full max-h-[88vh] overflow-y-auto bg-card border border-border rounded-t-[20px] sm:rounded-[20px] p-5 space-y-5 shadow-2xl ${
                  editDraft ? 'max-w-md sm:max-w-2xl' : 'max-w-md'
                }`}
              >
                <div className="flex items-start justify-between border-b border-border pb-3 gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold text-ink">{t('Chi Tiết Nhật Ký')}</h3>
                      {meta?.log_number && (
                        <span className="font-mono text-sm font-bold text-accent bg-accent/12 px-2 py-0.5 rounded-[6px] border border-accent/30">
                          {meta.log_number}
                        </span>
                      )}
                      {locked && (
                        <Badge tone="primary" className="gap-1 !h-auto !px-2 !py-0.5 !normal-case !tracking-normal">
                          <Lock className="w-3.5 h-3.5" />{t('Đã khóa')}</Badge>
                      )}
                    </div>
                    <p className="text-sm text-ink-soft mt-1">
                      {new Date(activeEntry.created_at).toLocaleString(dateLocale())}
                    </p>
                  </div>
                  <button
                    onClick={closeSheet}
                    aria-label={t('Đóng')}
                    className="icon-btn shrink-0"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Record header: who, where, when, what weather */}
                <div className="card-alt p-3 space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-ink">
                    <UserIcon className="w-4 h-4 text-ink-soft shrink-0" />
                    <span className="font-bold">{displayName(author)}</span>
                    {author?.company && <span className="text-ink-soft">· {author.company}</span>}
                  </div>
                  {project && (
                    <div className="flex items-center gap-2 text-ink-soft">
                      <MapPin className="w-4 h-4 shrink-0" />
                      <span>
                        {project.code ? `${project.code} · ` : ''}
                        {project.name}
                      </span>
                    </div>
                  )}
                  {meta?.work_date && (
                    <div className="flex items-center gap-2 text-ink-soft">
                      <Calendar className="w-4 h-4 shrink-0" />
                      <span>{t('Ngày thi công')}: {meta.work_date}</span>
                    </div>
                  )}
                  {locked && meta?.locked_at && (
                    <div className="flex items-center gap-2 text-accent">
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>{t('Lưu kho lúc')} {new Date(meta.locked_at).toLocaleString(dateLocale())}</span>
                    </div>
                  )}
                  {meta?.signed_off_name && (
                    <div className="flex items-center gap-2 text-accent">
                      <CheckCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {t('Ký xác nhận')}: {meta.signed_off_name}
                        {meta.signed_off_at ? ` · ${new Date(meta.signed_off_at).toLocaleString(dateLocale())}` : ''}
                      </span>
                    </div>
                  )}
                </div>

                {editDraft ? (
                  <div className="space-y-4">
                    {locked && (
                      <div className="flex items-start gap-2 p-3 rounded-[12px] bg-warning-soft text-warning text-sm">
                        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{t('Bạn đang sửa một nhật ký đã lưu kho. Bản ghi vẫn khóa; lần sửa này sẽ được ghi vào lịch sử thay đổi kèm tên bạn.')}</span>
                      </div>
                    )}

                    <FlagQuestion
                      flagged={Boolean(editDraft.extracted.is_flagged)}
                      onChange={(flagged) =>
                        setEditDraft((d) => (d ? { ...d, extracted: { ...d.extracted, is_flagged: flagged } } : d))
                      }
                    />

                    <div>
                      <label htmlFor="edit-work-date" className="block text-sm font-bold text-ink mb-1">{t('Ngày thi công')}</label>
                      <input
                        id="edit-work-date"
                        type="date"
                        value={editDraft.workDate}
                        onChange={(e) => setEditDraft((d) => (d ? { ...d, workDate: e.target.value } : d))}
                        className="field w-full sm:w-56 px-3 py-2.5 text-sm"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="edit-transcription" className="block text-sm font-bold text-ink">{t('Văn bản ghi chép')}</label>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={analyzeEditText}
                          disabled={analyzingEdit || !editDraft.transcription.trim()}
                          icon={<Sparkles className={`w-4 h-4 ${analyzingEdit ? 'animate-pulse' : ''}`} />}
                        >
                          {analyzingEdit ? t('Đang phân tích…') : t('AI phân tích')}
                        </Button>
                      </div>
                      <textarea
                        id="edit-transcription"
                        value={editDraft.transcription}
                        onChange={(e) => setEditDraft((d) => (d ? { ...d, transcription: e.target.value } : d))}
                        rows={6}
                        className="field w-full px-3 py-2.5 text-sm leading-relaxed resize-y"
                      />
                    </div>

                    <div className="space-y-4 p-4 rounded-[14px] bg-surface border border-border">
                      <ExtractionEditor
                        hideFlag
                        value={editDraft.extracted}
                        onChange={(update) =>
                          setEditDraft((d) =>
                            d
                              ? { ...d, extracted: typeof update === 'function' ? update(d.extracted) : update }
                              : d
                          )
                        }
                      />
                    </div>

                    {/* Save bar. Sticks to the bottom of the sheet so a long
                        entry never hides the buttons. */}
                    <div className="sticky -bottom-5 -mx-5 px-5 py-3 bg-card border-t border-border flex gap-2 justify-end">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => confirmDiscard() && stopEditing()}
                        disabled={savingEdit}
                      >
                        {t('Hủy')}
                      </Button>
                      <Button
                        variant={locked ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => saveEdit(activeEntry, false)}
                        disabled={savingEdit}
                        icon={<Save className="w-4 h-4" />}
                      >
                        {savingEdit ? t('Đang lưu…') : locked ? t('Lưu bản sửa') : t('Lưu nháp')}
                      </Button>
                      {!locked && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => saveEdit(activeEntry, true)}
                          disabled={savingEdit}
                          icon={<Lock className="w-4 h-4" />}
                        >
                          {t('Lưu & khóa')}
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                <>
                {/* Photo gallery */}
                {photos.length > 0 && (
                  <div className="space-y-2">
                    <span className="label-micro">{t('Ảnh hiện trường')} ({photos.length})</span>
                    <div className="grid grid-cols-3 gap-2">
                      {photos.map((p) => (
                        <div key={p.id} className="relative">
                          <button
                            onClick={() => setLightbox(media[p.photo_url] ?? null)}
                            className="block w-full rounded-[12px] overflow-hidden border border-border cursor-pointer"
                          >
                            <img
                              src={media[p.photo_url]}
                              alt=""
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                              className="w-full h-24 object-cover"
                            />
                          </button>

                          {/* A receipt photographed into the diary by mistake. */}
                          <button
                            type="button"
                            title={t('Ảnh này là hóa đơn — chuyển vào sổ chi phí')}
                            aria-label={t('Chuyển ảnh này thành hóa đơn')}
                            disabled={fetchingPhoto !== null || !media[p.photo_url]}
                            onClick={() => convertPhotoToInvoice(activeEntry, p.photo_url)}
                            className="absolute top-1 left-1 w-7 h-7 grid place-items-center rounded-[8px] bg-card/90 border border-border text-cta disabled:opacity-40"
                          >
                            {fetchingPhoto === p.photo_url ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Receipt className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-ink-faint">{t('Chụp nhầm hóa đơn vào nhật ký? Nhấn')}<Receipt className="w-3 h-3 inline mx-1 text-cta" />{t('để đọc và thêm vào sổ chi phí. Ảnh vẫn giữ trong nhật ký.')}</p>
                  </div>
                )}

                {activeEntry.voice_url && (
                  <div className="p-3 rounded-[14px] bg-surface border border-border space-y-1">
                    <div className="flex items-center gap-2 text-sm text-ink font-bold">
                      <Volume2 className="w-4 h-4 text-accent" />{t('File ghi âm gốc')}</div>
                    {media[activeEntry.voice_url] ? (
                      <audio controls src={media[activeEntry.voice_url]} className="w-full mt-1" />
                    ) : (
                      <p className="text-xs text-ink-faint mt-1">{t('Đang mở file ghi âm…')}</p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="label-micro">{t('Văn bản ghi chép')}</span>
                    {activeEntry.voice_url && !activeEntry.transcription && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={(e) => retryTranscription(activeEntry, e)}
                        disabled={retryingEntryId !== null}
                        icon={<RefreshCw className={`w-4 h-4 ${retryingEntryId === activeEntry.id ? 'animate-spin' : ''}`} />}
                      >
                        {retryingEntryId === activeEntry.id ? t('Đang thử lại...') : t('Thử lại')}
                      </Button>
                    )}
                  </div>
                  <p className="p-3 rounded-[14px] bg-surface border border-border text-sm text-ink leading-relaxed whitespace-pre-wrap">
                    {activeEntry.transcription || t('Chưa có ghi chép văn bản.')}
                  </p>
                </div>

                {activeEntry.extracted_data && (
                  <div className="space-y-3 p-4 rounded-[14px] bg-surface border border-border">
                    <div className="flex items-center justify-between text-sm font-bold">
                      <span className="text-ink">{t('Hạng mục')}</span>
                      <Badge tone="neutral" className="!h-auto !px-2.5 !py-0.5 !normal-case !tracking-normal">
                        {diaryCategoryText(activeEntry.extracted_data.category)}
                      </Badge>
                    </div>

                    {(activeEntry.extracted_data.materials?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-warning">{t('Vật tư:')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.materials.map((m, idx) => (
                            <li key={idx}>
                              {m.item}: {m.quantity} {m.unit} {m.note ? `(${m.note})` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(activeEntry.extracted_data.labor?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-accent">{t('Nhân công:')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.labor.map((l, idx) => (
                            <li key={idx}>
                              {l.role}: {l.count || 1} {t('người')} {l.hours ? `(${l.hours})` : ''}
                              {l.note ? ` — ${l.note}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(activeEntry.extracted_data.delays?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-danger flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5" />{t('Chậm trễ / Sự cố:')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.delays!.map((d, idx) => (
                            <li key={idx}>
                              {d.cause}
                              {d.duration ? ` — ${d.duration}` : ''}
                              {d.note ? ` (${d.note})` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(activeEntry.extracted_data.deliveries?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-ink flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5" />{t('Vật tư nhận về:')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.deliveries!.map((d, idx) => (
                            <li key={idx}>
                              {d.item}: {d.quantity} {d.supplier ? `— ${d.supplier}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(activeEntry.extracted_data.equipment?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-ink flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5" />{t('Thiết bị / Máy móc:')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.equipment!.map((eq, idx) => (
                            <li key={idx}>
                              {eq.name}
                              {eq.hours_used ? ` — ${t('hoạt động')} ${eq.hours_used}` : ''}
                              {eq.idle_hours ? `, ${t('chờ')} ${eq.idle_hours}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(activeEntry.extracted_data.visitors?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-ink flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5" />{t('Khách đến công trình:')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.visitors!.map((v, idx) => (
                            <li key={idx}>
                              {v.name}
                              {v.role ? ` (${v.role})` : ''}
                              {v.purpose ? ` — ${v.purpose}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {activeEntry.extracted_data.safety &&
                      (activeEntry.extracted_data.safety.toolbox_talk ||
                        activeEntry.extracted_data.safety.observations ||
                        activeEntry.extracted_data.safety.incidents) && (
                        <div className="text-sm space-y-1">
                          <span className="font-bold text-ink flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5" />{t('An toàn:')}</span>
                          <ul className="list-disc pl-5 space-y-0.5 text-ink">
                            {activeEntry.extracted_data.safety.toolbox_talk && (
                              <li>{t('Họp đầu giờ')}: {activeEntry.extracted_data.safety.toolbox_talk}</li>
                            )}
                            {activeEntry.extracted_data.safety.observations && (
                              <li>{t('Quan sát')}: {activeEntry.extracted_data.safety.observations}</li>
                            )}
                            {activeEntry.extracted_data.safety.incidents && (
                              <li className="text-danger">
                                {t('Sự cố')}: {activeEntry.extracted_data.safety.incidents}
                              </li>
                            )}
                          </ul>
                        </div>
                      )}

                    {activeEntry.extracted_data.meeting_notes && (
                      <div className="p-3 rounded-[12px] bg-paper border border-border">
                        <MeetingNotesView
                          notes={activeEntry.extracted_data.meeting_notes}
                          summary={activeEntry.extracted_data.summary_bullet || activeEntry.extracted_data.summary_vi}
                          projectName={project?.name}
                          workDate={meta?.work_date || undefined}
                        />
                      </div>
                    )}

                    {(activeEntry.extracted_data.quantities?.length || 0) > 0 && (
                      <div className="text-sm space-y-1">
                        <span className="font-bold text-info flex items-center gap-1.5">
                          <Ruler className="w-3.5 h-3.5" />{t('Khối lượng (Kế hoạch / Thực tế):')}</span>
                        <ul className="list-disc pl-5 space-y-0.5 text-ink">
                          {activeEntry.extracted_data.quantities!.map((q, idx) => (
                            <li key={idx}>
                              {q.item}: {q.installed || '—'} / {q.planned || '—'} {q.unit}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {meta?.reviewed_at && (
                      <p className="text-xs text-ink-soft flex items-center gap-1.5 pt-1 border-t border-border">
                        <CheckCircle className="w-3.5 h-3.5 text-accent shrink-0" />{t('Đã được người ghi kiểm tra trước khi lưu')}</p>
                    )}
                  </div>
                )}

                {/* Actions */}
                <div className="pt-2 border-t border-border space-y-2">
                  {(profile?.role === 'admin' || profile?.role === 'user') && entryTodo !== undefined && (
                    entryTodo && !entryTodo.is_done && !entryTodo.dismissed ? (
                      <p className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 rounded-card bg-warning-soft text-warning text-sm font-bold">
                        <ListChecks className="w-5 h-5" />{t('Đã có trong Cần xử lý ở Báo Cáo')}
                      </p>
                    ) : (
                      <button
                        onClick={() => handleAddToInbox(activeEntry)}
                        disabled={addingToInbox}
                        className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 rounded-card bg-warning-soft text-warning border border-warning/40 font-bold text-sm hover:bg-warning hover:text-white transition cursor-pointer disabled:opacity-60"
                      >
                        <ListChecks className="w-5 h-5" />
                        <span>{addingToInbox ? t('Đang thêm…') : t('Thêm vào Cần xử lý')}</span>
                      </button>
                    )
                  )}
                  {canEditEntry(activeEntry, profile, userId) && (
                    <>
                      <button
                        onClick={() => startEditing(activeEntry)}
                        className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 rounded-card bg-card-alt text-ink border border-border-subtle font-bold text-sm hover:border-border-strong transition cursor-pointer"
                      >
                        <Pencil className="w-5 h-5" />
                        <span>{locked ? t('Sửa nhật ký (quản trị viên)') : t('Sửa nhật ký')}</span>
                      </button>
                      {locked && (
                        <p className="text-xs text-ink-soft text-center">{t('Nhật ký vẫn khóa sau khi sửa. Mỗi lần sửa được ghi vào lịch sử thay đổi bên dưới.')}</p>
                      )}
                    </>
                  )}

                  {!locked && (
                    <button
                      onClick={() => {
                        setSignOffName((prev) => prev || displayName(profile));
                        setFileTarget(activeEntry);
                      }}
                      className="btn-block"
                    >
                      <Lock className="w-5 h-5" />
                      <span>{t('Lưu kho & khóa nhật ký')}</span>
                    </button>
                  )}

                  {locked && canUnlockEntry(profile) && (
                    <button
                      onClick={(e) => unlockEntry(activeEntry, e)}
                      className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 rounded-card bg-card-alt text-ink border border-border-subtle font-bold text-sm hover:border-border-strong transition cursor-pointer"
                    >
                      <Unlock className="w-5 h-5" />
                      <span>{t('Mở khóa (ghi vào lịch sử)')}</span>
                    </button>
                  )}

                  {canDeleteEntry(activeEntry, profile, userId) && (
                    <button
                      type="button"
                      onClick={() => setEntryToDelete(activeEntry)}
                      className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 rounded-card bg-danger/12 text-danger border border-danger/40 hover:bg-danger hover:text-white font-bold text-sm transition cursor-pointer"
                    >
                      <Trash2 className="w-5 h-5" />
                      <span>{t('Xóa nhật ký này')}</span>
                    </button>
                  )}

                  {locked && !canUnlockEntry(profile) && (
                    <p className="text-xs text-ink-soft text-center">{t('Nhật ký đã lưu kho là bản ghi chính thức — chỉ quản trị viên mới sửa được.')}</p>
                  )}
                </div>

                {/* Change history: filed / unlocked / amended, newest first. */}
                {revisions.length > 0 && (
                  <div className="space-y-2">
                    <span className="label-micro flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" />{t('Lịch sử thay đổi')} ({revisions.length})
                    </span>
                    <ul className="space-y-1.5">
                      {revisions.map((r) => (
                        <li key={r.id} className="text-xs text-ink-soft p-2.5 rounded-[10px] bg-surface border border-border">
                          <span className="font-bold text-ink">
                            {r.action === 'filed'
                              ? t('Lưu kho')
                              : r.action === 'unlocked'
                                ? t('Mở khóa')
                                : r.action === 'amended'
                                  ? t('Sửa')
                                  : r.action}
                          </span>
                          {' · '}
                          {displayName(profiles[r.changed_by || ''])}
                          {' · '}
                          {new Date(r.created_at).toLocaleString(dateLocale())}
                          {r.note && <span className="block mt-0.5">{r.note}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                </>
                )}
              </div>
            </div>
          );
        })()}

      {/* Sign-off dialog — required to file/lock an entry */}
      {fileTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 scrim animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="signoff-dialog-title"
        >
          <div className="w-full max-w-sm bg-card border border-border rounded-[20px] p-5 space-y-4 shadow-2xl">
            <div className="space-y-1">
              <h3 id="signoff-dialog-title" className="text-base font-bold text-ink">{t('Xác nhận & Lưu kho')}</h3>
              <p className="text-sm text-ink-soft">{t('Ký xác nhận nội dung nhật ký đúng sự thật trước khi khóa lại. Sau khi lưu kho, chỉ quản trị viên mới mở khóa được.')}</p>
            </div>
            <div>
              <label htmlFor="diary-signoff" className="block text-sm font-bold text-ink mb-1">{t('Người ký xác nhận')}</label>
              <input
                id="diary-signoff"
                value={signOffName}
                onChange={(e) => setSignOffName(e.target.value)}
                className="field w-full px-3 py-2.5 text-sm font-bold"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <Button variant="secondary" onClick={() => setFileTarget(null)}>{t('Hủy')}</Button>
              <Button
                onClick={(e) => {
                  if (!signOffName.trim()) return;
                  fileEntry(fileTarget, signOffName.trim(), e);
                }}
                disabled={!signOffName.trim()}
                icon={<Lock className="w-4 h-4" />}
              >{t('Lưu kho & khóa')}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Converting a diary photo into a ledger row. Same two steps as the
          capture flow: read it, then let a person check the numbers. */}
      {invoiceCapture && (
        <ReceiptCaptureModal
          projectId={invoiceCapture.projectId}
          initialFile={invoiceCapture.file}
          title={t('Chuyển ảnh thành hóa đơn')}
          onClose={() => setInvoiceCapture(null)}
          onParsed={({ draft, ocr, imagePath }) => {
            setExpenseForm({ mode: 'review', projectId: invoiceCapture.projectId, initial: draft, ocr, imagePath });
            setInvoiceCapture(null);
          }}
          onManualEntry={() => {
            setExpenseForm({ mode: 'create', projectId: invoiceCapture.projectId });
            setInvoiceCapture(null);
          }}
        />
      )}

      {expenseForm && (
        <ExpenseFormModal
          mode={expenseForm.mode}
          projectId={expenseForm.projectId}
          initial={expenseForm.initial}
          ocr={expenseForm.ocr}
          imagePath={expenseForm.imagePath}
          onClose={() => setExpenseForm(null)}
          onSaved={() => {
            setExpenseForm(null);
            showToast(t('Đã thêm vào sổ chi phí.'), 'success');
          }}
        />
      )}

      {/* Photo lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 scrim animate-fade-in"
          onClick={() => setLightbox(null)}
        >
          <img src={lightbox} alt="" className="max-h-[85vh] rounded-[14px] border border-border" />
          <button
            onClick={() => setLightbox(null)}
            className="absolute top-4 right-4 icon-btn bg-card border border-border"
            aria-label={t('Đóng ảnh')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Delete confirmation */}
      {entryToDelete && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 scrim animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-entry-dialog-title"
        >
          <div className="w-full max-w-sm bg-card border border-border rounded-[20px] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-[12px] bg-danger/12 border border-danger/40 text-danger flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 id="delete-entry-dialog-title" className="text-base font-bold text-ink">{t('Xác nhận xóa nhật ký?')}</h3>
                <p className="text-sm text-ink-soft leading-relaxed">
                  {t('Nhật ký')}{' '}
                  <strong className="text-ink">{entryToDelete.entry_meta?.log_number || ''}</strong> {t('ghi lúc')}{' '}
                  <strong className="text-ink">
                    {new Date(entryToDelete.created_at).toLocaleString(dateLocale())}
                  </strong>{' '}
                  {t('cùng toàn bộ ảnh và ghi âm sẽ bị xóa vĩnh viễn.')}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <Button variant="secondary" onClick={() => setEntryToDelete(null)} disabled={isDeleting}>{t('Hủy')}</Button>
              <Button
                variant="danger"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                icon={isDeleting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              >
                {isDeleting ? t('Đang xóa...') : t('Xóa')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const FilterGroup: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <div className="text-[11px] font-bold uppercase tracking-wider text-ink-faint mb-1.5">{label}</div>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </div>
);

const CHIP_ON = {
  accent: 'bg-accent text-accent-ink border-accent',
  ink: 'bg-ink text-paper border-ink',
  warning: 'bg-warning text-paper border-warning'
} as const;

const Chip: React.FC<{
  active: boolean;
  tone: keyof typeof CHIP_ON;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}> = ({ active, tone, onClick, title, children }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-pressed={active}
    className={`px-3 py-2 rounded-full text-sm font-bold border transition cursor-pointer flex items-center gap-1.5 ${
      active ? CHIP_ON[tone] : 'bg-card text-ink-soft border-border-subtle hover:text-ink'
    }`}
  >
    {children}
  </button>
);

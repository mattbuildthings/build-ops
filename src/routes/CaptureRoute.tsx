import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Mic,
  Square,
  Play,
  Pause,
  Camera,
  Trash2,
  RefreshCw,
  Sparkles,
  ArrowLeft,
  Lock,
  FileText,
  Plus,
  MapPin,
  AlertTriangle,
  Save,
  Receipt,
  X,
  Image as ImageIcon,
  ChevronDown,
  PenLine,
  HelpCircle,
  Calendar,
  Users
} from 'lucide-react';
import { ExtractedData, Project, UserProfile } from '../lib/types';
import { createEntry, uploadMediaToSupabase } from '../lib/offlineStore';
import { ReceiptCaptureModal } from '../components/ReceiptCaptureModal';
import { downscaleImage, PHOTO_MAX_EDGE } from '../lib/imageScale';
import { canShareFiles, saveFilesToDevice } from '../lib/saveToDevice';

/** Keeps the siteop_ prefix to match the theme and language keys. */
const KEEP_ORIGINALS_KEY = 'siteop_keep_originals_v1';
import {
  ExpenseFormModal,
  type ExpenseDraft,
  type ExpenseFormMode
} from '../components/ExpenseFormModal';
import { addToOfflineQueue } from '../lib/offlineDb';
import { analyzeRecording, extractFromText, extractMeetingNotes } from '../lib/geminiFallback';
import { audioFilenameForMime, normalizeAudioMime } from '../lib/audioMime';
import { getNextLogNumber, canWrite, displayName, isAdmin } from '../lib/session';
import { formatClock } from '../lib/meetingNotesFormat';
import { Toast } from '../components/Toast';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ExtractionEditor, FlagQuestion } from '../components/ExtractionEditor';
import { MeetingNotesView } from '../components/MeetingNotesView';
import { MeetingRecorder } from '../components/MeetingRecorder';
import { t } from '../lib/i18n';

interface CaptureRouteProps {
  isOnline: boolean;
  activeProject: Project | null;
  profile: UserProfile | null;
  onEntrySaved: () => void;
  onGoToProjects: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const MAX_PHOTOS = 10;
/** Auto-stop ceiling (seconds) on regular site logs for non-admin users so pocket recordings don't burn API credits. */
const MAX_USER_LOG_SECONDS = 300;
const IDLE_MIC_BARS = [0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22];

const emptyExtraction = (): ExtractedData => ({
  category: 'Khác',
  materials: [],
  labor: [],
  summary_bullet: '',
  is_flagged: false
});

type Phase = 'capture' | 'review';

export const CaptureRoute: React.FC<CaptureRouteProps> = ({
  isOnline,
  activeProject,
  profile,
  onEntrySaved,
  onGoToProjects,
  onDirtyChange
}) => {
  const [phase, setPhase] = useState<Phase>('capture');
  const [captureMode, setCaptureMode] = useState<'log' | 'meeting'>('log');
  const [meetingDirty, setMeetingDirty] = useState(false);
  // Each phase starts at the top. The review screen opens from a button at the
  // bottom of a long capture form, and without this a phone lands mid-review,
  // past the flag question that has to be answered first.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [phase]);

  // Voice
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [canPause, setCanPause] = useState(false);
  const [micLevels, setMicLevels] = useState<number[]>(IDLE_MIC_BARS);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  /** Storage path of audioBlob once the AI step has uploaded it (reused on save). */
  const [uploadedVoicePath, setUploadedVoicePath] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  // Compact UI toggles so Record + Camera stay above the fold on mobile.
  const [contextExpanded, setContextExpanded] = useState(false);
  const [showTips, setShowTips] = useState(false);

  // Photos — a jobsite entry is rarely one picture.
  /**
   * `blob` is the downscaled copy that gets uploaded and rendered; `original`
   * is what the camera handed over, kept only so it can be saved back to the
   * phone's photo library before this entry is cleared. It is never uploaded.
   */
  /** Where a photo came from, which decides whether its original is already safe. */
  type PhotoSource = 'camera' | 'library';

  const [photos, setPhotos] = useState<
    Array<{ blob: Blob; url: string; original: File; source: PhotoSource }>
  >([]);

  /** Shots taken inside the app: the only originals that exist nowhere else. */
  const cameraShots = photos.filter((p) => p.source === 'camera');

  /**
   * Whether saving the entry also hands the in-app originals to the phone.
   *
   * On by default, because the alternative is losing them silently: saving
   * clears photos[] and the full-resolution file only ever existed in this
   * page. Remembered so anyone who finds the share sheet annoying turns it
   * off once rather than every day.
   */
  const [keepOriginals, setKeepOriginals] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(KEEP_ORIGINALS_KEY) !== 'off';
    } catch {
      return true;
    }
  });

  const toggleKeepOriginals = (next: boolean) => {
    setKeepOriginals(next);
    try {
      window.localStorage.setItem(KEEP_ORIGINALS_KEY, next ? 'on' : 'off');
    } catch {
      // Private mode or blocked storage. The preference just will not persist.
    }
  };

  // --- Invoice capture -----------------------------------------------------
  //
  // Ghi Nhận is "the place you record things", so recording an invoice starts
  // here too, not only from the Chi Phí tab. The type is chosen by WHICH
  // BUTTON is pressed, before the camera opens -- the app never has to guess
  // whether a photo is a receipt or a wall, and the person always knows.
  //
  // `convertingPhoto` is the safety net: a site photo that turns out to be an
  // invoice can be diverted without being re-taken. Without it a misfiled
  // receipt becomes a diary photo, never reaches the ledger, and nobody finds
  // out until the BVA does not add up.
  const [invoiceCapture, setInvoiceCapture] = useState<{ file?: Blob; title?: string } | null>(null);
  const [expenseForm, setExpenseForm] = useState<{
    mode: ExpenseFormMode;
    initial?: Partial<ExpenseDraft>;
    ocr?: { confidenceScore?: number; aiReasoning?: string; imageType?: string };
    imagePath?: string | null;
  } | null>(null);

  /** Pull a photo out of the diary entry and send it down the invoice path. */
  const convertPhotoToInvoice = (index: number) => {
    const target = photos[index];
    if (!target) return;
    removePhoto(index);
    setInvoiceCapture({ file: target.blob, title: t('Chuyển thành hóa đơn') });
  };

  // Log context
  const [workDate, setWorkDate] = useState<string>(() => new Date().toISOString().split('T')[0]);

  // Review state (the human-confirm step)
  const [transcript, setTranscript] = useState('');
  const [extraction, setExtraction] = useState<ExtractedData>(emptyExtraction());
  const [signOffName, setSignOffName] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [isReExtracting, setIsReExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info'; open: boolean }>({
    message: '',
    type: 'success',
    open: false
  });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);

  const readOnly = !canWrite(profile);
  const admin = isAdmin(profile);
  const hasUnsavedWork =
    isRecording || meetingDirty || Boolean(audioBlob) || photos.length > 0 || Boolean(transcript.trim());

  useEffect(() => {
    if (!admin && captureMode === 'meeting') {
      setCaptureMode('log');
    }
  }, [admin, captureMode]);

  // Warn before accidental refresh / tab close when a recording, photo, or note is unsaved.
  useEffect(() => {
    onDirtyChange?.(hasUnsavedWork);
  }, [hasUnsavedWork, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (!hasUnsavedWork) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedWork]);

  const stopMicMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicLevels(IDLE_MIC_BARS);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      stopMicMeter();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          /* ignore cleanup error */
        }
      }
    };
  }, [stopMicMeter]);

  const showToast = (message: string, type: 'success' | 'error' | 'info') =>
    setToast({ message, type, open: true });

  const formatTime = (seconds: number) => formatClock(seconds);

  // --- Recording -----------------------------------------------------------
  const startMicMeter = (stream: MediaStream) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const data = new Uint8Array(analyser.frequencyBinCount);
      let lastTick = 0;

      const tick = (now: number) => {
        rafRef.current = requestAnimationFrame(tick);
        if (now - lastTick < 65) return;
        lastTick = now;

        if (isPausedRef.current) {
          setMicLevels(IDLE_MIC_BARS);
          return;
        }

        analyser.getByteFrequencyData(data);
        const bars: number[] = [];
        for (let i = 0; i < 12; i++) {
          const bin = data[Math.min(data.length - 1, i + 1)] ?? 0;
          bars.push(Math.max(0.18, Math.min(1, bin / 180)));
        }
        setMicLevels(bars);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Browsers without Web Audio API simply keep static idle bars.
    }
  };

  const startRecording = async () => {
    try {
      setAnalyzeError(null);
      audioChunksRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      const preferredTypes = [
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/aac'
      ];
      const chosenType =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredTypes.find((type) => MediaRecorder.isTypeSupported(type))
          : undefined;

      // 32kbps is plenty for speech and keeps a several-minute memo to a
      // few MB. Browsers default to 128kbps+ for AAC, four times the size for
      // no gain in what the AI can hear -- and more to push up a site
      // connection. A browser that ignores the hint just records larger.
      const recorderOptions: MediaRecorderOptions = {
        audioBitsPerSecond: 32_000,
        ...(chosenType ? { mimeType: chosenType } : {})
      };
      const mediaRecorder = new MediaRecorder(stream, recorderOptions);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };

      mediaRecorder.onstop = () => {
        const actualMime =
          normalizeAudioMime(mediaRecorder.mimeType || chosenType) ||
          (mediaRecorder.mimeType || chosenType || 'audio/mp4').split(';')[0].trim();
        const finalBlob = new Blob(audioChunksRef.current, { type: actualMime });
        setAudioBlob(finalBlob);
        setUploadedVoicePath(null);
        setAudioUrl(URL.createObjectURL(finalBlob));
        stream.getTracks().forEach((track) => track.stop());
      };

      mediaRecorder.start(200);
      setIsRecording(true);
      setIsPaused(false);
      isPausedRef.current = false;
      setCanPause(typeof mediaRecorder.pause === 'function' && typeof mediaRecorder.resume === 'function');
      setRecordingTime(0);
      startMicMeter(stream);

      timerRef.current = window.setInterval(() => {
        if (!isPausedRef.current) {
          setRecordingTime((prev) => {
            const next = prev + 1;
            if (!admin && next >= MAX_USER_LOG_SECONDS) {
              if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                mediaRecorderRef.current.stop();
              }
              setIsRecording(false);
              setIsPaused(false);
              isPausedRef.current = false;
              if (timerRef.current) clearInterval(timerRef.current);
              stopMicMeter();
              showToast(t('Đã đạt giới hạn 5 phút cho mỗi bản ghi âm.'), 'info');
            }
            return next;
          });
        }
      }, 1000);
    } catch (err: any) {
      console.error('Microphone access error:', err);
      showToast(t('Vui lòng cấp quyền truy cập Micro trên Safari/Chrome.'), 'error');
    }
  };

  const togglePauseRecording = () => {
    const rec = mediaRecorderRef.current;
    if (!rec || !isRecording) return;
    try {
      if (rec.state === 'recording') {
        rec.pause();
        setIsPaused(true);
        isPausedRef.current = true;
      } else if (rec.state === 'paused') {
        rec.resume();
        setIsPaused(false);
        isPausedRef.current = false;
      }
    } catch {
      /* ignore if browser blocks pause */
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      setIsPaused(false);
      isPausedRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      stopMicMeter();
    }
  };

  const handleOpenTextNote = () => {
    if (!activeProject) {
      showToast(t('Vui lòng chọn công trình ở thanh trên cùng trước khi lưu nhật ký.'), 'info');
      return;
    }
    setSignOffName((prev) => prev || displayName(profile));
    setPhase('review');
  };

  const clearAudio = () => {
    setAudioBlob(null);
    setUploadedVoicePath(null);
    setAnalyzeError(null);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    setRecordingTime(0);
    setIsPlayingAudio(false);
  };

  const togglePlayAudio = () => {
    if (!audioPlayerRef.current || !audioUrl) return;
    if (isPlayingAudio) {
      audioPlayerRef.current.pause();
      setIsPlayingAudio(false);
    } else {
      audioPlayerRef.current.play();
      setIsPlayingAudio(true);
    }
  };

  // --- Photos --------------------------------------------------------------
  /**
   * Photos are downscaled here, before they go anywhere.
   *
   * A phone camera hands back a 3-6MB JPEG, and an entry takes ten. Kept raw
   * that is up to 60MB uploaded over a jobsite connection -- and, when the
   * capture happens offline, 60MB sitting in IndexedDB until there is signal.
   * Receipts were already downscaled; site photos were not.
   *
   * A failed downscale keeps the original rather than dropping the photo: a
   * large photo is a cost, a missing one is a lost record.
   */
  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>, source: PhotoSource) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      showToast(`${t('Tối đa')} ${MAX_PHOTOS} ${t('ảnh cho mỗi nhật ký.')}`, 'info');
      return;
    }

    const accepted = files.slice(0, room);
    const prepared = await Promise.all(
      accepted.map(async (f) => {
        try {
          const { blob } = await downscaleImage(f, PHOTO_MAX_EDGE, 0.85);
          return { blob, url: URL.createObjectURL(blob), original: f, source };
        } catch (err) {
          console.warn('Could not downscale a photo; keeping the original:', err);
          return { blob: f as Blob, url: URL.createObjectURL(f), original: f, source };
        }
      })
    );

    setPhotos((prev) => [...prev, ...prepared]);

    if (files.length > room) {
      showToast(`${t('Chỉ thêm được')} ${room} ${t('ảnh nữa (tối đa')} ${MAX_PHOTOS}).`, 'info');
    }
  };

  /**
   * Hand the in-app originals to the phone, BEFORE the entry is saved.
   *
   * Must be the first thing a save handler does, with nothing awaited before
   * it. navigator.share() requires transient user activation, and that is
   * consumed by the first await -- call it after `await getNextLogNumber()`
   * and the browser rejects it with NotAllowedError.
   *
   * Returns false when the originals did not make it, so the caller can say
   * so. Saving continues either way: the entry is the record, and blocking a
   * site diary on a share sheet would be worse than losing a photo.
   */
  const offerOriginalsBeforeSave = async (): Promise<boolean> => {
    if (!keepOriginals || cameraShots.length === 0) return true;
    try {
      const outcome = await saveFilesToDevice(cameraShots.map((p) => p.original));
      return outcome === 'shared' || outcome === 'downloaded';
    } catch (err) {
      console.warn('Could not hand originals to the device:', err);
      return false;
    }
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[index].url);
      return prev.filter((_, i) => i !== index);
    });
  };

  // --- Reset ---------------------------------------------------------------
  const resetAll = () => {
    clearAudio();
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([]);
    setTranscript('');
    setExtraction(emptyExtraction());
    setSignOffName('');
    setPhase('capture');
  };

  // --- Step: analyse then review ------------------------------------------
  const handleAnalyze = async () => {
    if (!audioBlob && photos.length === 0) {
      showToast(t('Vui lòng thu âm hoặc chọn ít nhất 1 ảnh trước khi tiếp tục.'), 'info');
      return;
    }

    if (!activeProject) {
      showToast(t('Vui lòng chọn công trình ở thanh trên cùng trước khi lưu nhật ký.'), 'info');
      return;
    }

    // No signal: queue the raw capture and review it when the entry syncs.
    if (!isOnline) {
      await saveOfflineDraft();
      return;
    }

    setSignOffName((prev) => prev || displayName(profile));

    if (!audioBlob) {
      // Photos only — nothing to transcribe, go straight to review.
      setTranscript('');
      setExtraction(emptyExtraction());
      setPhase('review');
      return;
    }

    setAnalyzeError(null);
    setIsAnalyzing(true);
    try {
      const result = await analyzeRecording(audioBlob);
      // Kept even on failure: the upload worked, so saving can reuse it.
      if (result.audioPath) setUploadedVoicePath(result.audioPath);

      if (result.error) throw new Error(result.error);

      setTranscript(result.text || '');
      setExtraction({ ...emptyExtraction(), ...(result.extracted_data || {}) });
      setPhase('review');
    } catch (err: any) {
      console.error('Analysis failed:', err);
      const message = err.message || t('Thử lại');
      setAnalyzeError(message);
      showToast(t('Lỗi khi xử lý ghi âm: ') + message, 'error');
    } finally {
      setIsAnalyzing(false);
    }
  };

  /** Re-run extraction after the user corrects the transcript. */
  const handleReExtract = async () => {
    if (!transcript.trim()) return;
    setIsReExtracting(true);
    try {
      const isMeeting = Boolean(extraction.meeting_notes);
      const result = isMeeting
        ? await extractMeetingNotes(transcript, {
            meetingTitle: extraction.meeting_notes?.title,
            durationMinutes: extraction.meeting_notes?.duration_minutes
          })
        : await extractFromText(transcript);
      if (result.error) throw new Error(result.error);
      // A flag the person already set is kept even if the AI would not raise
      // one; the AI can add a flag, never silently remove theirs.
      setExtraction((prev) => ({
        ...emptyExtraction(),
        ...(result.extracted_data || {}),
        ...(isMeeting && result.extracted_data?.meeting_notes
          ? {
              meeting_notes: {
                ...result.extracted_data.meeting_notes,
                duration_minutes: prev.meeting_notes?.duration_minutes,
                segment_count: prev.meeting_notes?.segment_count
              }
            }
          : {}),
        is_flagged: Boolean(prev.is_flagged || result.extracted_data?.is_flagged)
      }));
      showToast(
        result.extracted_data?.is_flagged
          ? t('AI đã phân tích và đề xuất gắn cờ Cần chú ý.')
          : t('AI đã phân tích nội dung.'),
        'success'
      );
    } catch (err: any) {
      showToast(t('Lỗi trích xuất lại: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setIsReExtracting(false);
    }
  };

  // --- Save ----------------------------------------------------------------
  // Queues the raw Blobs directly in IndexedDB -- no base64 round-trip, so
  // nothing is inflated and nothing is capped at localStorage's ~5MB.
  const saveOfflineDraft = async () => {
    const originalsKept = await offerOriginalsBeforeSave();
    setIsSaving(true);
    try {
      await addToOfflineQueue({
        voiceBlob: audioBlob ?? undefined,
        photoBlobs: photos.map((p) => p.blob),
        audioMimeType: audioBlob?.type,
        photoMimeType: photos[0]?.blob.type,
        projectId: activeProject?.id ?? null,
        workDate,
        weather: null
      });

      showToast(
        originalsKept
          ? t('Đã lưu vào máy — sẽ tự đồng bộ và chờ kiểm tra khi có mạng.')
          : t('Đã lưu vào máy — sẽ tự đồng bộ khi có mạng. Ảnh gốc chưa được lưu vào thư viện.'),
        'success'
      );
      resetAll();
      onEntrySaved();
    } catch (err: any) {
      showToast(err.message || t('Không lưu được vào bộ nhớ máy.'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async (fileAndLock: boolean) => {
    if (!activeProject) {
      showToast(t('Vui lòng chọn công trình trước khi lưu.'), 'info');
      return;
    }

    if (fileAndLock && !signOffName.trim()) {
      showToast(t('Vui lòng nhập tên người ký xác nhận trước khi lưu kho.'), 'info');
      return;
    }

    // Before anything is awaited: see offerOriginalsBeforeSave.
    const originalsKept = await offerOriginalsBeforeSave();

    setIsSaving(true);
    try {
      const logNumber = await getNextLogNumber(activeProject);

      // The AI step already uploaded this recording; reuse that copy rather
      // than uploading the same file a second time.
      let voiceUrl: string | null = uploadedVoicePath;
      if (audioBlob && !voiceUrl) {
        voiceUrl = await uploadMediaToSupabase(audioBlob, 'voice-memos', audioFilenameForMime(audioBlob.type));
      }

      const photoUrls: string[] = [];
      let unstoredPhotos = 0;
      for (const p of photos) {
        const stored = await uploadMediaToSupabase(p.blob, 'photos', 'photo.jpg');
        if (stored) photoUrls.push(stored);
        else unstoredPhotos += 1;
      }

      const result = await createEntry({
        voiceUrl,
        photoUrls,
        transcription: transcript.trim() || null,
        extractedData: extraction,
        projectId: activeProject.id,
        logNumber,
        workDate,
        weather: null,
        fileAndLock,
        reviewed: true,
        signedOffName: fileAndLock ? signOffName.trim() : null
      });

      if ('error' in result) throw new Error(result.error);

      const saved = fileAndLock
        ? `${t('Đã lưu kho & khóa nhật ký')} ${logNumber}. ${t('Bản ghi này không sửa được nữa.')}`
        : `${t('Đã lưu nháp')} ${logNumber}. ${t('Nhớ lưu kho khi hoàn tất.')}`;

      // A photo or recording that did not reach storage is said out loud. The
      // entry itself is the record and is saved either way, but finding out
      // later that an image is missing is worse than being told now.
      const missing: string[] = [];
      if (audioBlob && !voiceUrl) missing.push(t('file ghi âm'));
      if (unstoredPhotos > 0) missing.push(`${unstoredPhotos} ${t('ảnh')}`);

      if (missing.length > 0) {
        showToast(`${saved} ${t('Nhưng chưa tải lên được')} ${missing.join(t(' và '))} — ${t('kiểm tra kết nối.')}`, 'info');
      } else if (!originalsKept) {
        // They dismissed the share sheet. The entry is saved and photos[] is
        // about to be cleared, so the originals are gone -- say so plainly
        // rather than let it be discovered months later.
        showToast(`${saved} ${t('Ảnh gốc chưa được lưu vào máy.')}`, 'info');
      } else {
        showToast(saved, 'success');
      }

      resetAll();
      onEntrySaved();
    } catch (err: any) {
      console.error('Save error:', err);
      showToast(t('Lỗi khi lưu: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  if (readOnly) {
    return (
      <div className="w-full max-w-md mx-auto px-4 py-8 pb-28">
        <div className="card p-6 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-warning mx-auto" />
          <h2 className="text-base font-bold text-ink">{t('Tài khoản chỉ xem')}</h2>
          <p className="text-sm text-ink-soft">{t('Vai trò của bạn chỉ được xem nhật ký, không ghi nhận mới. Liên hệ quản trị viên nếu bạn cần quyền ghi.')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-md mx-auto px-5 pt-5 pb-28 space-y-4">
      <Toast
        message={toast.message}
        type={toast.type}
        isOpen={toast.open}
        onClose={() => setToast((prev) => ({ ...prev, open: false }))}
      />

      {/* ------------------------------ CAPTURE ------------------------------ */}
      {phase === 'capture' && (
        <>
          {/* The one decision that matters, made before the camera opens.
              Clean blue-outlined capsule switcher: Meeting (60-90+ min) is admin-only. */}
          <div className={`pill-switcher grid gap-1 ${admin ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <button
              type="button"
              onClick={() => {
                if (captureMode === 'meeting' && meetingDirty && !window.confirm(t('Đang có bản ghi cuộc họp chưa lưu. Chuyển sang Nhật ký sẽ xóa bản ghi hiện tại?'))) {
                  return;
                }
                setCaptureMode('log');
              }}
              className={`py-2 px-2 rounded-full flex items-center justify-center gap-1 text-xs sm:text-sm transition cursor-pointer ${
                captureMode === 'log'
                  ? 'pill-switcher-active font-bold'
                  : 'font-semibold text-ink-soft hover:text-ink'
              }`}
            >
              <Mic className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('Nhật ký')}</span>
            </button>
            {admin && (
              <button
                type="button"
                onClick={() => {
                  if (captureMode === 'log' && (isRecording || audioBlob) && !window.confirm(t('Đang có bản ghi âm nhật ký chưa lưu. Chuyển sang chế độ Họp?'))) {
                    return;
                  }
                  setCaptureMode('meeting');
                }}
                className={`py-2 px-2 rounded-full flex items-center justify-center gap-1 text-xs sm:text-sm transition cursor-pointer ${
                  captureMode === 'meeting'
                    ? 'pill-switcher-active font-bold'
                    : 'font-semibold text-ink-soft hover:text-ink'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('Họp')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => activeProject && setInvoiceCapture({})}
              disabled={!activeProject}
              className="py-2 px-2 rounded-full flex items-center justify-center gap-1 text-xs sm:text-sm font-semibold text-ink-soft hover:text-ink transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('Hóa đơn')}</span>
            </button>
          </div>

          {/* Compact 1-line Work Date bar (tap to expand and change date). */}
          {!activeProject ? (
            <div className="card p-4 space-y-3 border-warning/50">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-ink">{t('Chưa chọn công trình')}</p>
                  <p className="text-sm text-ink-soft">{t('Mỗi nhật ký phải thuộc về một công trình. Chọn ở thanh trên cùng, hoặc tạo công trình mới.')}</p>
                </div>
              </div>
              <button onClick={onGoToProjects} className="btn-block">
                <Plus className="w-5 h-5" />
                <span>{t('Tạo công trình')}</span>
              </button>
            </div>
          ) : (
            <div className="card overflow-hidden">
              <button
                type="button"
                onClick={() => setContextExpanded((v) => !v)}
                aria-expanded={contextExpanded}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-card-alt/60 transition cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0 text-xs font-semibold text-ink-soft">
                  <Calendar className="w-4 h-4 text-accent shrink-0" />
                  <span className="shrink-0">{t('Ngày thi công')}:</span>
                  <span className="text-ink font-bold truncate">
                    {workDate === new Date().toISOString().split('T')[0] ? t('Hôm nay') : workDate}
                  </span>
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-ink-faint shrink-0 transition-transform ${contextExpanded ? 'rotate-180' : ''}`}
                />
              </button>

              {contextExpanded && (
                <div className="px-3.5 pb-3.5 pt-2.5 border-t border-border space-y-2.5 bg-paper-soft">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="work-date" className="text-xs font-bold text-ink-soft shrink-0">{t('Ngày thi công')}</label>
                    <input
                      id="work-date"
                      type="date"
                      value={workDate}
                      max={new Date().toISOString().split('T')[0]}
                      onChange={(e) => setWorkDate(e.target.value)}
                      className="field px-3 py-1.5 text-sm font-bold"
                    />
                  </div>
                  <p className="text-xs text-ink-faint">{t('Ghi lúc 5 giờ chiều về việc sáng nay? Chọn đúng ngày việc đã xảy ra.')}</p>
                </div>
              )}
            </div>
          )}

          {admin && captureMode === 'meeting' ? (
            <MeetingRecorder
              activeProject={activeProject}
              isOnline={isOnline}
              onDirtyChange={setMeetingDirty}
              onToast={showToast}
              onComplete={({ transcript: meetingText, extraction: meetingExt, audioPath }) => {
                setTranscript(meetingText);
                setExtraction({ ...emptyExtraction(), ...meetingExt });
                setUploadedVoicePath(audioPath);
                setSignOffName((prev) => prev || displayName(profile));
                setMeetingDirty(false);
                setPhase('review');
              }}
            />
          ) : (
          <div className="card p-4 space-y-5">
            {/* STEP 1 — VOICE (above the fold on mobile) */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-bold text-ink min-w-0">
                  <span className="w-6 h-6 rounded-full bg-paper text-accent flex items-center justify-center text-xs font-bold border border-border-subtle shrink-0">
                    1
                  </span>
                  <span className="truncate">{t('Thu Âm Giọng Nói')}</span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!audioUrl && !isRecording && (
                    <button
                      type="button"
                      onClick={() => setShowTips((v) => !v)}
                      aria-expanded={showTips}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold text-ink-soft hover:text-accent bg-paper border border-border cursor-pointer transition"
                    >
                      <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('Mẹo đọc')}</span>
                    </button>
                  )}
                  <Badge tone={isRecording ? 'danger' : 'primary'} className="font-mono text-xs normal-case tracking-normal h-auto px-2 py-0.5">
                    {formatTime(recordingTime)}
                  </Badge>
                </div>
              </div>

              {/* Optional dictation script — tucked behind "Mẹo đọc" so the Record button stays above the fold. */}
              {showTips && !audioUrl && !isRecording && (
                <div className="p-3 rounded-[12px] bg-paper border border-border text-xs text-ink-soft space-y-1">
                  <p className="font-bold text-ink">{t('Nói theo thứ tự này:')}</p>
                  <p>{t('Hạng mục → số thợ và giờ công → việc đã xong → vật tư nhận → sự cố / chậm trễ.')}</p>
                </div>
              )}

              <div className="flex flex-col items-center justify-center py-2 space-y-3">
                {!isRecording ? (
                  <>
                    <button
                      type="button"
                      onClick={startRecording}
                      disabled={isAnalyzing || isSaving}
                      className="group relative w-24 h-24 rounded-full bg-cta hover:bg-cta-hover text-cta-ink shadow-md flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                      aria-label={t('Bắt đầu thu âm')}
                    >
                      <Mic className="w-10 h-10" />
                    </button>
                    {!audioUrl && (
                      <div className="text-center space-y-1">
                        <p className="text-sm font-semibold text-ink">{t('Chạm để thu âm nhật ký')}</p>
                        <button
                          type="button"
                          onClick={handleOpenTextNote}
                          disabled={!activeProject || isAnalyzing || isSaving}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed py-1"
                        >
                          <PenLine className="w-3.5 h-3.5" />
                          <span>{t('Hoặc gõ ghi chú trực tiếp')}</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={stopRecording}
                      className={`relative w-24 h-24 rounded-full bg-danger flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                        isPaused ? '' : 'active-pulse'
                      }`}
                      aria-label={t('Dừng thu âm')}
                    >
                      <div className="w-full h-full rounded-full flex flex-col items-center justify-center gap-1">
                        <Square className="w-8 h-8 text-white fill-white" />
                        <span className="text-[11px] font-black text-white tracking-wider">{t('DỪNG THU')}</span>
                      </div>
                    </button>

                    {/* Live mic input level meter so the user can tell immediately if the mic is live. */}
                    <div className="flex items-center justify-center gap-1 h-8" aria-hidden="true">
                      {micLevels.map((lvl, i) => (
                        <span
                          key={i}
                          className={`w-1.5 rounded-full transition-all duration-75 ${
                            isPaused ? 'bg-border-strong' : 'bg-accent'
                          }`}
                          style={{ height: `${Math.round(lvl * 30)}px` }}
                        />
                      ))}
                    </div>

                    <div className="flex items-center justify-center gap-2">
                      <span className="text-xs font-semibold text-ink-soft">
                        {isPaused ? t('Đang tạm dừng') : t('Đang thu âm…')}
                      </span>
                      {canPause && (
                        <button
                          type="button"
                          onClick={togglePauseRecording}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-paper border border-border-strong text-ink hover:bg-card-alt transition cursor-pointer"
                        >
                          {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          <span>{isPaused ? t('Tiếp tục') : t('Tạm dừng thu')}</span>
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              {audioUrl && !isRecording && (
                <div className="p-3 rounded-[14px] bg-paper border border-border flex items-center justify-between gap-3">
                  <button
                    onClick={togglePlayAudio}
                    className="w-11 h-11 rounded-[12px] bg-accent text-accent-ink flex items-center justify-center shrink-0 font-bold hover:bg-accent-hover transition cursor-pointer"
                    aria-label={isPlayingAudio ? t('Tạm dừng') : t('Nghe lại')}
                  >
                    {isPlayingAudio ? (
                      <Pause className="w-5 h-5 fill-current" />
                    ) : (
                      <Play className="w-5 h-5 ml-0.5 fill-current" />
                    )}
                  </button>
                  <div className="flex-1 text-left">
                    <p className="text-sm font-bold text-ink">{t('Bản ghi sẵn sàng')}</p>
                    <p className="text-xs text-ink-soft">{t('Thời lượng')}: {formatTime(recordingTime)}</p>
                  </div>
                  <button onClick={clearAudio} className="icon-btn hover:text-danger" title={t('Xóa ghi âm')}>
                    <Trash2 className="w-5 h-5" />
                  </button>
                  <audio
                    ref={audioPlayerRef}
                    src={audioUrl}
                    onEnded={() => setIsPlayingAudio(false)}
                    className="hidden"
                  />
                </div>
              )}
            </div>

            {/* STEP 2 — PHOTOS */}
            <div className="space-y-3 pt-3 border-t border-border">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm font-bold text-ink">
                  <span className="w-6 h-6 rounded-full bg-paper text-accent flex items-center justify-center text-xs font-bold border border-border-subtle">
                    2
                  </span>
                  {t('Ảnh Hiện Trường')}
                </span>
                <Badge
                  tone={photos.length >= MAX_PHOTOS ? 'warning' : 'neutral'}
                  className="!h-auto !px-2.5 !py-1 !normal-case !tracking-normal"
                >
                  {photos.length}/{MAX_PHOTOS} {t('ảnh')}
                </Badge>
              </div>

              {photos.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {photos.map((p, idx) => (
                    <div key={p.url} className="relative rounded-[12px] overflow-hidden border border-border">
                      <img src={p.url} alt={`${t('Ảnh')} ${idx + 1}`} className="w-full h-24 object-cover" />
                      {idx === 0 && (
                        <span className="absolute bottom-1 left-1 pill px-1.5 py-0 bg-accent text-accent-ink text-xs">{t('Ảnh bìa')}</span>
                      )}
                      <button
                        onClick={() => removePhoto(idx)}
                        className="absolute top-1 right-1 w-8 h-8 rounded-[8px] bg-paper/90 border border-border text-danger flex items-center justify-center hover:bg-danger hover:text-white transition cursor-pointer"
                        aria-label={`${t('Xóa ảnh')} ${idx + 1}`}
                      >
                        <X className="w-4 h-4" />
                      </button>
                      {/* Safety net. Catches a misfiled receipt while the
                          person is still looking at it, rather than letting
                          it become a diary photo that never reaches the
                          ledger. */}
                      <button
                        onClick={() => convertPhotoToInvoice(idx)}
                        className="absolute top-1 left-1 w-8 h-8 rounded-[8px] bg-paper/90 border border-border text-cta flex items-center justify-center hover:bg-cta hover:text-cta-ink transition cursor-pointer"
                        aria-label={`${t('Ảnh')} ${idx + 1} ${t('là hóa đơn')}`}
                        title={t('Đây là hóa đơn')}
                      >
                        <Receipt className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* TWO buttons, not one picker, for two independent reasons.
                  1. On Android 14/15 with recent Chrome, a plain
                     accept="image/*" input may offer NO camera option at all
                     (crbug 40937303) -- only file selection. A dedicated
                     `capture` input is the only way to guarantee the camera.
                  2. The two paths differ in what happens to the original.
                     "Thư viện" photos are already in the phone's photo
                     library, backed up by iCloud or Google Photos. "Chụp
                     ảnh" hands the original to this page and nowhere else,
                     which is what the save-to-phone button below is for.
                  Making the choice explicit means nobody has to know that. */}
              {photos.length < MAX_PHOTOS ? (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      disabled={isAnalyzing || isSaving}
                      className="h-20 rounded-[14px] border border-border-subtle hover:border-accent bg-paper hover:bg-card-alt/50 flex flex-col items-center justify-center gap-1 transition cursor-pointer disabled:opacity-50"
                    >
                      <Camera className="w-5 h-5 text-accent" />
                      <span className="text-sm text-ink font-bold">{t('Chụp ảnh')}</span>
                      <span className="text-xs text-ink-faint">{t('Mở camera')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => libraryInputRef.current?.click()}
                      disabled={isAnalyzing || isSaving}
                      className="h-20 rounded-[14px] border border-border-subtle hover:border-accent bg-paper hover:bg-card-alt/50 flex flex-col items-center justify-center gap-1 transition cursor-pointer disabled:opacity-50"
                    >
                      <ImageIcon className="w-5 h-5 text-accent" />
                      <span className="text-sm text-ink font-bold">{t('Thư viện')}</span>
                      <span className="text-xs text-ink-faint">{t('Chọn nhiều ảnh')}</span>
                    </button>
                  </div>
                  <p className="text-xs text-ink-faint text-center">
                    {t('Còn thêm được')} {MAX_PHOTOS - photos.length} {t('ảnh.')}{' '}
                    {t('Chụp bằng ứng dụng Camera của máy rồi chọn “Thư viện” thì ảnh gốc luôn được giữ trong máy.')}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-ink-soft text-center">
                  {t('Đã đạt tối đa')} {MAX_PHOTOS} {t('ảnh cho nhật ký này.')}
                </p>
              )}

              {/* Only the downscaled copy is uploaded, so without this the
                  full-resolution original is lost when the entry is saved. */}
              {/* Not a button you have to remember. Saving the entry clears
                  photos[] and the full-resolution file only ever existed in
                  this page, so the hand-off happens as part of saving and
                  this just says so. */}
              {cameraShots.length > 0 && (
                <label className="flex items-start gap-2.5 p-3 rounded-card bg-card-alt border border-border cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepOriginals}
                    onChange={(e) => toggleKeepOriginals(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-accent shrink-0 cursor-pointer"
                  />
                  <span className="text-xs text-ink-soft leading-relaxed">
                    <strong className="text-ink">
                      {t('Lưu')} {cameraShots.length} {t('ảnh gốc vào máy khi lưu nhật ký')}
                    </strong>
                    <span className="block text-ink-faint mt-0.5">
                      {t('Nhật ký chỉ giữ ảnh đã nén')} ({PHOTO_MAX_EDGE}px) {t('để tiết kiệm dung lượng.')}
                      {canShareFiles(cameraShots.map((p) => p.original))
                        ? t(' Khi lưu, chọn “Lưu ảnh” trong bảng chia sẻ của máy.')
                        : t(' Ảnh gốc sẽ được tải về máy khi lưu.')}
                    </span>
                  </span>
                </label>
              )}

              {/* `capture` guarantees the camera opens. It takes one shot
                  per tap, so `multiple` is pointless here. */}
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => handlePhotoSelect(e, 'camera')}
                className="hidden"
              />
              {/* No `capture`, so this reaches the photo library, and
                  `multiple` works. */}
              <input
                ref={libraryInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => handlePhotoSelect(e, 'library')}
                className="hidden"
              />
            </div>

            {/* STEP 3 — REVIEW */}
            <div className="space-y-2 pt-2 border-t border-border">
              <div className="flex items-center gap-2 text-sm font-bold text-ink mb-1">
                <span className="w-6 h-6 rounded-full bg-accent text-accent-ink flex items-center justify-center text-xs font-bold">
                  3
                </span>{t('Kiểm Tra & Lưu')}</div>

              <button
                type="button"
                onClick={handleAnalyze}
                disabled={isAnalyzing || isSaving || (!audioBlob && photos.length === 0) || !activeProject}
                className="btn-block"
              >
                {isAnalyzing || isSaving ? (
                  <>
                    <RefreshCw className="w-5 h-5 animate-spin" />
                    <span>{isAnalyzing ? t('Đang nghe & trích xuất...') : t('Đang lưu...')}</span>
                  </>
                ) : isOnline ? (
                  <>
                    <Sparkles className="w-5 h-5" />
                    <span>{t('Xử lý AI & Kiểm tra')}</span>
                  </>
                ) : (
                  <>
                    <Save className="w-5 h-5" />
                    <span>{t('Lưu vào máy (offline)')}</span>
                  </>
                )}
              </button>

              {analyzeError && (
                <div
                  role="alert"
                  className="p-3 rounded-[12px] bg-danger/10 border border-danger/40 text-sm space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-1">
                        <p className="font-bold text-danger">{t('Không xử lý được ghi âm')}</p>
                        <p className="text-xs text-ink break-words select-all font-mono leading-relaxed">
                          {analyzeError}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAnalyzeError(null)}
                      className="text-ink-soft hover:text-ink p-0.5 shrink-0 cursor-pointer"
                      aria-label={t('Đóng')}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleAnalyze}
                      disabled={isAnalyzing}
                      className="px-3 py-1.5 rounded-[8px] bg-danger text-white text-xs font-bold hover:bg-danger-hover transition cursor-pointer disabled:opacity-50"
                    >
                      {t('Thử lại')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAnalyzeError(null);
                        setTranscript('');
                        setExtraction(emptyExtraction());
                        setPhase('review');
                      }}
                      className="px-3 py-1.5 rounded-[8px] bg-card border border-border text-ink text-xs font-bold hover:border-border-strong transition cursor-pointer"
                    >
                      {t('Nhập tay (bỏ qua AI)')}
                    </button>
                  </div>
                </div>
              )}

              <p className="text-xs text-ink-soft text-center">
                {isOnline
                  ? t('Bạn sẽ được xem và sửa nội dung AI trích xuất trước khi nhật ký được lưu.')
                  : t('Không có mạng — nhật ký lưu trên máy và sẽ được xử lý khi kết nối lại.')}
              </p>
            </div>
          </div>
          )}
        </>
      )}

      {/* ------------------------------ REVIEW ------------------------------- */}
      {phase === 'review' && (
        <>
          <div className="flex items-center gap-2">
            <button onClick={() => setPhase('capture')} className="icon-btn border border-border" aria-label={t('Quay lại')}>
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-ink tracking-tight">{t('Kiểm Tra Trước Khi Lưu')}</h2>
              <p className="text-sm text-ink-soft truncate">{t('Sửa những gì AI nghe sai — bản lưu kho không sửa lại được.')}</p>
            </div>
          </div>

          {/* The one question that decides whether this reaches someone's
              to-do list. First on the screen, answered explicitly. */}
          <FlagQuestion
            flagged={Boolean(extraction.is_flagged)}
            onChange={(flagged) => setExtraction((p) => ({ ...p, is_flagged: flagged }))}
          />

          {/* Context summary */}
          <div className="card-alt p-3 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-bold text-ink">
              <MapPin className="w-4 h-4 text-accent shrink-0" />
              <span className="truncate">
                {activeProject?.code ? `${activeProject.code} · ` : ''}
                {activeProject?.name}
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm text-ink-soft">
              <FileText className="w-4 h-4 shrink-0" />
              <span>{t('Ngày thi công')}: {workDate}</span>
            </div>
          </div>

          {/* Editable Meeting Minutes card when reviewing a meeting recording */}
          {extraction.meeting_notes && (
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                  <Users className="w-4 h-4 text-accent" />
                  <span>{t('Biên bản cuộc họp')}</span>
                </h3>
              </div>
              <MeetingNotesView
                notes={extraction.meeting_notes}
                summary={extraction.summary_bullet}
                projectName={activeProject?.name}
                workDate={workDate}
                editable
                onChange={(nextNotes) =>
                  setExtraction((prev) => ({ ...prev, meeting_notes: nextNotes }))
                }
              />
            </div>
          )}

          {/* Transcript */}
          <div className="card p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <h3 className="text-sm font-bold text-ink">
                {extraction.meeting_notes
                  ? t('Toàn văn cuộc họp')
                  : audioBlob
                    ? t('Văn bản ghi âm')
                    : t('Nội dung nhật ký')}
              </h3>
              <Button
                variant={audioBlob || extraction.meeting_notes ? 'secondary' : 'primary'}
                size="sm"
                onClick={handleReExtract}
                disabled={isReExtracting || !transcript.trim()}
                className="shrink-0"
                icon={
                  audioBlob || extraction.meeting_notes ? (
                    <RefreshCw className={`w-4 h-4 ${isReExtracting ? 'animate-spin' : ''}`} />
                  ) : (
                    <Sparkles className={`w-4 h-4 ${isReExtracting ? 'animate-pulse' : ''}`} />
                  )
                }
              >{isReExtracting ? t('Đang phân tích…') : audioBlob || extraction.meeting_notes ? t('Trích xuất lại') : t('AI phân tích')}</Button>
            </div>
            <textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={6}
              placeholder={t('Không có ghi âm — bạn có thể gõ nội dung nhật ký ở đây.')}
              className="field w-full px-3 py-2.5 text-sm leading-relaxed resize-y"
            />
            <p className="text-xs text-ink-soft">
              {audioBlob
                ? t('Sửa tên vật tư, số lượng hoặc tên thợ nếu AI nghe nhầm, rồi bấm "Trích xuất lại".')
                : t('Gõ nội dung rồi bấm "AI phân tích": AI sẽ điền hạng mục, vật tư, nhân công và đề xuất gắn cờ nếu có vấn đề.')}
            </p>
          </div>

          {/* Structured extraction — editable */}
          <div className="card p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-accent" />{t('AI đề xuất — bạn xác nhận')}</h3>
            </div>

            <ExtractionEditor value={extraction} onChange={setExtraction} hideFlag />
          </div>

          {/* Sign-off — a deliberate act, not just whoever happened to be
              logged in. Only required when filing (locking); a draft can
              still be handed off to someone else to review and sign later. */}
          <div className="card p-4 space-y-2">
            <label htmlFor="signoff" className="block text-sm font-bold text-ink">{t('Người ký xác nhận')}</label>
            <input
              id="signoff"
              value={signOffName}
              onChange={(e) => setSignOffName(e.target.value)}
              placeholder={t('Họ tên người xác nhận')}
              className="field w-full px-3 py-2.5 text-sm font-bold"
            />
            <p className="text-xs text-ink-soft">{t('Tên này được ghi lại cùng thời gian khi lưu kho, xác nhận nội dung nhật ký là đúng sự thật.')}</p>
          </div>

          {/* Save actions */}
          <div className="space-y-2">
            <button onClick={() => handleSave(true)} disabled={isSaving} className="btn-block">
              {isSaving ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Lock className="w-5 h-5" />}
              <span>{isSaving ? t('Đang lưu...') : t('Xác nhận, Lưu Kho & Khóa')}</span>
            </button>

            <button
              onClick={() => handleSave(false)}
              disabled={isSaving}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 py-3 rounded-card bg-card-alt text-ink border border-border-subtle font-bold text-sm hover:border-border-strong transition cursor-pointer disabled:opacity-50"
            >
              <Save className="w-5 h-5" />
              <span>{t('Lưu nháp (còn sửa được)')}</span>
            </button>

            <p className="text-xs text-ink-soft text-center px-2">{t('Lưu kho sẽ khóa nhật ký lại: giữ nguyên nội dung, thời gian và người ghi. Chỉ quản trị viên mở khóa được.')}</p>
          </div>
        </>
      )}

      {/* Invoice path, reachable from this screen as well as from Chi Phí. */}
      {invoiceCapture && activeProject && (
        <ReceiptCaptureModal
          projectId={activeProject.id}
          initialFile={invoiceCapture.file}
          title={invoiceCapture.title}
          onClose={() => setInvoiceCapture(null)}
          onParsed={({ draft, ocr, imagePath }) => {
            setInvoiceCapture(null);
            setExpenseForm({ mode: 'review', initial: draft, ocr, imagePath });
          }}
          onManualEntry={() => {
            setInvoiceCapture(null);
            setExpenseForm({ mode: 'create' });
          }}
        />
      )}

      {expenseForm && activeProject && (
        <ExpenseFormModal
          mode={expenseForm.mode}
          projectId={activeProject.id}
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
    </div>
  );
};

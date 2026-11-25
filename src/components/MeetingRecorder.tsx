import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2
} from 'lucide-react';
import type { ExtractedData, Project } from '../lib/types';
import { normalizeAudioMime } from '../lib/audioMime';
import { extractMeetingNotes, transcribeAudioChunk } from '../lib/geminiFallback';
import { formatClock, stitchMeetingSegments } from '../lib/meetingNotesFormat';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { t } from '../lib/i18n';

/**
 * Rolling 5-minute segment duration (in seconds).
 *
 * At 32kbps, each 5-minute segment is ~1.2 MB and transcribes in ~8-15 seconds
 * well within Vercel's 60s maxDuration and Gemini's 4,096-token output cap.
 * Rotating MediaRecorder every 5 minutes keeps the MediaStream open while
 * ensuring every chunk has a valid WebM/MP4 container header and is already
 * transcribed before a 60-90 minute meeting ends.
 */
const SEGMENT_SECONDS = 300;
const IDLE_MIC_BARS = [0.22, 0.34, 0.5, 0.3, 0.6, 0.42, 0.55, 0.32, 0.46, 0.28, 0.36, 0.22];

interface MeetingSegment {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  blob: Blob;
  status: 'queued' | 'transcribing' | 'done' | 'error';
  text: string;
  audioPath: string | null;
  error?: string;
}

interface MeetingRecorderProps {
  activeProject: Project | null;
  isOnline: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onComplete: (result: {
    transcript: string;
    extraction: ExtractedData;
    audioPath: string | null;
    durationSeconds: number;
  }) => void;
  onToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

export const MeetingRecorder: React.FC<MeetingRecorderProps> = ({
  activeProject,
  isOnline,
  onDirtyChange,
  onComplete,
  onToast
}) => {
  const [meetingTitle, setMeetingTitle] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [canPause, setCanPause] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [micLevels, setMicLevels] = useState<number[]>(IDLE_MIC_BARS);
  const [segments, setSegments] = useState<MeetingSegment[]>([]);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [showLiveTranscript, setShowLiveTranscript] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chosenMimeRef = useRef<string | undefined>(undefined);
  const currentChunksRef = useRef<Blob[]>([]);
  const segmentStartSecRef = useRef(0);
  const segmentElapsedRef = useRef(0);
  const elapsedRef = useRef(0);
  const segmentCounterRef = useRef(0);
  const isRecordingRef = useRef(false);
  const isPausedRef = useRef(false);
  const rotatingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<any>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  // Serializes background chunk transcriptions so we never trip free-tier RPM limits.
  const transcribeChainRef = useRef<Promise<void>>(Promise.resolve());
  const segmentsRef = useRef<MeetingSegment[]>([]);
  segmentsRef.current = segments;

  useEffect(() => {
    const dirty = isRecording || segments.length > 0;
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [isRecording, segments.length, onDirtyChange]);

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

  const startMicMeter = useCallback((stream: MediaStream) => {
    stopMicMeter();
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx: AudioContext = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        rafRef.current = requestAnimationFrame(tick);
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
      /* ignore if Web Audio unavailable */
    }
  }, [stopMicMeter]);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      try {
        void wakeLockRef.current.release();
      } catch {
        /* ignore */
      }
      wakeLockRef.current = null;
    }
    setWakeLockActive(false);
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      const wl = (navigator as any).wakeLock;
      if (!wl || typeof wl.request !== 'function') return;
      const sentinel = await wl.request('screen');
      wakeLockRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener?.('release', () => {
        setWakeLockActive(false);
      });
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  // Re-acquire wake lock if user temporarily switched apps during a long meeting.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isRecordingRef.current && !wakeLockRef.current) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [acquireWakeLock]);

  // Clean up mic, timers, and wake lock on unmount.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      stopMicMeter();
      releaseWakeLock();
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        /* ignore */
      }
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, [stopMicMeter, releaseWakeLock]);

  const enqueueTranscription = useCallback((seg: MeetingSegment) => {
    transcribeChainRef.current = transcribeChainRef.current.then(async () => {
      setSegments((prev) =>
        prev.map((s) => (s.id === seg.id ? { ...s, status: 'transcribing', error: undefined } : s))
      );
      try {
        const res = await transcribeAudioChunk(seg.blob, { meeting: true });
        setSegments((prev) =>
          prev.map((s) =>
            s.id === seg.id
              ? { ...s, status: 'done', text: res.text, audioPath: res.audioPath, error: undefined }
              : s
          )
        );
      } catch (err: any) {
        setSegments((prev) =>
          prev.map((s) =>
            s.id === seg.id
              ? { ...s, status: 'error', error: err?.message || t('Lỗi không xác định') }
              : s
          )
        );
      }
    });
  }, []);

  const spawnSegmentRecorder = useCallback(
    (stream: MediaStream) => {
      currentChunksRef.current = [];
      segmentStartSecRef.current = elapsedRef.current;
      segmentElapsedRef.current = 0;

      const options: MediaRecorderOptions = {
        audioBitsPerSecond: 32_000,
        ...(chosenMimeRef.current ? { mimeType: chosenMimeRef.current } : {})
      };
      const rec = new MediaRecorder(stream, options);
      recorderRef.current = rec;
      setCanPause(typeof rec.pause === 'function' && typeof rec.resume === 'function');

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) currentChunksRef.current.push(ev.data);
      };

      rec.onstop = () => {
        const chunks = currentChunksRef.current;
        currentChunksRef.current = [];
        const actualMime =
          normalizeAudioMime(rec.mimeType || chosenMimeRef.current) ||
          (rec.mimeType || chosenMimeRef.current || 'audio/mp4').split(';')[0].trim();

        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: actualMime });
          if (blob.size > 0) {
            segmentCounterRef.current += 1;
            const seg: MeetingSegment = {
              id: `seg-${Date.now()}-${segmentCounterRef.current}`,
              index: segmentCounterRef.current,
              startSec: segmentStartSecRef.current,
              endSec: Math.max(segmentStartSecRef.current + 1, elapsedRef.current),
              blob,
              status: navigator.onLine ? 'queued' : 'error',
              text: '',
              audioPath: null,
              error: navigator.onLine ? undefined : t('Chưa có mạng — bấm Thử lại khi có mạng.')
            };
            setSegments((prev) => [...prev, seg]);
            if (navigator.onLine) {
              enqueueTranscription(seg);
            }
          }
        }

        if (rotatingRef.current && isRecordingRef.current && streamRef.current) {
          rotatingRef.current = false;
          spawnSegmentRecorder(streamRef.current);
        }
      };

      rec.start(1000);
    },
    [enqueueTranscription]
  );

  const startMeeting = async () => {
    if (!activeProject) {
      onToast(t('Vui lòng chọn công trình ở thanh trên cùng trước khi lưu nhật ký.'), 'info');
      return;
    }
    try {
      setSummaryError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = [
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/aac'
      ];
      chosenMimeRef.current =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredTypes.find((type) => MediaRecorder.isTypeSupported(type))
          : undefined;

      isRecordingRef.current = true;
      isPausedRef.current = false;
      rotatingRef.current = false;
      setIsRecording(true);
      setIsPaused(false);

      spawnSegmentRecorder(stream);
      startMicMeter(stream);
      void acquireWakeLock();

      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = window.setInterval(() => {
        if (isPausedRef.current) return;
        elapsedRef.current += 1;
        segmentElapsedRef.current += 1;
        setElapsedSec(elapsedRef.current);

        // Rotate smoothly every 5 minutes so each segment stays ~1.2 MB and
        // transcribes in the background during 60-90 minute meetings.
        if (
          segmentElapsedRef.current >= SEGMENT_SECONDS &&
          recorderRef.current &&
          recorderRef.current.state === 'recording' &&
          !rotatingRef.current
        ) {
          rotatingRef.current = true;
          recorderRef.current.stop();
        }
      }, 1000);
    } catch (err: any) {
      console.error('Meeting microphone access error:', err);
      onToast(t('Vui lòng cấp quyền truy cập Micro trên Safari/Chrome.'), 'error');
    }
  };

  const togglePause = () => {
    const rec = recorderRef.current;
    if (!rec || !isRecording) return;
    try {
      if (rec.state === 'recording') {
        rec.pause();
        isPausedRef.current = true;
        setIsPaused(true);
      } else if (rec.state === 'paused') {
        rec.resume();
        isPausedRef.current = false;
        setIsPaused(false);
      }
    } catch {
      /* ignore */
    }
  };

  const stopMeeting = (): Promise<void> => {
    return new Promise((resolve) => {
      if (!isRecordingRef.current) {
        resolve();
        return;
      }
      isRecordingRef.current = false;
      isPausedRef.current = false;
      rotatingRef.current = false;
      setIsRecording(false);
      setIsPaused(false);

      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      stopMicMeter();
      releaseWakeLock();

      const rec = recorderRef.current;
      const cleanupStream = () => {
        streamRef.current?.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
        recorderRef.current = null;
      };

      if (rec && rec.state !== 'inactive') {
        const prevOnStop = rec.onstop;
        rec.onstop = (ev) => {
          prevOnStop?.call(rec, ev);
          cleanupStream();
          // Give React state + transcribeChain a tick to enqueue the final segment.
          setTimeout(resolve, 50);
        };
        rec.stop();
      } else {
        cleanupStream();
        resolve();
      }
    });
  };

  const handleRetrySegment = (seg: MeetingSegment) => {
    if (!navigator.onLine) {
      onToast(t('Không có kết nối mạng.'), 'error');
      return;
    }
    enqueueTranscription(seg);
  };

  const handleClearMeeting = () => {
    if (segments.length > 0 && !window.confirm(t('Xóa toàn bộ các đoạn ghi âm cuộc họp này?'))) {
      return;
    }
    void stopMeeting();
    setSegments([]);
    setElapsedSec(0);
    elapsedRef.current = 0;
    segmentCounterRef.current = 0;
    setSummaryError(null);
  };

  const handleGenerateMinutes = async () => {
    if (!activeProject) {
      onToast(t('Vui lòng chọn công trình trước khi lưu.'), 'info');
      return;
    }
    if (!navigator.onLine) {
      onToast(t('Cần kết nối mạng để AI tổng hợp biên bản họp.'), 'error');
      return;
    }

    setIsSummarizing(true);
    setSummaryError(null);

    try {
      if (isRecordingRef.current) {
        await stopMeeting();
      }
      // Wait for every queued/running 5-minute segment transcription to finish.
      await transcribeChainRef.current;

      const latest = segmentsRef.current;
      const failed = latest.filter((s) => s.status === 'error');
      const stitched = stitchMeetingSegments(
        latest.filter((s) => s.status === 'done').map((s) => ({ startSec: s.startSec, text: s.text }))
      );

      if (!stitched.trim()) {
        throw new Error(
          failed.length > 0
            ? t('Chưa có đoạn nào chép lời thành công. Hãy bấm "Thử lại" ở đoạn bị lỗi.')
            : t('AI không nghe được nội dung nào trong cuộc họp.')
        );
      }

      const durationMinutes = Math.max(1, Math.round(elapsedRef.current / 60));
      const res = await extractMeetingNotes(stitched, {
        meetingTitle: meetingTitle.trim() || undefined,
        durationMinutes
      });

      if (res.error || !res.extracted_data) {
        throw new Error(res.error || t('Không tổng hợp được biên bản cuộc họp.'));
      }

      const extracted: ExtractedData = {
        ...res.extracted_data,
        meeting_notes: {
          ...(res.extracted_data.meeting_notes || {}),
          title: res.extracted_data.meeting_notes?.title || meetingTitle.trim() || t('Biên bản cuộc họp'),
          duration_minutes: durationMinutes,
          segment_count: latest.length
        }
      };

      const firstAudioPath = latest.find((s) => s.audioPath)?.audioPath ?? null;
      if (failed.length > 0) {
        onToast(`${t('Lưu ý: có')} ${failed.length} ${t('đoạn chưa chép lời được; biên bản được tạo từ các đoạn còn lại.')}`, 'info');
      }

      onComplete({
        transcript: stitched,
        extraction: extracted,
        audioPath: firstAudioPath,
        durationSeconds: elapsedRef.current
      });
    } catch (err: any) {
      setSummaryError(err?.message || t('Không tổng hợp được biên bản cuộc họp.'));
    } finally {
      setIsSummarizing(false);
    }
  };

  const doneCount = segments.filter((s) => s.status === 'done').length;
  const activeCount = segments.filter((s) => s.status === 'queued' || s.status === 'transcribing').length;
  const errorCount = segments.filter((s) => s.status === 'error').length;
  const stitchedPreview = stitchMeetingSegments(
    segments.filter((s) => s.status === 'done').map((s) => ({ startSec: s.startSec, text: s.text }))
  );

  return (
    <div className="card p-4 space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="meeting-title" className="block text-xs font-bold text-ink-soft">
          {t('Tiêu đề cuộc họp (tùy chọn)')}
        </label>
        <input
          id="meeting-title"
          type="text"
          value={meetingTitle}
          onChange={(e) => setMeetingTitle(e.target.value)}
          disabled={isSummarizing}
          placeholder={t('VD: Họp giao ban tuần 6 với chủ đầu tư')}
          className="field w-full px-3 py-2 text-sm"
        />
      </div>

      {/* Status & timer bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge tone={isRecording ? 'danger' : 'primary'} className="font-mono text-xs !h-auto !px-2.5 !py-1 !normal-case">
            {formatClock(elapsedSec)}
          </Badge>
          <span className="text-xs text-ink-soft">
            {t('Hỗ trợ họp 60–90+ phút')}
          </span>
        </div>
        {wakeLockActive && (
          <Badge tone="success" className="gap-1 !h-auto !px-2 !py-0.5 !normal-case !tracking-normal">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t('Giữ màn hình sáng')}</span>
          </Badge>
        )}
      </div>

      {/* Record / Stop hero */}
      <div className="flex flex-col items-center justify-center py-2 space-y-3">
        {!isRecording ? (
          <>
            <button
              type="button"
              onClick={startMeeting}
              disabled={!activeProject || isSummarizing}
              className="group relative w-24 h-24 rounded-full bg-cta hover:bg-cta-hover text-cta-ink shadow-md flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
              aria-label={t('Bắt đầu ghi âm cuộc họp')}
            >
              <Mic className="w-10 h-10" />
            </button>
            <div className="text-center space-y-0.5">
              <p className="text-sm font-semibold text-ink">
                {segments.length > 0 ? t('Chạm để ghi tiếp cuộc họp') : t('Chạm để ghi âm cuộc họp')}
              </p>
              <p className="text-xs text-ink-faint">
                {t('Tự động chia đoạn và chép lời ngầm mỗi 5 phút — không bị ngắt giờ.')}
              </p>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void stopMeeting()}
              className={`relative w-24 h-24 rounded-full bg-danger flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isPaused ? '' : 'active-pulse'
              }`}
              aria-label={t('Dừng ghi âm cuộc họp')}
            >
              <div className="w-full h-full rounded-full flex flex-col items-center justify-center gap-1">
                <Square className="w-8 h-8 text-white fill-white" />
                <span className="text-[11px] font-black text-white tracking-wider">{t('DỪNG HỌP')}</span>
              </div>
            </button>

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

            <div className="flex items-center justify-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-ink-soft">
                {isPaused
                  ? t('Đang tạm dừng')
                  : `${t('Đang ghi đoạn')} #${segments.length + 1} · ${t('tự chép lời mỗi 5 phút')}`}
              </span>
              {canPause && (
                <button
                  type="button"
                  onClick={togglePause}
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

      {/* Segment progress tracker */}
      {segments.length > 0 && (
        <div className="space-y-2 pt-3 border-t border-border">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink">
              {t('Các đoạn đã ghi')} ({doneCount}/{segments.length} {t('đã chép lời')})
            </span>
            <div className="flex items-center gap-2">
              {stitchedPreview && (
                <button
                  type="button"
                  onClick={() => setShowLiveTranscript((v) => !v)}
                  className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                >
                  {showLiveTranscript ? t('Ẩn văn bản') : t('Xem văn bản')}
                </button>
              )}
              {!isRecording && !isSummarizing && (
                <button
                  type="button"
                  onClick={handleClearMeeting}
                  className="text-xs font-semibold text-danger hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('Xóa')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
            {segments.map((seg) => (
              <div
                key={seg.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-paper border border-border text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-bold text-ink">
                    #{seg.index} · {formatClock(seg.startSec)}–{formatClock(seg.endSec)}
                  </span>
                  {seg.status === 'done' && (
                    <p className="text-ink-faint truncate mt-0.5">
                      {seg.text || t('(Không có lời nói)')}
                    </p>
                  )}
                  {seg.status === 'error' && seg.error && (
                    <p className="text-danger truncate mt-0.5">{seg.error}</p>
                  )}
                </div>

                {seg.status === 'done' && <CheckCircle2 className="w-4 h-4 text-positive shrink-0" />}
                {(seg.status === 'queued' || seg.status === 'transcribing') && (
                  <RefreshCw className="w-4 h-4 text-accent animate-spin shrink-0" />
                )}
                {seg.status === 'error' && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handleRetrySegment(seg)}
                    disabled={!isOnline}
                  >
                    {t('Thử lại')}
                  </Button>
                )}
              </div>
            ))}
          </div>

          {showLiveTranscript && stitchedPreview && (
            <div className="p-3 rounded-[10px] bg-card-alt border border-border max-h-48 overflow-y-auto text-xs text-ink whitespace-pre-wrap leading-relaxed">
              {stitchedPreview}
            </div>
          )}
        </div>
      )}

      {/* Finish & generate meeting minutes */}
      {(isRecording || segments.length > 0) && (
        <div className="space-y-2 pt-2 border-t border-border">
          <button
            type="button"
            onClick={handleGenerateMinutes}
            disabled={isSummarizing || !activeProject || (!isRecording && doneCount === 0 && activeCount === 0)}
            className="btn-block"
          >
            {isSummarizing ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin" />
                <span>
                  {activeCount > 0
                    ? `${t('Đang chép lời nốt')} (${activeCount})…`
                    : t('Đang tổng hợp biên bản họp…')}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="w-5 h-5" />
                <span>
                  {isRecording
                    ? t('Kết thúc & Tổng hợp biên bản họp')
                    : t('Tổng hợp biên bản họp')}
                </span>
              </>
            )}
          </button>

          {errorCount > 0 && !isSummarizing && (
            <p className="text-xs text-warning text-center">
              {errorCount} {t('đoạn chưa chép lời được — bạn có thể bấm Thử lại trước khi tổng hợp.')}
            </p>
          )}
        </div>
      )}

      {summaryError && (
        <div
          role="alert"
          className="p-3 rounded-[12px] bg-danger/10 border border-danger/40 text-xs text-danger flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-words">{summaryError}</span>
        </div>
      )}
    </div>
  );
};

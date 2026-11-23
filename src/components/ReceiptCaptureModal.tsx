import React, { useEffect, useRef, useState } from 'react';
import { Camera, Upload, Loader2, AlertTriangle, PenLine } from 'lucide-react';
import { getAccessToken } from '../lib/session';
import { downscaleImage, uploadReceipt } from '../lib/expenseMedia';
import { sanitizeCategory } from '../lib/expenseTypes';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import type { ExpenseDraft } from './ExpenseFormModal';
import { t } from '../lib/i18n';

/**
 * Photograph a receipt, read it with /api/ocr, hand the result to the review
 * form.
 *
 * Deliberately NOT a full-screen flow of its own: capture, OCR and review are
 * one task, so the OCR step is a spinner inside the same modal rather than a
 * separate screen the user can get stranded on.
 *
 * There is no fallback result. If OCR fails, this shows the error and offers
 * manual entry — it never invents an expense. Expense-Tracking's
 * simulateLocalParsing() returned a hardcoded 1,610,000 VND row from a
 * real-sounding vendor with confidence 95 when OCR failed, which the UI then
 * filed as verified.
 */

interface ReceiptCaptureModalProps {
  projectId: string;
  onClose: () => void;
  onParsed: (args: {
    draft: Partial<ExpenseDraft>;
    ocr: { confidenceScore?: number; aiReasoning?: string; imageType?: string };
    imagePath: string | null;
  }) => void;
  /** "Enter it by hand instead" — the escape hatch when OCR can't help. */
  onManualEntry: () => void;
  /**
   * An image already in hand, which skips the capture step and goes straight
   * to reading it. Used by the "this is actually an invoice" conversion on a
   * site photo: the person has already taken the picture, so asking them to
   * take it again would be the wrong question.
   */
  initialFile?: Blob;
  /** Title override, so the conversion path can say what it is doing. */
  title?: string;
}

type Phase = 'choose' | 'working' | 'error';

export const ReceiptCaptureModal: React.FC<ReceiptCaptureModalProps> = ({
  projectId,
  onClose,
  onParsed,
  onManualEntry,
  initialFile,
  title = t('Chụp hóa đơn')
}) => {
  const [phase, setPhase] = useState<Phase>(initialFile ? 'working' : 'choose');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const cameraRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Guards against React 18 StrictMode double-invoking the effect, which
  // would otherwise OCR the same photo twice and bill two calls against the
  // user's daily ceiling.
  const startedRef = useRef(false);

  useEffect(() => {
    if (initialFile && !startedRef.current) {
      startedRef.current = true;
      void handleFile(initialFile as File);
    }
    // handleFile is stable for this purpose; the ref guard is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  const handleFile = async (file: File | Blob | undefined) => {
    if (!file) return;
    setPhase('working');
    setError(null);

    try {
      setStatus(t('Đang xử lý ảnh…'));
      const { blob, dataUrl } = await downscaleImage(file);

      // Upload and OCR run together: the image is not needed to read the
      // receipt, and on a site connection the upload is the slow half.
      setStatus(t('Đang đọc hóa đơn…'));
      const [imagePath, parsed] = await Promise.all([
        uploadReceipt(projectId, blob, (file as File).name || 'receipt.jpg'),
        callOcr(dataUrl)
      ]);

      onParsed({
        draft: {
          amount: parsed.amount != null ? String(parsed.amount) : '',
          merchant: parsed.merchant ?? '',
          category: sanitizeCategory(parsed.category),
          subCategory: parsed.subCategory ?? '',
          note: parsed.note ?? '',
          date: parsed.date ?? new Date().toISOString().split('T')[0],
          quantity: parsed.quantity != null ? String(parsed.quantity) : '',
          unit: parsed.unit ?? '',
          unitCost: parsed.unitCost != null ? String(parsed.unitCost) : '',
          manDays: parsed.manDays != null ? String(parsed.manDays) : '',
          paymentMethod: parsed.paymentMethod === 'chuyển_khoản' ? 'chuyển_khoản' : 'tiền_mặt'
        },
        ocr: {
          confidenceScore: parsed.confidenceScore,
          aiReasoning: parsed.aiReasoning,
          imageType: parsed.imageType
        },
        imagePath
      });
    } catch (err: any) {
      setError(err?.message || t('Không đọc được hóa đơn.'));
      setPhase('error');
    }
  };

  return (
    <Dialog title={title} onClose={onClose} size="md">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />

      {phase === 'working' && (
        <div className="py-10 text-center">
          <Loader2 className="w-7 h-7 mx-auto text-accent animate-spin" />
          <p className="text-sm text-ink-soft mt-3">{status}</p>
          <p className="text-xs text-ink-faint mt-1">{t('Có thể mất vài giây.')}</p>
        </div>
      )}

      {phase === 'error' && (
        <div className="py-6">
          <div className="flex items-start gap-2 rounded-[10px] bg-danger-soft p-3">
            <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
            <div className="text-xs text-ink-soft min-w-0">
              <p className="font-semibold text-ink">{t('Không đọc được hóa đơn')}</p>
              <p className="mt-1 break-words">{error}</p>
            </div>
          </div>
          <div className="grid gap-2 mt-4">
            <Button variant="secondary" onClick={() => setPhase('choose')}>
              {t('Thử ảnh khác')}
            </Button>
            <Button variant="primary" onClick={onManualEntry} icon={<PenLine className="w-4 h-4" />}>
              {t('Nhập tay')}
            </Button>
          </div>
        </div>
      )}

      {phase === 'choose' && (
        <div className="grid gap-2 py-2">
          <Button
            variant="primary"
            size="lg"
            onClick={() => cameraRef.current?.click()}
            icon={<Camera className="w-5 h-5" />}
          >
            {t('Chụp ảnh')}
          </Button>
          <Button
            variant="secondary"
            size="lg"
            onClick={() => fileRef.current?.click()}
            icon={<Upload className="w-5 h-5" />}
          >
            {t('Chọn ảnh có sẵn')}
          </Button>
          <Button variant="ghost" onClick={onManualEntry} icon={<PenLine className="w-4 h-4" />}>
            {t('Nhập tay, không dùng ảnh')}
          </Button>
          <p className="text-xs text-ink-faint mt-1">
            {t('Chụp rõ phần tổng tiền và tên nhà cung cấp. Ảnh được thu nhỏ trước khi gửi để tiết kiệm dữ liệu.')}
          </p>
        </div>
      )}
    </Dialog>
  );
};

/**
 * POST the image to /api/ocr.
 *
 * Carries the signed-in user's token because the route authenticates and
 * counts the call against a per-user daily ceiling. Server errors come back
 * with a readable message, which is surfaced verbatim rather than replaced
 * with a generic failure -- "Daily AI limit reached" and "could not read a
 * total amount" need different responses from the user.
 */
async function callOcr(imageDataUrl: string): Promise<Record<string, any>> {
  const token = await getAccessToken();

  let res: Response;
  try {
    res = await fetch('/api/ocr', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ imageBase64: imageDataUrl })
    });
  } catch {
    throw new Error(t('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'));
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 429) {
      throw new Error(t('Đã đạt giới hạn AI trong ngày cho tài khoản này.'));
    }
    if (res.status === 401) {
      throw new Error(t('Phiên đăng nhập đã hết hạn. Đăng nhập lại rồi thử lại.'));
    }
    throw new Error(body.error || `${t('Máy chủ trả về lỗi')} ${res.status}.`);
  }

  return res.json();
}

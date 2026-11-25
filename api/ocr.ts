import type { VercelRequest, VercelResponse } from '@vercel/node';
import { formatGeminiRouteError, generateWithLimits } from '../src/lib/geminiCall.js';
import {
  AI_DAILY_CALL_LIMIT,
  AI_USER_DAILY_CALL_LIMIT,
  MAX_IMAGE_BASE64_CHARS,
  MAX_OUTPUT_TOKENS
} from '../src/lib/geminiConfig.js';
import { bumpAiUsage, getUserRole, readAccessToken, requireUser } from '../src/lib/serverSupabase.js';
import {
  sanitizeCategory,
  sanitizePaymentMethod,
  type ParsedInvoice
} from '../src/lib/expenseTypes.js';

/**
 * Invoice / receipt OCR.
 *
 * Ported from Expense-Tracking's api/ocr.ts onto this repo's shared Gemini
 * path, which is the point of the exercise -- that route reimplemented the
 * Gemini call itself and so had none of the guards the other three routes
 * share. It is now subject to the same model constant, request timeout,
 * bounded retry, output-token ceiling, authentication and per-user daily call
 * limit as /api/transcribe, /api/extract and /api/generate-digest.
 *
 * Four specific things the predecessor got wrong, all fixed here:
 *
 *   1. No authentication and `Access-Control-Allow-Origin: *`, so any site
 *      could POST and bill OCR to the project's Gemini key.
 *   2. It honoured a caller-supplied `userApiKey` from the request body,
 *      making it an open relay for third-party keys.
 *   3. It hardcoded ['gemini-2.0-flash', 'gemini-1.5-flash',
 *      'gemini-1.5-pro'] -- all three now retired, so the route had no
 *      working model at all.
 *   4. It scraped JSON out of the reply with a regex. This asks Gemini for
 *      application/json instead.
 *
 * NOTE: the relative imports above need their explicit `.js` extension. See
 * AGENTS.md #3 -- omitting it throws ERR_MODULE_NOT_FOUND at module-load time
 * in the deployed function, which a clean local build does not catch.
 */

const OCR_PROMPT = `Bạn là hệ thống AI OCR phân tích hóa đơn và chứng từ xây dựng tại Việt Nam.
Hãy đọc thật kỹ hình ảnh hóa đơn/screenshot/biên nhận này và trả về duy nhất 1 JSON object chuẩn:

{
  "amount": 1610000,
  "quantity": 1,
  "unit": "bao",
  "unitCost": 185000,
  "category": "phần_thô_vật_tư",
  "subCategory": "Xi Măng Holcim & Gạch Ống",
  "manDays": 0,
  "merchant": "ĐẠI LÝ XI MĂNG MINH ĐỨC",
  "note": "Hóa đơn GTGT vật liệu: Xi Măng Holcim, Gạch Ống, D8 142",
  "paymentMethod": "tiền_mặt",
  "date": "2017-07-27",
  "confidenceScore": 98,
  "aiReasoning": "Trích xuất thành công hóa đơn ĐẠI LÝ XI MĂNG MINH ĐỨC",
  "imageType": "receipt"
}

QUY TẮC TRÍCH XUẤT BẮT BUỘC:
1. "merchant" (Tên nhà cung cấp / Cửa hàng / Đơn vị): Lấy đúng tên đơn vị ở phần tiêu đề đầu hóa đơn (VD: "ĐẠI LÝ XI MĂNG MINH ĐỨC", "CTY CP SẮT THÉP NAM VIỆT", "Cửa hàng VLXD Hồng Phát"). Tuyệt đối KHÔNG trả về "Nhà cung cấp / Cửa hàng" hay "L, Phát sinh công trình"!
2. "amount" (Tổng tiền): Lấy số tiền ở dòng "TỔNG CỘNG", "TỔNG TIỀN", "Tổng tiền xây chất" hoặc số tổng cuối cùng ở góc dưới bảng. Lấy số nguyên (ví dụ: 1.610.000 -> 1610000).
3. "category" (Hạng mục công trình): Phải chọn duy nhất 1 trong 9 mã sau:
   - "phần_thô_vật_tư": Xi măng, Gạch ống, Sắt thép, Cát, Đá, Bê tông, Cốp pha.
   - "hoàn_thiện_vật_tư": Sơn, Gạch ốp lát, Thạch cao, Điện nước, Cửa, Vật tư hoàn thiện.
   - "nội_thất_thiết_bị": Máy lạnh, Tủ kệ, Rèm cửa, Đèn, Thiết bị bếp.
   - "phần_thô_nhân_công": Lương thợ hồ, Tạm ứng thợ móng, Thợ coffa.
   - "hoàn_thiện_nhân_công": Thợ sơn, Thợ gạch, Thợ điện nước.
   - "tư_vấn_thiết_kế": Bản vẽ thiết kế, Phối cảnh.
   - "pháp_lý": GPXD, Ép cọc kiểm định, Đo đạc địa chính.
   - "quản_lý_dự_án": Giám sát, Bảo vệ.
   - "chi_phí_khác": Cơm trưa, Xăng xe, Tiếp khách.
4. "date": Lấy ngày trên hóa đơn theo định dạng YYYY-MM-DD.
5. "note": Liệt kê tên các mặt hàng trong bảng (VD: Xi Măng Holcim, Gạch Ống, D8 142).
6. "paymentMethod": "chuyển_khoản" nếu là màn hình chuyển khoản ngân hàng, ngược lại "tiền_mặt".
7. "confidenceScore": Mức độ tự tin thật sự của bạn (0-100). Nếu ảnh mờ, thiếu thông tin, hoặc bạn phải suy đoán, hãy cho điểm THẤP. Không bao giờ bịa số liệu để trả về điểm cao.`;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // No CORS headers. The browser app calls this same-origin, which needs none.
  // The predecessor sent `Access-Control-Allow-Origin: *` with
  // `Allow-Credentials: true`; do not add that back.
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY server environment variable not configured' });
  }

  // Auth first: this route spends money, so it is not open to the internet.
  // A key supplied in the request body is never honoured.
  const auth = await requireUser(readAccessToken(req));
  if (!auth) {
    return res.status(401).json({ error: 'Sign-in required', code: 'unauthenticated' });
  }

  const role = await getUserRole(auth.client, auth.userId);
  if (role !== 'admin' && role !== 'user') {
    return res.status(403).json({ error: 'View-only accounts cannot use AI OCR', code: 'forbidden' });
  }

  const dailyLimit = role === 'admin' ? AI_DAILY_CALL_LIMIT : AI_USER_DAILY_CALL_LIMIT;
  const usage = await bumpAiUsage(auth.client, 'ocr', dailyLimit);
  if (!usage.allowed) {
    return res.status(429).json({
      error: 'Daily AI limit reached for this account',
      code: 'daily_limit_reached',
      calls: usage.calls,
      limit: dailyLimit
    });
  }

  try {
    const { imageBase64 } = req.body || {};

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'Missing imageBase64 input' });
    }

    if (imageBase64.length > MAX_IMAGE_BASE64_CHARS) {
      return res.status(413).json({
        error: 'Image too large to process',
        code: 'image_too_large'
      });
    }

    const mimeMatch = imageBase64.match(/^data:(image\/[a-z+]+);base64,/i);
    const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
    const base64Data = imageBase64.replace(/^data:image\/[a-z+]+;base64,/i, '');

    // Gemini accepts JPEG, PNG, WEBP and HEIC. Reject anything else up front
    // rather than spending a call to find out.
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(mimeType)) {
      return res.status(415).json({
        error: `Unsupported image type: ${mimeType}`,
        code: 'unsupported_image_type'
      });
    }

    const result = await generateWithLimits(
      apiKey,
      [{ inlineData: { mimeType, data: base64Data } }, { text: OCR_PROMPT }],
      { maxOutputTokens: MAX_OUTPUT_TOKENS.ocr, label: 'ocr', json: true }
    );

    // With responseMimeType set this is JSON or the call failed, so parse the
    // whole string. A parse failure is a real error and must surface -- never
    // fall back to a default or invented expense. Expense-Tracking's
    // simulateLocalParsing() returned a hardcoded 1,610,000 VND row from a
    // real-sounding vendor with confidenceScore 95 when OCR failed, which the
    // UI then auto-filed as verified. A visible error always beats a
    // confident fabrication in a bookkeeping app.
    let raw: Record<string, any>;
    try {
      raw = JSON.parse(result.text);
    } catch (e: any) {
      console.error(
        `[ocr] unparseable model response after ${result.attempts} attempt(s),` +
          ` ${result.text.length} chars:`,
        e?.message
      );
      return res.status(502).json({
        error: 'AI returned an unreadable response',
        code: 'malformed_ai_response'
      });
    }

    const amount = Number(raw.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(502).json({
        error: 'AI could not read a total amount from this image',
        code: 'no_amount_extracted'
      });
    }

    const num = (v: unknown): number | undefined => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };

    const parsed: ParsedInvoice = {
      amount,
      quantity: num(raw.quantity),
      unit: raw.unit || undefined,
      unitCost: num(raw.unitCost),
      category: sanitizeCategory(raw.category),
      subCategory: raw.subCategory || undefined,
      manDays: num(raw.manDays),
      merchant: String(raw.merchant || '').trim() || 'Không rõ',
      note: String(raw.note || '').trim(),
      paymentMethod: sanitizePaymentMethod(raw.paymentMethod),
      date: /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
        ? raw.date
        : new Date().toISOString().split('T')[0],
      // Clamp to 0-100. The score is the model's self-report and is advisory
      // only -- it must never be used to auto-verify an expense.
      confidenceScore: Math.max(0, Math.min(100, Number(raw.confidenceScore) || 0)),
      aiReasoning: String(raw.aiReasoning || '').trim(),
      imageType: ['receipt', 'bank_transfer', 'handwritten'].includes(raw.imageType)
        ? raw.imageType
        : 'receipt'
    };

    return res.status(200).json(parsed);
  } catch (error: any) {
    console.error('OCR API error:', error);
    const formatted = formatGeminiRouteError(error, 'OCR failed');
    return res.status(formatted.status).json(formatted.body);
  }
}

import { diaryCategoryPromptLines, normalizeDiaryCategory } from './diaryCategories.js';

/**
 * Shared diary extraction prompts, JSON parsing, and deterministic Vietnamese
 * trigger-word flagging.
 *
 * Used by BOTH `api/transcribe.ts` (single-call audio -> transcript +
 * structured extraction) and `api/extract.ts` (text-only re-extraction after
 * manual edits or typed notes), so the schema, category list, and flagging
 * rules cannot drift between the two routes.
 *
 * NOTE: relative imports here MUST keep their `.js` extension because
 * `api/*.ts` imports this module under Vercel's native Node ESM loader
 * (AGENTS.md #3).
 */

const EXTRACTION_JSON_FIELDS = `  "category": "Một tên trong danh sách HẠNG MỤC ở trên",
  "materials": [
    { "item": "Tên vật tư", "quantity": "Số lượng", "unit": "Đơn vị", "note": "Ghi chú" }
  ],
  "labor": [
    { "role": "Vị trí thợ", "count": 1, "hours": "Thời gian", "note": "Ghi chú" }
  ],
  "delays": [
    { "cause": "Nguyên nhân chậm trễ / sự cố", "duration": "Thời gian dừng việc", "note": "Ghi chú" }
  ],
  "deliveries": [
    { "item": "Vật tư nhận về", "quantity": "Số lượng", "supplier": "Nhà cung cấp", "note": "Ghi chú" }
  ],
  "equipment": [
    { "name": "Tên thiết bị / máy móc", "hours_used": "Giờ hoạt động", "idle_hours": "Giờ chờ/ngừng", "note": "Ghi chú" }
  ],
  "visitors": [
    { "name": "Tên khách", "role": "Vai trò (chủ đầu tư/tư vấn giám sát/thanh tra...)", "purpose": "Mục đích đến" }
  ],
  "safety": {
    "toolbox_talk": "Nội dung họp an toàn đầu giờ nếu có",
    "observations": "Quan sát về an toàn lao động",
    "incidents": "Sự cố / tai nạn an toàn nếu có"
  },
  "quantities": [
    { "item": "Hạng mục", "planned": "Khối lượng kế hoạch", "installed": "Khối lượng đã thi công", "unit": "Đơn vị" }
  ],
  "summary_bullet": "Tóm tắt 1 câu ngắn gọn về nhật ký",
  "is_flagged": false`;

export function buildExtractionPrompt(transcription: string): string {
  return `Bạn là chuyên gia quản lý công trình xây dựng tại Việt Nam.
Hãy phân tích đoạn nhật ký công trình sau và trích xuất dữ liệu cấu trúc JSON:

VĂN BẢN:
"${transcription}"

NGÔN NGỮ: GIỮ NGUYÊN NGÔN NGỮ GỐC của văn bản cho toàn bộ nội dung trích xuất (summary_bullet, materials, labor, delays, deliveries, equipment, visitors, safety, quantities). TUYỆT ĐỐI KHÔNG DỊCH (DO NOT TRANSLATE): nếu văn bản viết bằng tiếng Anh thì trả về tiếng Anh; viết bằng tiếng Việt thì trả về tiếng Việt; pha trộn ngôn ngữ thì giữ nguyên. Riêng trường "category" chọn đúng tên trong danh sách bên dưới.

HẠNG MỤC ("category"): chọn ĐÚNG MỘT tên trong danh sách sau, chép nguyên văn:
${diaryCategoryPromptLines()}

CHỈ điền các mục dưới đây (delays, deliveries, equipment, visitors, safety, quantities)
nếu văn bản có nhắc tới -- để mảng rỗng [] hoặc bỏ trống nếu không có, đừng suy diễn.

YÊU CẦU TRẢ VỀ JSON THUẦN TÚY (không kèm markdown):
{
${EXTRACTION_JSON_FIELDS}
}`;
}

/**
 * Single-call prompt that transcribes Vietnamese construction-site audio AND
 * extracts structured diary fields in one Gemini request. Halves API quota
 * usage and end-to-end latency compared to separate transcribe + extract calls.
 */
export function buildTranscribeAndExtractPrompt(): string {
  return `Bạn là trợ lý quản lý công trình xây dựng (construction site assistant).
Hãy thực hiện CẢ HAI việc sau trong MỘT phản hồi JSON duy nhất từ đoạn ghi âm đính kèm:
1. "transcription": Chép nguyên văn (verbatim) toàn bộ lời nói trong đoạn ghi âm bằng ĐÚNG NGÔN NGỮ GỐC mà người nói đã sử dụng. TUYỆT ĐỐI KHÔNG DỊCH (DO NOT TRANSLATE): nếu người nói nói tiếng Anh thì ghi nguyên tiếng Anh; nếu nói tiếng Việt thì ghi nguyên tiếng Việt; nếu pha trộn nhiều ngôn ngữ thì giữ nguyên đúng như đã nói. Giữ nguyên số liệu, tên vật tư, tên thợ, không thêm nhận xét. Nếu bản ghi hoàn toàn im lặng hoặc không nghe được lời nói nào, trả về chuỗi rỗng "".
2. Trích xuất dữ liệu cấu trúc nhật ký công trình từ nội dung vừa nghe vào các trường còn lại (giữ nguyên ngôn ngữ gốc cho nội dung chi tiết; riêng "category" phải chọn đúng tên trong danh sách bên dưới).

HẠNG MỤC ("category"): chọn ĐÚNG MỘT tên trong danh sách sau, chép nguyên văn:
${diaryCategoryPromptLines()}

CHỈ điền các mục (materials, labor, delays, deliveries, equipment, visitors, safety, quantities)
nếu lời nói có nhắc tới -- để mảng rỗng [] hoặc bỏ trống nếu không có, đừng suy diễn.

YÊU CẦU TRẢ VỀ JSON THUẦN TÚY (không kèm markdown):
{
  "transcription": "Verbatim transcript in the exact original spoken language(s) — DO NOT translate",
${EXTRACTION_JSON_FIELDS}
}`;
}

/**
 * Structured meeting-notes prompt for 60-90 minute site/coordination meetings.
 * Preserves the meeting's original language (never translates) and outputs
 * structured minutes (`meeting_notes`) alongside standard diary fields so the
 * saved entry integrates seamlessly into Diary, To-Do Inbox, and PDF Export.
 */
export function buildMeetingExtractionPrompt(
  transcription: string,
  opts?: { meetingTitle?: string; durationMinutes?: number }
): string {
  const metaLines: string[] = [];
  if (opts?.meetingTitle?.trim()) metaLines.push(`TIÊU ĐỀ CUỘC HỌP: "${opts.meetingTitle.trim()}"`);
  if (opts?.durationMinutes && opts.durationMinutes > 0) {
    metaLines.push(`THỜI LƯỢNG: ~${Math.round(opts.durationMinutes)} phút`);
  }

  return `Bạn là thư ký cuộc họp chuyên nghiệp cho dự án xây dựng (construction project meeting note taker).
Hãy đọc toàn bộ bản ghi chép cuộc họp sau và tổng hợp thành biên bản cuộc họp cấu trúc JSON rõ ràng, dễ hành động:

${metaLines.length > 0 ? metaLines.join('\n') + '\n\n' : ''}BẢN GHI CHÉP CUỘC HỌP:
"${transcription}"

NGÔN NGỮ: GIỮ NGUYÊN NGÔN NGỮ GỐC của cuộc họp cho toàn bộ nội dung trích xuất (title, attendees, key_points, decisions, action_items, open_questions, summary_bullet, materials, labor, delays). TUYỆT ĐỐI KHÔNG DỊCH (DO NOT TRANSLATE): nếu cuộc họp dùng tiếng Anh thì viết bằng tiếng Anh; dùng tiếng Việt thì viết bằng tiếng Việt; pha trộn hai ngôn ngữ thì giữ nguyên tự nhiên. Riêng trường "category" chọn đúng tên trong danh sách bên dưới.

HẠNG MỤC ("category"): chọn ĐÚNG MỘT tên trong danh sách sau, chép nguyên văn:
${diaryCategoryPromptLines()}

QUY TẮC TỔNG HỢP:
- "key_points": các ý chính / chủ đề thảo luận quan trọng (ngắn gọn, súc tích, tối đa ~12 ý).
- "decisions": các quyết định đã thống nhất trong cuộc họp.
- "action_items": mọi đầu việc cần làm sau họp kèm người phụ trách ("owner") và hạn ("due") nếu được nhắc tới.
- "open_questions": vấn đề chưa chốt, rủi ro, hoặc câu hỏi cần xác nhận thêm.
- "attendees": tên/vai trò những người tham gia hoặc được nhắc tên trong họp.
- Nếu có mục nào không được nhắc tới, trả về mảng rỗng [] — đừng bịa thêm.
- Đặt "is_flagged": true nếu có vấn đề khẩn, chậm tiến độ, thiếu vật tư, rủi ro an toàn, hoặc quyết định chờ chủ đầu tư duyệt.

YÊU CẦU TRẢ VỀ JSON THUẦN TÚY (không kèm markdown):
{
  "category": "Một tên trong danh sách HẠNG MỤC ở trên",
  "summary_bullet": "Tóm tắt 1-2 câu về mục đích và kết quả chính của cuộc họp",
  "meeting_notes": {
    "title": "Tiêu đề ngắn gọn cho cuộc họp",
    "attendees": ["Tên / vai trò"],
    "key_points": ["Ý chính 1", "Ý chính 2"],
    "decisions": ["Quyết định đã chốt"],
    "action_items": [
      { "task": "Đầu việc cụ thể", "owner": "Người phụ trách (nếu có)", "due": "Hạn hoàn thành (nếu có)" }
    ],
    "open_questions": ["Vấn đề còn bỏ ngỏ / rủi ro"]
  },
  "materials": [
    { "item": "Tên vật tư", "quantity": "Số lượng", "unit": "Đơn vị", "note": "Ghi chú" }
  ],
  "labor": [
    { "role": "Vị trí thợ", "count": 1, "hours": "Thời gian", "note": "Ghi chú" }
  ],
  "delays": [
    { "cause": "Nguyên nhân chậm trễ / sự cố", "duration": "Thời gian", "note": "Ghi chú" }
  ],
  "is_flagged": false
}`;
}

export function removeVietnameseDiacritics(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function checkTriggerWords(rawText: string): { isFlagged: boolean; matchedReason: string | null } {
  if (!rawText) return { isFlagged: false, matchedReason: null };

  const normalizedText = removeVietnameseDiacritics(rawText);

  for (const triggerWord of ['luu y', 'quan trong', 'khan', 'gap', 'can', 'chu y', 'nho']) {
    const regex = new RegExp(`\\b${triggerWord}\\b`, 'i');
    if (regex.test(normalizedText)) {
      let originalDisplay = triggerWord;
      if (triggerWord === 'luu y') originalDisplay = 'lưu ý';
      else if (triggerWord === 'quan trong') originalDisplay = 'quan trọng';
      else if (triggerWord === 'khan') originalDisplay = 'khẩn';
      else if (triggerWord === 'gap') originalDisplay = 'gấp';
      else if (triggerWord === 'can') originalDisplay = 'cần';
      else if (triggerWord === 'chu y') originalDisplay = 'chú ý';
      else if (triggerWord === 'nho') originalDisplay = 'nhớ';

      return { isFlagged: true, matchedReason: originalDisplay };
    }
  }

  return { isFlagged: false, matchedReason: null };
}

/**
 * Parses a JSON object reply from Gemini. Strips accidental markdown code
 * fences if a model ignores `responseMimeType`, and throws on anything that
 * is not a JSON object so parse failures surface cleanly instead of zeroing
 * out an entry.
 */
export function parseJsonObject(rawText: string): Record<string, any> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected a JSON object from AI');
  }
  return parsed as Record<string, any>;
}

function cleanStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((v) => String(v ?? '').trim()).filter(Boolean);
}

/**
 * Normalizes extracted fields (fixed category list, safe arrays, optional
 * meeting_notes) and applies the deterministic Vietnamese trigger-word flag check.
 */
export function finalizeExtractedData(
  raw: Record<string, any>,
  transcription: string
): {
  extractedData: Record<string, any>;
  isFlagged: boolean;
  flagReason: string | null;
} {
  const { transcription: _ignoredTranscript, ...rest } = raw;
  const extractedData: Record<string, any> = {
    ...rest,
    category: normalizeDiaryCategory(rest.category),
    materials: Array.isArray(rest.materials) ? rest.materials : [],
    labor: Array.isArray(rest.labor) ? rest.labor : [],
    summary_bullet: typeof rest.summary_bullet === 'string' ? rest.summary_bullet : ''
  };

  if (rest.meeting_notes && typeof rest.meeting_notes === 'object' && !Array.isArray(rest.meeting_notes)) {
    const mn = rest.meeting_notes as Record<string, any>;
    const rawActions = Array.isArray(mn.action_items) ? mn.action_items : [];
    extractedData.meeting_notes = {
      ...(typeof mn.title === 'string' && mn.title.trim() ? { title: mn.title.trim() } : {}),
      ...(typeof mn.duration_minutes === 'number' && Number.isFinite(mn.duration_minutes)
        ? { duration_minutes: Math.round(mn.duration_minutes) }
        : {}),
      ...(typeof mn.segment_count === 'number' && Number.isFinite(mn.segment_count)
        ? { segment_count: Math.round(mn.segment_count) }
        : {}),
      attendees: cleanStringArray(mn.attendees),
      key_points: cleanStringArray(mn.key_points),
      decisions: cleanStringArray(mn.decisions),
      action_items: rawActions
        .map((a: any) => ({
          task: String(a?.task ?? '').trim(),
          owner: String(a?.owner ?? '').trim() || undefined,
          due: String(a?.due ?? '').trim() || undefined
        }))
        .filter((a: any) => Boolean(a.task)),
      open_questions: cleanStringArray(mn.open_questions)
    };
  }

  const triggerCheck = checkTriggerWords(transcription);
  let isFlagged = false;
  let flagReason: string | null = null;

  if (triggerCheck.isFlagged) {
    isFlagged = true;
    flagReason = triggerCheck.matchedReason;
  } else if (extractedData.is_flagged) {
    isFlagged = true;
    flagReason = 'gemini_judgment';
  }

  return { extractedData, isFlagged, flagReason };
}

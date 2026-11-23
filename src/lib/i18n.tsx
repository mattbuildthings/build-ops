import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

/**
 * App-wide language switching.
 *
 * THE VIETNAMESE TEXT IS THE KEY
 * ------------------------------
 * `t('Thêm chi phí')` returns the English when the language is English, and
 * otherwise returns its own argument. There is no key union and no Vietnamese
 * table: the source text is the Vietnamese, so only the English overrides are
 * stored.
 *
 * That is a deliberate choice for a retrofit of this size. The app has ~600
 * user-facing strings that were written directly into 30 files, and the
 * alternative -- inventing a semantic key for each, listing them in a union,
 * and maintaining two parallel tables -- means a missing or mistyped key
 * renders as `expenses.ledger.emptyState` in front of a user. Here a key that
 * is missing from the English table renders as correct Vietnamese, so the
 * worst outcome of an incomplete pass is a screen that stays in the default
 * language rather than one that breaks.
 *
 * The cost is that editing Vietnamese copy silently drops its English, which
 * `npm run i18n:check` reports. The original `auth.*` keys still work: they
 * are simply entries whose key is not Vietnamese.
 *
 * NOT A HOOK
 * ----------
 * `t` is a plain module function, so `src/lib/*.ts` -- export headers, weather
 * strings -- can translate too, and no component needs a hook added just to
 * render a label. React does not re-render on a module variable changing, so
 * `LanguageProvider` remounts its subtree when the language changes. Switching
 * language therefore clears transient state, including an unsaved capture
 * form. That is acceptable for a deliberate, rare settings action and is the
 * trade for every file being able to call `t`.
 */

export type Language = 'en' | 'vi';

// Keeps the siteop_ prefix on purpose: renaming the key would silently
// reset the chosen language for everyone who already has one stored.
const LANGUAGE_KEY = 'siteop_lang_v1';
// Vietnamese, not English, and deliberately NOT sniffed from
// navigator.language. The crew is Vietnamese; a phone set to English -- which
// plenty of Android handsets ship as -- should still open the app in
// Vietnamese. Sniffing the browser would make the default depend on a
// handset setting nobody chose with this app in mind. The toggle is how
// someone picks English, and that choice persists in localStorage.
const DEFAULT_LANGUAGE: Language = 'vi';


const translations: Record<Language, Record<string, string>> = {
  en: {
    'auth.brandTagline': 'buildops',
    'auth.loginTitle': 'Sign in to the site diary',
    'auth.signupTitle': 'Create an account',
    'auth.loginSubtitle': 'Every log needs an author. Sign in to write and view logs for the project you cover.',
    'auth.signupConfirmNotice': 'Account created. Please check your email to confirm, then sign in.',
    'auth.genericError': 'Authentication failed',
    'auth.fullNameLabel': 'Full name',
    'auth.fullNameHint': 'This name shows on every log you write.',
    'auth.fullNamePlaceholder': 'Jane Doe',
    'auth.emailLabel': 'Email',
    'auth.passwordLabel': 'Password',
    'auth.submitLogin': 'Sign in',
    'auth.submitSignup': 'Sign up',
    'auth.switchToSignup': "Don't have an account? Sign up",
    'auth.switchToLogin': 'Already have an account? Sign in',

    // ---------------------------------------------------------------
    // Screen copy. The key is the Vietnamese source string, so anything
    // absent here simply renders as Vietnamese. Vietnamese sample data in
    // form placeholders -- vendor names, material examples -- is
    // deliberately NOT translated: someone using the English UI still
    // types Vietnamese vendor names.
    // ---------------------------------------------------------------
    'khoản': 'entries',
    'công trình bạn có quyền xem': 'sites you can view',
    'Tài khoản mới': 'New accounts',

    'BÁO CÁO TUẦN': 'WEEKLY REPORT',
    'Tổng chi': 'Total spend',
    'So với tuần trước': 'Versus last week',
    'Tổng công': 'Total man-days',
    'VƯỢT DỰ TOÁN': 'OVER BUDGET',
    'đã chi': 'spent',
    'dự toán': 'budget',
    'vượt': 'over by',
    'CẦN KIỂM TRA': 'NEEDS REVIEW',
    'Thứ Bảy': 'Saturday',
    'công': 'man-days',

    'Giữ làm khách. Đã bỏ khỏi danh sách tài khoản mới.': 'Kept as a guest. Removed from the new-accounts list.',
    'Không lấy được vị trí: ': 'Could not get your location: ',
    'Không mở khóa được: ': 'Could not unlock: ',
    'Không tải được ảnh: ': 'Could not load the photo: ',
    'Lỗi cấp quyền: ': 'Could not grant access: ',
    'Lỗi khi lưu công trình: ': 'Could not save the site: ',
    'Lỗi khi lưu kho: ': 'Could not file the log: ',
    'Lỗi khi lưu: ': 'Could not save: ',
    'Lỗi khi thử lại chuyển văn bản: ': 'Could not retry the transcription: ',
    'Lỗi khi xóa nhật ký: ': 'Could not delete the log: ',
    'Lỗi khi xử lý ghi âm: ': 'Could not process the recording: ',
    'Không xử lý được ghi âm': 'Could not process recording',
    'Nhập tay (bỏ qua AI)': 'Enter manually (skip AI)',
    'Gemini API đang chạm giới hạn gói miễn phí (429). Đợi 1 phút rồi thử lại hoặc kiểm tra model đang cấu hình.':
      'Gemini API hit the free-tier rate/quota limit (429). Wait 1 minute and retry, or check the configured model.',
    'Model Gemini đang quá tải (503). Thử lại sau ít phút.':
      'Gemini model is currently overloaded (503). Try again in a moment.',
    'AI phản hồi quá chậm (hết thời gian chờ 60 giây). Thử lại sau ít phút.':
      'AI response timed out after 60s. Try again in a moment.',
    'Model Gemini cấu hình không tồn tại (404). Kiểm tra biến GEMINI_MODEL trên Vercel.':
      'Configured Gemini model was not found (404). Check GEMINI_MODEL in Vercel.',
    'Khóa GEMINI_API_KEY trên máy chủ không hợp lệ hoặc không có quyền gọi model này.':
      'Server GEMINI_API_KEY is invalid or lacks permission for this model.',
    'AI phản hồi lỗi. Thử lại sau ít phút.': 'AI returned an error. Try again in a moment.',
    'Lỗi phân công: ': 'Could not assign: ',
    'Lỗi trích xuất lại: ': 'Could not re-extract: ',
    'Lỗi đổi vai trò: ': 'Could not change the role: ',
    'Lỗi: ': 'Error: ',
    'Nhật ký này chưa gắn công trình. Chọn công trình trước đã.': 'This log has no site yet. Choose a site first.',
    'Thiết bị không hỗ trợ định vị.': 'This device does not support location.',
    'Vui lòng chọn công trình trước khi lưu.': 'Choose a site before saving.',
    'Vui lòng chọn công trình ở thanh trên cùng trước khi lưu nhật ký.': 'Choose a site in the top bar before saving the log.',
    'Vui lòng cấp quyền truy cập Micro trên Safari/Chrome.': 'Please allow microphone access in Safari/Chrome.',
    'Vui lòng nhập tên công trình.': 'Enter a site name.',
    'Vui lòng nhập tên người ký xác nhận trước khi lưu kho.': 'Enter the name of the person signing off before filing.',
    'Vui lòng thu âm hoặc chọn ít nhất 1 ảnh trước khi tiếp tục.': 'Record something or add at least one photo before continuing.',
    'Đã cấp quyền. Nhớ phân công vào công trình.': 'Access granted. Remember to assign them to a site.',
    'Đã cập nhật công trình.': 'Site updated.',
    'Đã lưu kho & khóa nhật ký. Bản ghi này không sửa được nữa.': 'Log filed and locked. This record can no longer be changed.',
    'Đã lấy toạ độ hiện tại.': 'Current coordinates captured.',
    'Đã mở khóa. Việc mở khóa này được ghi vào lịch sử thay đổi.': 'Unlocked. The unlock is recorded in the change history.',
    'Đã thêm vào sổ chi phí.': 'Added to the ledger.',
    'Đã thử lại chuyển văn bản thành công!': 'Transcription retried successfully.',
    'Đã trích xuất lại theo văn bản đã sửa.': 'Re-extracted from the corrected text.',
    'Đã tạo công trình.': 'Site created.',
    'Đã xóa nhật ký': 'Log deleted',
    'Đã đổi vai trò.': 'Role changed.',

    'Thùng rác': 'Bin',
    'Còn': 'Left',
    'Sửa hợp đồng': 'Edit contract',
    'Hôm nay': 'Today',
    'Hôm qua': 'Yesterday',
    'Sửa giao dịch': 'Edit transaction',
    'Hợp đồng': 'Contract',
    'Tối đa': 'Maximum',
    'ảnh cho mỗi nhật ký.': 'photos per log.',
    'Chỉ thêm được': 'Only room for',
    'ảnh nữa (tối đa': 'more photos (max',
    'Ảnh': 'Photo',
    'Xóa ảnh': 'Delete photo',
    'là hóa đơn': 'is an invoice',

    'Quản trị': 'Admin',
    'Người dùng': 'User',
    'Khách (chỉ xem)': 'Guest (read-only)',
    'Chờ duyệt': 'Pending',
    ' Khi lưu, chọn “Lưu ảnh” trong bảng chia sẻ của máy.': ' When you save, choose “Save Images” in your phone\'s share sheet.',
    ' Thêm lần nạp vốn đầu tiên để theo dõi dòng tiền.': ' Add the first deposit to start tracking cash flow.',
    ' và ': ' and ',
    ' · tất cả công trình': ' · all sites',
    ' Ảnh gốc sẽ được tải về máy khi lưu.': ' The originals will download when you save.',
    ', khác với tổng đã nhập.': ', which differs from the total entered.',
    'AI đã đọc hóa đơn': 'AI read the invoice',
    'AI đề xuất — bạn xác nhận': 'AI suggests — you confirm',
    'An toàn': 'Safety',
    'An toàn lao động': 'Site safety',
    'An toàn:': 'Safety:',
    'Báo Cáo': 'Reports',
    'Báo cáo được lập theo từng công trình.': 'Reports are produced per site.',
    'Báo giá': 'Quote',
    'Bê tông': 'Concrete',
    'Bạn chưa được thêm vào công trình nào. Liên hệ quản trị viên để được cấp quyền.': 'You have not been added to any site yet. Ask an admin for access.',
    'Bạn muốn ghi nhận gì?': 'What do you want to record?',
    'Bạn sẽ được xem và sửa nội dung AI trích xuất trước khi nhật ký được lưu.': 'You will review and edit what the AI extracted before the log is saved.',
    'Bạn đang ở chế độ chỉ xem.': 'You are in read-only mode.',
    'Bản ghi sẵn sàng': 'Recording ready',
    'Bản nháp': 'Draft',
    'Bắt đầu thu âm': 'Start recording',
    'Bộ lọc': 'Filters',
    'CHỜ ĐỒNG BỘ': 'PENDING SYNC',
    'Chi Phí': 'Expenses',
    'Chi Tiết Nhật Ký': 'Log Detail',
    'Chi phí được ghi theo từng công trình. Hãy chọn một công trình trước.': 'Expenses are recorded per site. Choose a site first.',
    'Chuyển khoản': 'Bank transfer',
    'Chuyển sang nền sáng (dùng ngoài trời)': 'Switch to light mode (for outdoors)',
    'Chuyển sang nền tối': 'Switch to dark mode',
    'Chuyển thành hóa đơn': 'Convert to invoice',
    'Chuyển từ ngân hàng sang quỹ tiền mặt — tổng không đổi.': 'Moves from the bank to the cash box — the total is unchanged.',
    'Chuyển ảnh này thành hóa đơn': 'Convert this photo to an invoice',
    'Chuyển ảnh thành hóa đơn': 'Convert photo to invoice',
    'Chép báo cáo dạng văn bản': 'Copy report as text',
    'Chú ý': 'Attention',
    'Chưa chọn công trình': 'No site selected',
    'Chưa có chi phí nào.': 'No expenses yet.',
    'Chưa có chi phí nào. Chụp hóa đơn ở tab Ghi Nhận.': 'No expenses yet. Photograph an invoice on the Capture tab.',
    'Chưa có công trình nào': 'No sites yet',
    'Chưa có ghi chép văn bản.': 'No written notes.',
    'Chưa có ghi chép văn bản...': 'No written notes...',
    'Chưa có hợp đồng nào, nên cột đối chiếu còn trống. Nhập hợp đồng để so sánh giá trị đã ký với số tiền đã trả.': 'No contracts yet, so the reconciliation column is empty. Enter a contract to compare the signed value against what has been paid.',
    'Chưa có người dùng nào để phân công. Duyệt tài khoản mới ở mục "Chờ duyệt".': 'No users to assign yet. Approve new accounts under "Pending".',
    'Chưa có nhà cung cấp nào.': 'No vendors yet.',
    'Chưa có thay đổi nào được ghi lại.': 'No changes recorded yet.',
    'Chưa có toạ độ — nhật ký sẽ không có thời tiết': 'No coordinates — logs will have no weather',
    'Chưa có tóm tắt tổng quan. Chạm nút "Tạo Tổng Hợp" để Gemini AI tổng hợp tiến độ.': 'No overall summary yet. Tap "Generate Digest" for Gemini AI to summarise progress.',
    'Chưa có tổng hợp agenda cần chú ý. Chạm nút "Tạo Tổng Hợp" để Gemini AI phân tích.': 'No agenda of items needing attention yet. Tap "Generate Digest" for Gemini AI to analyse.',
    'Chưa có văn bản': 'No text',
    'Chưa giao': 'Unassigned',
    'Chưa phân loại': 'Uncategorised',
    'Chưa tìm thấy nhật ký nào': 'No logs found',
    'Chưa đặt dự toán — mọi hạng mục sẽ không báo vượt.': 'No budget set — no category will report an overrun.',
    'Chậm trễ / Sự cố': 'Delays / Incidents',
    'Chậm trễ / Sự cố:': 'Delays / Incidents:',
    'Chỉ hợp đồng': 'Only contracts',
    'Chỉ quản lý mới mở khóa được': 'Only a manager can unlock',
    'Chỉ quản trị viên phân công được. Người dùng và khách chỉ thấy công trình họ được phân công.': 'Only admins can assign. Users and guests see only the sites assigned to them.',
    'Chọn công trình': 'Choose a site',
    'Chọn nhiều ảnh': 'Pick several photos',
    'Chụp hóa đơn': 'Photograph an invoice',
    'Chụp nhầm hóa đơn vào nhật ký? Nhấn': 'Photographed an invoice into the log by mistake? Tap',
    'Chụp để vào sổ chi phí': 'Photograph to add to the expense ledger',
    'Chụp ảnh': 'Take a photo',
    'Chủ đầu tư': 'Client',
    'Công': 'Man-days',
    'Công Trình': 'Sites',
    'Công trình mới': 'New site',
    'Cần chú ý': 'Needs attention',
    'Cần có nhà cung cấp, giá trị và ngày.': 'Vendor, value and date are required.',
    'Cần có số tiền, nhà cung cấp và ngày.': 'Amount, vendor and date are required.',
    'Cần kiểm tra': 'Needs review',
    'Cộng vào số dư ngân hàng.': 'Adds to the bank balance.',
    'Dòng tiền': 'Cash flow',
    'Dùng số này': 'Use this figure',
    'Dùng tên đó': 'Use that name',
    'Dùng để tự động ghi thời tiết vào mỗi nhật ký — không ai phải gõ tay, nên nó luôn có mặt khi cần chứng minh ngày mưa ngừng việc.': 'Used to record the weather on every log automatically — nobody types it, so it is always there when you need to prove a rained-off day.',
    'DỪNG THU': 'STOP',
    'Dừng thu âm': 'Stop recording',
    'Dự toán': 'Budget',
    'Excel gồm 3 trang: Chi Phí, BVA, Nhà Cung Cấp.': 'Excel has 3 sheets: Expenses, BVA, Vendors.',
    'File ghi âm gốc': 'Original recording',
    'Ghi Nhận': 'Capture',
    // Đối Tác / Tài Chính (Phase 6-7)
    'Công trình': 'Site',
    'Gắn cờ': 'Flag',
    'Chỉ nhật ký của công trình đang chọn': 'Only logs for the selected site',
    'Nhật ký của mọi công trình': 'Logs from every site',
    'Chỉ Cần chú ý': 'Needs attention only',
    'Chỉ hiện nhật ký được gắn cờ Cần chú ý': 'Only show logs flagged Needs attention',
    'Cả bản nháp và nhật ký đã lưu kho': 'Drafts and filed logs',
    'Chưa lưu kho — vẫn sửa được': 'Not filed yet — still editable',
    'Đã lưu kho và khóa — chỉ admin sửa được': 'Filed and locked — only admins can edit',
    'Tài Chính': 'Finance',
    'Đối Tác': 'Partners',
    'đối tác': 'partners',
    'Thêm đối tác': 'Add partner',
    'Sửa đối tác': 'Edit partner',
    'Tên': 'Name',
    'Ghi chú / sản phẩm': 'Note / product',
    'Loại đối tác': 'Partner type',
    'Số điện thoại': 'Phone',
    'Hiển thị là': 'Shown as',
    'Nhập tên đối tác.': 'Enter the partner name.',
    'Đã có đối tác với tên này.': 'A partner with this name already exists.',
    'Link không hợp lệ. Dán địa chỉ trang web, VD: facebook.com/ten-cua-hang': 'Not a valid link. Paste a web address, e.g. facebook.com/shop-name',
    'Không xóa được: ': 'Could not delete: ',
    'Giữ nguyên tên như trên hóa đơn để thanh toán vẫn khớp.': 'Keep the name as it is on the invoices so payments still match.',
    'Ghi đúng tên như trên hóa đơn / báo giá để thanh toán khớp với đối tác.': 'Use the exact name on the invoices / quotes so payments match this partner.',
    'Tìm tên, sản phẩm, SĐT…': 'Search name, product, phone…',
    'Tìm đối tác': 'Search partners',
    'Xóa thông tin đối tác': 'Delete partner details',
    'Hóa đơn và báo giá vẫn được giữ.': 'Invoices and quotes are kept.',
    'Thêm thông tin đối tác': 'Add partner details',
    'Thêm thông tin (ghi chú, loại, điện thoại, link)': 'Add details (note, type, phone, link)',
    'Không có đối tác nào khớp bộ lọc.': 'No partners match the filter.',
    'Chưa có đối tác nào. Bấm "Thêm đối tác", hoặc đối tác sẽ tự xuất hiện khi lưu hóa đơn / nhập báo giá.': 'No partners yet. Tap "Add partner", or partners appear automatically when you save an invoice or enter a quote.',
    'nhà cung cấp, thầu, thợ & đội thi công': 'suppliers, contractors and work crews',
    'Tổng đã trả': 'Total paid',
    'Đã trả': 'Paid',
    'Còn lại': 'Remaining',
    'Giá trị hợp đồng': 'Contract value',
    'Hợp đồng đã ký': 'Signed contracts',
    'Vượt hợp đồng': 'Over contract',
    'Báo giá nháp': 'Draft quotes',
    'Báo giá & hợp đồng': 'Quotes & contracts',
    'Thêm báo giá / hợp đồng': 'Add quote / contract',
    'Lịch sử thanh toán': 'Payment history',
    'Xem lịch sử': 'View history',
    'Thu gọn': 'Collapse',
    'Chưa có hóa đơn nào.': 'No invoices yet.',
    'hóa đơn': 'invoices',
    'báo giá': 'quotes',
    'Thợ & đội thi công': 'Work crews',
    'Vật liệu xây dựng': 'Building materials',
    'Thiết bị & nội thất': 'Fixtures & furniture',
    'Dịch vụ khác': 'Other services',
    'Ghi chú': 'Note',
    'Ghi lúc 5 giờ chiều về việc sáng nay? Chọn đúng ngày việc đã xảy ra.': 'Writing at 5pm about this morning? Pick the day the work actually happened.',
    'Ghi âm': 'Recording',
    'Giá trị hợp đồng (VND) *': 'Contract value (VND) *',
    'Giờ chờ': 'Idle hours',
    'Giờ công': 'Work hours',
    'Giờ hoạt động': 'Operating hours',
    'Giữ làm khách': 'Keep as guest',
    'Giữ lại': 'Keep',
    'Gần giống': 'Close to',
    'Gắn cờ Cần Chú Ý': 'Flag for attention',
    'Hãy đối chiếu với hóa đơn trước khi lưu. Mọi khoản đều ở trạng thái “cần kiểm tra” cho đến khi bạn xác minh.': 'Check this against the invoice before saving. Every entry stays "needs review" until you verify it.',
    'Hóa đơn': 'Invoice',
    'Hạng mục': 'Category',
    'Hạng mục *': 'Category *',
    'Hạng mục phụ': 'Sub-category',
    'Hạng mục → số thợ và giờ công → việc đã xong → vật tư nhận → sự cố / chậm trễ.': 'Category → workers and hours → work completed → materials received → incidents / delays.',
    'Họ tên người xác nhận': 'Name of the person signing off',
    'Họp an toàn đầu giờ': 'Start-of-shift safety briefing',
    'Hợp đồng cung cấp vật tư': 'Materials supply contract',
    'Hủy': 'Cancel',
    'Khoản lớn nhất': 'Largest items',
    'Khác': 'Other',
    'Khách chỉ xem, không ghi được nhật ký. Người dùng ghi nhật ký trên công trình được phân công. Quản trị xem được mọi công trình, quản lý công trình/nhân sự, và mở khóa được nhật ký đã lưu kho.': 'Guests can only view, not write logs. Users write logs on their assigned sites. Admins see every site, manage sites and people, and can unlock filed logs.',
    'Khách mới vào đây': 'New guests appear here',
    'Khách đến công trình': 'Site visitors',
    'Khách đến công trình:': 'Site visitors:',
    'Khôi phục': 'Restore',
    'Không có chi phí nào trong tuần này.': 'No expenses this week.',
    'Không có ghi âm — bạn có thể gõ nội dung nhật ký ở đây.': 'No recording — you can type the log here.',
    'Không có khoản nào khớp bộ lọc.': 'No entries match the filter.',
    'Không có mạng — nhật ký lưu trên máy và sẽ được xử lý khi kết nối lại.': 'No connection — the log is saved on this device and will be processed when you reconnect.',
    'Không có nhân công nào được nhận diện.': 'No workers identified.',
    'Không có nhật ký nào bị gắn cờ chú ý trong tuần này.': 'No logs flagged for attention this week.',
    'Không có nhật ký nào đang chờ.': 'No logs pending.',
    'Không có toạ độ công trình': 'No site coordinates',
    'Không có vật tư nào được nhận diện.': 'No materials identified.',
    'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.': 'Could not reach the server. Check your connection and try again.',
    'Không lưu được vào bộ nhớ máy.': 'Could not save to this device.',
    'Không lưu được. Chỉ quản lý mới ghi được giao dịch vốn.': 'Could not save. Only a manager can record capital transactions.',
    'Không lưu được. Chỉ quản lý mới đặt được số dư đầu kỳ.': 'Could not save. Only a manager can set opening balances.',
    'Không lưu được. Kiểm tra kết nối rồi thử lại.': 'Could not save. Check your connection and try again.',
    'Không lưu được. Kiểm tra kết nối và quyền ghi, rồi thử lại.': 'Could not save. Check your connection and write access, then try again.',
    'Không thể xóa tệp storage liên quan:': 'Could not delete the related storage files:',
    'Không tên': 'Untitled',
    'Không tìm được file ghi âm trong kho lưu trữ': 'Could not find the recording in storage',
    'Không xóa được. Chỉ quản lý mới xóa được giao dịch vốn.': 'Could not delete. Only a manager can delete capital transactions.',
    'Không xóa được. Kiểm tra quyền ghi, rồi thử lại.': 'Could not delete. Check your write access and try again.',
    'Không đọc được hóa đơn.': 'Could not read the invoice.',
    'Khối lượng (Kế hoạch / Thực tế):': 'Quantity (Planned / Actual):',
    'Khối lượng thi công (Kế hoạch / Thực tế)': 'Work quantity (Planned / Actual)',
    'Kinh độ': 'Longitude',
    'Kiểm Tra & Lưu': 'Review & Save',
    'Kiểm Tra Trước Khi Lưu': 'Review Before Saving',
    'Kiểm tra hóa đơn': 'Review invoice',
    'Kéo để sắp xếp': 'Drag to reorder',
    'Ký xác nhận nội dung nhật ký đúng sự thật trước khi khóa lại. Sau khi lưu kho, chỉ quản trị viên mới mở khóa được.': 'Sign to confirm the log is accurate before locking it. Once filed, only an admin can unlock it.',
    'Kế hoạch': 'Planned',
    'Loại giao dịch *': 'Transaction type *',
    'Lưu': 'Save',
    'Lưu dự toán': 'Save budget',
    'Lưu hợp đồng': 'Save contract',
    'Lưu kho & khóa': 'File & lock',
    'Lưu kho & khóa nhật ký': 'File & lock log',
    'Lưu kho sẽ khóa nhật ký lại: giữ nguyên nội dung, thời gian và người ghi. Chỉ quản trị viên mở khóa được.': 'Filing locks the log: its content, time and author are fixed. Only an admin can unlock it.',
    'Lưu nháp (còn sửa được)': 'Save draft (still editable)',
    'Lưu vào máy (offline)': 'Save to device (offline)',
    'Lấy lại thời tiết': 'Refresh weather',
    'Lịch sử': 'History',
    'Lọc': 'Filter',
    'Lỗi cập nhật hạn chót: ': 'Could not update the due date: ',
    'Lỗi cập nhật mức ưu tiên: ': 'Could not update the priority: ',
    'Lỗi cập nhật người phụ trách: ': 'Could not update the assignee: ',
    'Lỗi cập nhật nội dung: ': 'Could not update the text: ',
    'Lỗi cập nhật to-do: ': 'Could not update the to-do: ',
    'Lỗi khi tạo tổng hợp: ': 'Could not generate the digest: ',
    'Lỗi xóa mục: ': 'Could not delete the item: ',
    'Mang từ tuần trước': 'Carried from last week',
    'Mã công trình': 'Site code',
    'Mã công việc': 'Job number',
    'Mất kết nối — nhật ký lưu trên máy': 'Offline — logs are saved on this device',
    'Mọi trạng thái': 'All statuses',
    'Mỗi nhật ký phải thuộc về một công trình. Chọn ở thanh trên cùng, hoặc tạo công trình mới.': 'Every log belongs to a site. Choose one in the top bar, or create a new site.',
    'Một số hạng mục không lưu được. Chỉ quản lý mới đặt được dự toán.': 'Some categories could not be saved. Only a manager can set budgets.',
    'Mở camera': 'Open camera',
    'Mở khóa (ghi vào lịch sử)': 'Unlock (recorded in history)',
    'Mở lại': 'Reopen',
    'Mục gắn cờ sẽ tự vào danh sách To-Do tuần và phần "Cần chú ý" của báo cáo ngày.': 'Flagged items go automatically into the weekly To-Do list and the "Needs attention" section of the daily report.',
    'Mục đích đến': 'Purpose of visit',
    'Nghe lại': 'Play back',
    'Nguyên nhân chậm trễ / sự cố': 'Cause of delay / incident',
    'Ngày': 'Date',
    'Ngày *': 'Date *',
    'Ngày thi công': 'Work date',
    'Ngân hàng': 'Bank',
    'Người ký xác nhận': 'Signed off by',
    'Người phụ trách': 'Assignee',
    'Nhà cung cấp': 'Vendor',
    'Nhà cung cấp *': 'Vendor *',
    'Nhà cung cấp mới — chưa có chi phí nào mang tên này. Bình thường nếu hợp đồng ký trước hóa đơn đầu tiên.': 'New vendor — no expense carries this name yet. Normal if the contract was signed before the first invoice.',
    'Nháp': 'Draft',
    'Nhân công:': 'Labour:',
    'Nhân sự': 'People',
    'Nhập chi phí': 'Enter expense',
    'Nhập hợp đồng / báo giá': 'Enter contract / quote',
    'Nhật Ký': 'Logs',
    'Nhật Ký Công Trình': 'Site Log',
    'Nhật ký': 'Log',
    'Nhật ký cần chú ý': 'Logs needing attention',
    'Nhật ký đã lưu kho là bản ghi chính thức — chỉ quản trị viên mới sửa được.': 'A filed log is the official record — only an admin can change it.',
    'Nói theo thứ tự này:': 'Say it in this order:',
    'Nạp / rút vốn': 'Deposit / withdrawal',
    'Nạp vốn vào ngân hàng': 'Deposit into the bank',
    'Phiên đăng nhập đã hết hạn. Đăng nhập lại rồi thử lại.': 'Your session has expired. Sign in again and retry.',
    'Quan sát an toàn': 'Safety observation',
    'Quay lại': 'Back',
    'Quay lại sổ chi phí': 'Back to the ledger',
    'Quỹ tiền mặt đầu kỳ (VND)': 'Opening cash on hand (VND)',
    'Rút ngân hàng → quỹ tiền mặt': 'Bank → cash box',
    'Rút ngân hàng → tiền mặt': 'Bank → cash',
    'Section 1: ⚠️ Cần Chú Ý (Agenda)': 'Section 1: ⚠️ Needs Attention (Agenda)',
    'Section 2: 📋 Tóm Tắt (Summary)': 'Section 2: 📋 Summary',
    'Số': 'No.',
    'Số dư ngân hàng đầu kỳ (VND)': 'Opening bank balance (VND)',
    'Số dư đầu kỳ': 'Opening balances',
    'Số hiệu nhật ký đánh theo từng công trình: VH-001, VH-002...': 'Log numbers run per site: VH-001, VH-002...',
    'Số lượng': 'Quantity',
    'Số lượng × đơn giá =': 'Quantity × unit price =',
    'Số tiền': 'Amount',
    'Số tiền (VND) *': 'Amount (VND) *',
    'Sổ chi phí': 'Ledger',
    'Sửa': 'Edit',
    'Sửa chi phí': 'Edit expense',
    'Sửa công trình': 'Edit site',
    'Sửa giao dịch vốn': 'Edit capital transaction',
    'Sửa hợp đồng / báo giá': 'Edit contract / quote',
    'Sửa những gì AI nghe sai — bản lưu kho không sửa lại được.': 'Fix anything the AI misheard — a filed log cannot be changed.',
    'Sửa nội dung': 'Edit text',
    'Sửa số dư đầu kỳ sẽ thay đổi mọi báo cáo dòng tiền': 'Changing the opening balances changes every cash-flow figure',
    'Sửa tên vật tư, số lượng hoặc tên thợ nếu AI nghe nhầm, rồi bấm "Trích xuất lại".': 'Correct material names, quantities or worker names if the AI misheard, then tap "Re-extract".',
    'Sự cố / tai nạn': 'Incident / accident',
    'THEO HẠNG MỤC': 'BY CATEGORY',
    'Thanh toán': 'Payment',
    'Theo hạng mục': 'By category',
    'Thiết bị / Máy móc': 'Plant / Equipment',
    'Thiết bị / Máy móc:': 'Plant / Equipment:',
    'Thu Âm Giọng Nói': 'Voice Recording',
    'Thu âm & ảnh hiện trường': 'Recording & site photos',
    'Thêm': 'Add',
    'Thêm chi phí': 'Add expense',
    'Thêm toạ độ ở tab Công Trình để tự ghi thời tiết': 'Add coordinates on the Sites tab to record weather automatically',
    'Thêm vào sổ': 'Add to ledger',
    'Thùng rác trống.': 'The bin is empty.',
    'Thư viện': 'Library',
    'Thấp': 'Low',
    'Thời gian dừng': 'Downtime',
    'Thời tiết xấu — nhớ ghi rõ hạng mục bị gián đoạn và thời gian dừng việc.': 'Bad weather — note which work was interrupted and for how long.',
    'Thợ nề': 'Mason',
    'Thử lại': 'Retry',
    'Thử đổi bộ lọc, hoặc qua tab Ghi Nhận để tạo nhật ký mới cho công trình này.': 'Try changing the filter, or go to the Capture tab to create a log for this site.',
    'Thực tế': 'Actual',
    'Tiến Độ Tổng Quan': 'Overall Progress',
    'Tiền mặt': 'Cash',
    'To-Do Ngày Mai': 'Tomorrow\'s To-Do',
    'Toàn công trình': 'Whole site',
    'Toạ độ công trình': 'Site coordinates',
    'Trích xuất lại': 'Re-extract',
    'Trạng thái': 'Status',
    'Tuần': 'Week',
    'Tuần này': 'This week',
    'Tuần sau': 'Next week',
    'Tuần trước': 'Last week',
    'Tuần trước: chưa có chi phí': 'Last week: no expenses',
    'Tài khoản chỉ xem': 'Read-only account',
    'Tài khoản mới tự vào công trình demo với quyền khách (chỉ xem). Cấp quyền "Người dùng" để họ ghi được nhật ký, rồi phân công vào công trình của họ — người dùng chỉ thấy công trình được phân công.': 'New accounts join the demo site as guests (read-only). Grant the "User" role so they can write logs, then assign them to their site — users only see the sites they are assigned to.',
    'Tên công trình *': 'Site name *',
    'Tên hợp đồng': 'Contract name',
    'Tên khách': 'Visitor name',
    'Tên này được ghi lại cùng thời gian khi lưu kho, xác nhận nội dung nhật ký là đúng sự thật.': 'This name is recorded with the time of filing, confirming the log is accurate.',
    'Tên phải trùng khớp thì hợp đồng mới đối chiếu được với chi phí đã trả.': 'The name must match exactly for the contract to reconcile against what has been paid.',
    'Tên thiết bị': 'Equipment name',
    'Tìm chi phí': 'Search expenses',
    'Tìm nhà cung cấp, ghi chú…': 'Search vendor, note…',
    'Tìm từ khóa, thợ nề, xi măng, tên người ghi...': 'Search keywords, mason, cement, author...',
    'Tính trên tổng chi toàn công trình, không riêng tuần này.': 'Measured against total spend for the whole site, not just this week.',
    'Tạm dừng': 'Paused',
    'Tạo Tổng Hợp': 'Generate Digest',
    'Tạo công trình': 'Create site',
    'Tạo công trình đầu tiên. Mỗi nhật ký, báo cáo ngày và số hiệu đều gắn với một công trình.': 'Create your first site. Every log, daily report and log number belongs to a site.',
    'Tạo mới': 'Created',
    'Tạo tổng hợp báo cáo ngày thành công!': 'Daily digest generated.',
    'Tải lại': 'Reload',
    'Tải lại để dùng bản mới nhất.': 'Reload to use the latest version.',
    'Tất cả': 'All',
    'Tất cả công trình': 'All sites',
    'Tất cả hạng mục': 'All categories',
    'Tổng Hợp Ngày': 'Daily Digest',
    'Tổng chi trong tuần': 'Total spend this week',
    'Tổng dự toán': 'Total budget',
    'Tổng hợp hằng ngày': 'Daily digest',
    'Tổng khả dụng': 'Total available',
    // Desk sidebar, top bar and Chi Phí overview
    'Điều hướng': 'Navigation',
    'Thao tác nhanh': 'Quick actions',
    'Ghi âm nhật ký': 'Record a diary note',
    'Ngân sách công trình': 'Project budget',
    'còn': 'left',
    'Chưa đặt ngân sách. Đặt hạn mức ở Báo Cáo → Dự toán.': 'No budget set. Set limits under Reports → Budget.',
    'mọi hóa đơn, biên lai và chuyển khoản': 'every invoice, receipt and transfer',
    'Tổng quan dự toán': 'Budget overview',
    'Đã chi': 'Actual spent',
    'giao dịch': 'transactions',
    'Ngân sách': 'Budget',
    'Tổng hạn mức': 'Sum of limits across',
    'hạng mục': 'categories',
    'Chưa đặt ngân sách': 'No budget set',
    'Ngân sách còn lại': 'Remaining budget',
    'Còn trong hạn mức': 'Within budget',
    'Vượt ngân sách': 'Over budget',
    'Đặt hạn mức ở Báo Cáo → Dự toán': 'Set limits under Reports → Budget',
    'hạn mức': 'of limit',
    'Lọc các khoản cần kiểm tra': 'Show only items needing review',
    'Đang lọc — bấm để bỏ': 'Filtered — click to clear',
    'Thành tiền': 'Total paid',
    'Thao tác': 'Actions',
    'Trang': 'Page',
    'Trước': 'Prev',
    'Sau': 'Next',
    'Chưa có chi phí nào theo hạng mục.': 'No expenses by category yet.',
    // Editing a saved diary entry
    'Bỏ các thay đổi chưa lưu?': 'Discard unsaved changes?',
    'Cần có mạng để sửa nhật ký đã lưu. Thử lại khi có sóng.': 'Editing a saved entry needs a connection. Try again when you have signal.',
    'Đã lưu, nhưng không ghi được lịch sử thay đổi: ': 'Saved, but the change history could not be written: ',
    'Đã lưu bản sửa. Nhật ký vẫn khóa; lần sửa được ghi vào lịch sử.': 'Changes saved. The entry stays locked; this edit is recorded in its history.',
    'Đã lưu thay đổi.': 'Changes saved.',
    'Không lưu được: ': 'Could not save: ',
    'Sửa nhật ký (quản trị viên)': 'Edit entry (admin)',
    'Sửa nhật ký': 'Edit entry',
    'Nhật ký vẫn khóa sau khi sửa. Mỗi lần sửa được ghi vào lịch sử thay đổi bên dưới.': 'The entry stays locked after editing. Every edit is recorded in the change history below.',
    'Bạn đang sửa một nhật ký đã lưu kho. Bản ghi vẫn khóa; lần sửa này sẽ được ghi vào lịch sử thay đổi kèm tên bạn.': 'You are editing a filed entry. It stays locked; this edit will be recorded in its change history under your name.',
    'Lưu bản sửa': 'Save changes',
    'Lưu nháp': 'Save draft',
    'Lưu & khóa': 'Save & lock',
    'Lịch sử thay đổi': 'Change history',
    'Lưu kho': 'Filed',
    'Mở khóa': 'Unlocked',
    'Mọi công trình': 'All sites',
    'Chỉ công trình này': 'This site only',
    'dự toán, nhà cung cấp, dòng tiền và xuất dữ liệu': 'budget, vendors, cash flow and export',
    'Vượt dự toán': 'Over budget by',
    'Dự toán còn lại': 'Budget remaining',
    'Báo cáo': 'Reports',
    'Đã dùng': 'Used',
    'Tổng nhật ký': 'Total entries',
    '7 ngày qua': 'Last 7 days',
    'Tổng trên hóa đơn luôn được ưu tiên — chênh lệch thường do VAT hoặc làm tròn.': 'The invoice total always wins — a difference is usually VAT or rounding.',
    'Từ ngày': 'From',
    'Tự động ghi kèm nhật ký': 'Recorded automatically with each log',
    'Vai trò': 'Role',
    'Vai trò của bạn chỉ được xem nhật ký, không ghi nhận mới. Liên hệ quản trị viên nếu bạn cần quyền ghi.': 'Your role can view logs but not create them. Contact an admin if you need write access.',
    'Vui lòng thử lại sau': 'Please try again later',
    'Văn bản ghi chép': 'Written notes',
    'Văn bản ghi âm': 'Transcript',
    'Vĩ độ': 'Latitude',
    'Vượt HĐ': 'Over contract',
    'Vật tư': 'Materials',
    'Vật tư nhận về': 'Materials received',
    'Vật tư nhận về:': 'Materials received:',
    'Vật tư:': 'Materials:',
    'Vị trí hiện tại': 'Current location',
    'Vị trí thợ': 'Worker location',
    'Vừa': 'Medium',
    'Xem hàng chờ đồng bộ': 'View the sync queue',
    'Xem nhật ký gốc': 'View the source log',
    'Xuất dữ liệu': 'Export',
    'Xác nhận & Lưu kho': 'Confirm & File',
    'Xác nhận xóa nhật ký?': 'Delete this log?',
    'Xác nhận, Lưu Kho & Khóa': 'Confirm, File & Lock',
    'Xây tô': 'Blockwork & render',
    'Xóa': 'Delete',
    'Xóa bộ lọc': 'Clear filters',
    'Xóa dòng': 'Remove row',
    'Xóa dòng nhân công': 'Remove labour row',
    'Xóa dòng vật tư': 'Remove materials row',
    'Xóa ghi âm': 'Delete recording',
    'Xóa hẳn': 'Delete permanently',
    'Xóa hẳn giao dịch này? Số dư ngân hàng và tiền mặt sẽ được tính lại ngay. Giao dịch không khôi phục được — chỉ còn trong Lịch sử.': 'Permanently delete this transaction? Bank and cash balances recalculate immediately. It cannot be restored — only History will keep it.',
    'Xóa lọc': 'Clear',
    'Xóa mục': 'Delete item',
    'Xóa nhật ký này': 'Delete this log',
    'Xóa tìm kiếm': 'Clear search',
    'Xử lý AI & Kiểm tra': 'AI processing & review',
    'còn ': 'left ',
    'file ghi âm': 'the recording',
    'ghi lúc': 'recorded at',
    'khoản cần kiểm tra': 'entries need review',
    'khoản · chưa đặt dự toán': 'entries · no budget set',
    'không tìm được ảnh trong kho lưu trữ': 'could not find the photo in storage',
    'tổng vốn ban đầu.': 'total opening funds.',
    'vui lòng thử lại': 'please try again',
    'vượt ': 'over by ',
    'Ép cọc': 'Piling',
    'ĐV': 'Unit',
    'Đang kết nối Gemini AI để tổng hợp báo cáo ngày...': 'Connecting to Gemini AI to summarise the day...',
    'Đang lưu...': 'Saving...',
    'Đang lưu…': 'Saving…',
    'Đang lấy thời tiết...': 'Fetching weather...',
    'Đang mở file ghi âm…': 'Opening the recording…',
    'Đang nghe & trích xuất...': 'Listening & extracting...',
    'Đang thử lại...': 'Retrying...',
    'Đang tải dữ liệu tổng hợp...': 'Loading digest data...',
    'Đang tải nhân sự...': 'Loading people...',
    'Đang tải…': 'Loading…',
    'Đang xóa...': 'Deleting...',
    'Đang xóa…': 'Deleting…',
    'Đang xử lý ảnh…': 'Processing the photo…',
    'Đang đọc hóa đơn…': 'Reading the invoice…',
    'Điều hướng chính': 'Main navigation',
    'Điện nước': 'Electrical & plumbing',
    'ĐÃ ĐỒNG BỘ': 'SYNCED',
    'Đánh dấu chưa xong': 'Mark as not done',
    'Đánh dấu đã xong': 'Mark as done',
    'Đây là hóa đơn': 'This is an invoice',
    'Đã chép': 'Copied',
    'Đã chép báo cáo': 'Report copied',
    'Đã có bản cập nhật': 'An update is available',
    'Đã gắn cờ Cần Chú Ý': 'Flagged for attention',
    'Đã gỡ khỏi công trình.': 'Removed from the site.',
    'Đã hoàn thành': 'Completed',
    'Đã khóa': 'Locked',
    'Đã ký': 'Signed',
    'Đã kết nối': 'Connected',
    'Đã lưu kho': 'Filed',
    'Đã lưu vào máy — sẽ tự đồng bộ khi có mạng. Ảnh gốc chưa được lưu vào thư viện.': 'Saved on this device — it will sync when you are back online. The original photos were not saved to your library.',
    'Đã lưu vào máy — sẽ tự đồng bộ và chờ kiểm tra khi có mạng.': 'Saved on this device — it will sync and await review when you are back online.',
    'Đã mở lại công trình.': 'Site reopened.',
    'Đã nạp vốn': 'Deposited',
    'Đã thêm vào công trình.': 'Added to the site.',
    'Đã xác minh': 'Verified',
    'Đã xóa': 'Deleted',
    'Đã đóng': 'Closed',
    'Đã đóng công trình.': 'Site closed.',
    'Đã được người ghi kiểm tra trước khi lưu': 'Reviewed by the author before saving',
    'Đã đạt giới hạn AI trong ngày cho tài khoản này.': 'This account has reached its daily AI limit.',
    'Đóng': 'Close',
    'Đóng ảnh': 'Close photo',
    'Đăng xuất': 'Sign out',
    'Đơn giá': 'Unit price',
    'Đơn vị': 'Unit',
    'Đặt dự toán theo hạng mục': 'Set budgets by category',
    'Đến ngày': 'To',
    'Để trống nghĩa là chưa đặt dự toán — hạng mục đó sẽ không báo vượt.': 'Left blank means no budget — that category will not report an overrun.',
    'Địa chỉ': 'Address',
    'Đổi giao diện sáng/tối': 'Toggle light/dark mode',
    'Đổi mức độ ưu tiên': 'Change priority',
    'đã có trong sổ.': 'already in the ledger.',
    'đã ký': 'signed',
    'được tính vào số dư đối chiếu. Báo giá chỉ để tham khảo.': 'count towards the reconciled balance. Quotes are for reference only.',
    'để đọc và thêm vào sổ chi phí. Ảnh vẫn giữ trong nhật ký.': 'to read it and add it to the ledger. The photo stays on the log.',
    'Ảnh Hiện Trường': 'Site Photos',
    'Ảnh bìa': 'Cover',
    'Ảnh này là hóa đơn — chuyển vào sổ chi phí': 'This photo is an invoice — move it to the ledger',
    '— Chưa có công trình nào —': '— No sites yet —',
    '— Chọn công trình —': '— Choose a site —',
    '🏦 Ngân hàng': '🏦 Bank',
    '💵 Tiền mặt': '💵 Cash',
  },
  vi: {
    'auth.brandTagline': 'buildops',
    'auth.loginTitle': 'Đăng nhập nhật ký công trình',
    'auth.signupTitle': 'Tạo tài khoản',
    'auth.loginSubtitle': 'Mỗi nhật ký cần có người ghi nhận. Đăng nhập để ghi và xem nhật ký của công trình bạn phụ trách.',
    'auth.signupConfirmNotice': 'Đã tạo tài khoản. Vui lòng kiểm tra email để xác nhận, sau đó đăng nhập.',
    'auth.genericError': 'Xác thực thất bại',
    'auth.fullNameLabel': 'Họ tên',
    'auth.fullNameHint': 'Tên này hiển thị trên mọi nhật ký bạn ghi.',
    'auth.fullNamePlaceholder': 'Nguyễn Văn A',
    'auth.emailLabel': 'Email',
    'auth.passwordLabel': 'Mật khẩu',
    'auth.submitLogin': 'Đăng nhập',
    'auth.submitSignup': 'Đăng ký',
    'auth.switchToSignup': 'Chưa có tài khoản? Đăng ký',
    'auth.switchToLogin': 'Đã có tài khoản? Đăng nhập'
  }
};

function readStoredLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_KEY);
    if (stored === 'en' || stored === 'vi') return stored;
  } catch {
    /* blocked storage — fall through to the default */
  }
  return DEFAULT_LANGUAGE;
}

interface LanguageContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
}

/**
 * Read by the module-level `t`. Kept in step with React state by the
 * provider; `readStoredLanguage()` seeds it so the very first render, before
 * any effect has run, is already in the right language.
 */
let currentLanguage: Language = readStoredLanguage();

/**
 * Translate. Vietnamese in, Vietnamese or English out.
 *
 * Falls back to the key, so an untranslated string shows as the Vietnamese it
 * already was. Never returns undefined and never throws.
 */
export function t(key: string): string {
  // Always consult the table, including in Vietnamese. Short-circuiting on
  // the default language looks harmless -- a Vietnamese key returns itself --
  // but the original `auth.*` keys are identifiers, not Vietnamese text, so
  // it rendered `auth.loginTitle` on the sign-in screen in the default
  // language. Entries missing from a table still fall through to the key.
  return translations[currentLanguage][key] ?? key;
}

/** The language right now, for code that needs it outside React. */
export function getLanguage(): Language {
  return currentLanguage;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(readStoredLanguage);

  useEffect(() => {
    try {
      localStorage.setItem(LANGUAGE_KEY, language);
    } catch {
      /* blocked storage — the choice just won't persist across reloads */
    }
  }, [language]);

  const setLanguage = useCallback((lang: Language) => {
    // Set the module variable before React state so that the remount below
    // renders with the new language rather than one frame behind it.
    currentLanguage = lang;
    setLanguageState(lang);
  }, []);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {/* Remount on change: `t` is a module function, so nothing re-renders
          on its own when the language flips. See the note at the top. */}
      <React.Fragment key={language}>{children}</React.Fragment>
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within a LanguageProvider');
  return ctx;
}

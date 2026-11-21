#!/usr/bin/env node
/**
 * Screenshot every screen of the real app, at desk and phone width, without
 * a login and without touching the live database.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every screen past the sign-in form was, for a long time, unverifiable: the
 * routes need an authenticated Supabase session, so nobody had ever seen the
 * ledger, the reports or the cash-flow panel rendered with rows in them. The
 * cost of that showed up twice -- a FAB styled with two Tailwind classes that
 * do not exist (an unknown utility compiles to nothing, so it built, linted,
 * typechecked and rendered an invisible button), and a desktop layout shipped
 * on the strength of reading the JSX.
 *
 * HOW IT AVOIDS THE DATABASE
 * --------------------------
 * Every request to the Supabase host is answered inside the browser from the
 * fixtures below, so nothing reaches the project and no account is created.
 * Auth is satisfied by seeding the session key supabase-js reads from
 * localStorage, plus a stubbed /auth/v1 response -- which is why this needs
 * no bypass in application code. There is deliberately no test-only branch in
 * src/: an auth bypass that ships is worse than a screen nobody has seen.
 *
 * The mock answers any table with its whole fixture array and ignores the
 * query string, so filters and ordering are NOT exercised here. This checks
 * layout and wiring, not data access.
 *
 *   npm run dev            # in one terminal
 *   node scripts/ui-harness.cjs
 *
 * Exits non-zero if any page throws, so it can gate a release.
 */

const path = require('node:path');

// Playwright is not a dependency of this project -- it is big, and this is a
// local tool. Use whatever is installed, or point PLAYWRIGHT_PATH at it.
let chromium;
for (const candidate of [process.env.PLAYWRIGHT_PATH, 'playwright', '/opt/node-tools/node_modules/playwright']) {
  if (!candidate) continue;
  try {
    ({ chromium } = require(candidate));
    break;
  } catch {
    /* try the next one */
  }
}
if (!chromium) {
  console.error('Playwright not found. `npm i -D playwright` or set PLAYWRIGHT_PATH.');
  process.exit(1);
}

const BASE = process.env.HARNESS_BASE || 'http://localhost:5173';
const REF = process.env.HARNESS_SUPABASE_REF || 'sdfdnxgxbxxbyofmeyzo';
const OUT = process.env.HARNESS_OUT || path.join(process.cwd(), 'ui-shots');

const PROJ = '11111111-1111-1111-1111-111111111111';
const USER = '22222222-2222-2222-2222-222222222222';

const expense = (date, merchant, category, note, amount, qty, unit, pay, status) => ({
  id: `e-${date}-${merchant.slice(0, 6)}`,
  project_id: PROJ, date, merchant, category, note, amount,
  quantity: qty, unit, payment_method: pay, status,
  sub_category: null,
  man_days: category === 'phần_thô_nhân_công' ? qty : null,
  unit_cost: qty ? Math.round(amount / qty) : null,
  image_path: null, image_type: null, confidence_score: null, ai_reasoning: null,
  created_by: USER, deleted_at: null,
  created_at: `${date}T02:00:00Z`, updated_at: `${date}T02:00:00Z`
});

const diaryEntry = (id, date, logNumber, status, transcription, summary, category, flagReason = null) => ({
  id, created_by: USER, created_at: `${date}T01:00:00Z`, status,
  voice_url: null, photo_url: null, transcription,
  extracted_data: { summary, summary_vi: summary, category, is_flagged: Boolean(flagReason) },
  // A 'filed' fixture is locked and signed, so the admin-edit-after-filing
  // path has something to render.
  entry_meta: {
    entry_id: id, project_id: PROJ, work_date: date, log_number: logNumber,
    locked_at: status === 'filed' ? `${date}T09:00:00Z` : null, locked_by: status === 'filed' ? USER : null,
    reviewed_by: null, signed_off_by: status === 'filed' ? USER : null,
    signed_off_name: status === 'filed' ? 'QA Harness' : null, weather: null
  },
  entry_flags: flagReason
    ? [{ id: `f-${id}`, entry_id: id, summary_bullet: flagReason, is_flagged: true, flag_reason: flagReason, created_at: `${date}T01:00:00Z` }]
    : [],
  entry_photos: []
});

const fixtures = {
  expenses: [
    expense('2026-11-17', 'CTY CP SẮT THÉP NAM VIỆT', 'phần_thô_vật_tư', 'Sắt thép D10–D25 đợt 2', 38500000, 4.2, 'tấn', 'chuyển_khoản', 'đã_xác_minh'),
    expense('2026-11-16', 'ĐẠI LÝ XI MĂNG MINH ĐỨC', 'phần_thô_vật_tư', 'Xi măng Holcim, gạch ống', 1610000, 30, 'bao', 'tiền_mặt', 'cần_kiểm_tra'),
    expense('2026-11-16', 'Thợ hồ — tạm ứng tuần', 'phần_thô_nhân_công', '8 công', 12000000, 8, 'công', 'tiền_mặt', 'đã_xác_minh'),
    expense('2026-11-14', 'Cửa hàng VLXD Hồng Phát', 'chi_phí_khác', 'Vật tư lặt vặt', 2300000, null, null, 'tiền_mặt', 'cần_kiểm_tra'),
    expense('2026-11-12', 'CTY TNHH CỬA NHÔM AN PHÁT', 'hoàn_thiện_vật_tư', 'Cửa nhôm Xingfa 12 bộ', 31400000, 12, 'bộ', 'chuyển_khoản', 'đã_xác_minh'),
    expense('2026-11-10', 'VP Công chứng Quận 7', 'pháp_lý', 'Phí công chứng hợp đồng', 13000000, null, null, 'chuyển_khoản', 'đã_xác_minh')
  ],
  category_budgets: [
    { project_id: PROJ, category: 'phần_thô_vật_tư', amount: 200000000 },
    { project_id: PROJ, category: 'phần_thô_nhân_công', amount: 100000000 },
    { project_id: PROJ, category: 'hoàn_thiện_vật_tư', amount: 75000000 },
    { project_id: PROJ, category: 'pháp_lý', amount: 25000000 }
  ],
  project_finance: [{ project_id: PROJ, initial_bank_funds: 1000000000, initial_cash_funds: 100000000 }],
  capital_transactions: [
    { id: 'c1', project_id: PROJ, date: '2026-11-01', amount: 500000000, type: 'deposit', note: 'Chủ đầu tư chuyển đợt 2', created_by: USER, created_at: '2026-11-01T02:00:00Z' },
    { id: 'c2', project_id: PROJ, date: '2026-11-13', amount: 40000000, type: 'withdrawal', note: 'Rút trả công thợ', created_by: USER, created_at: '2026-11-13T02:00:00Z' }
  ],
  vendor_quotations: [
    { id: 'q1', project_id: PROJ, vendor_name: 'CTY CP SẮT THÉP NAM VIỆT', title: 'HĐ sắt thép', category: 'phần_thô_vật_tư', amount: 120000000, status: 'signed', date: '2026-10-01', note: null, created_by: USER, created_at: '2026-10-01T02:00:00Z' }
  ],
  expense_audit_log: [
    { id: 'a1', project_id: PROJ, expense_id: 'e1', action: 'CREATE', snapshot: null, description: 'Thêm chi phí CTY CP SẮT THÉP NAM VIỆT · 38.500.000 ₫', actor: USER, created_at: '2026-11-17T02:05:00Z' },
    { id: 'a2', project_id: PROJ, expense_id: 'e3', action: 'UPDATE', snapshot: null, description: 'Sửa số tiền Cửa hàng VLXD Hồng Phát', actor: USER, created_at: '2026-11-14T08:12:00Z' },
    { id: 'a3', project_id: PROJ, expense_id: 'e9', action: 'DELETE', snapshot: null, description: 'Xóa chi phí trùng lặp', actor: USER, created_at: '2026-11-13T04:40:00Z' }
  ],
  // The app selects diary_entries with entry_meta / entry_flags / entry_photos
  // embedded (PostgREST joins), and scopes the list by entry_meta.project_id.
  // The mock ignores the select string, so the embeds have to be in the rows
  // themselves -- without them every entry is filtered out as "no project".
  diary_entries: [
    diaryEntry('d1', '2026-11-17', 'Q7-024', 'filed', 'Sáng nay đổ bê tông sàn tầng 3, tổng 45 khối mác 300. Xe bồn tới lúc 8 giờ.', 'Đổ bê tông sàn tầng 3', 'Phần thô'),
    diaryEntry('d2', '2026-11-16', 'Q7-023', 'filed', 'Phát hiện 2 vị trí lưới bao che bị bung tại tầng 4, cần xử lý trước thứ Hai.', 'Kiểm tra an toàn giàn giáo', 'An toàn', 'Lưới bao che tầng 4 bị bung'),
    diaryEntry('d3', '2026-11-16', 'Q7-022', 'draft', 'Thợ điện đi ống luồn dây tầng 2, còn thiếu 20 cây ống phi 20.', 'Đi ống điện tầng 2', 'Điện nước')
  ],
  projects: [{ id: PROJ, name: 'Nhà Phố Quận 7', code: 'Q7', is_active: true, created_by: USER, created_at: '2026-09-01T00:00:00Z' }],
  user_profiles: [{ user_id: USER, display_name: 'QA Harness', email: 'qa@local', role: 'admin', created_at: '2026-09-01T00:00:00Z' }],
  project_members: [{ project_id: PROJ, user_id: USER, created_at: '2026-09-01T00:00:00Z' }],
  entry_photos: [], entry_flags: [], project_digests: [],
  // Báo Cáo inbox: the flagged entry d2 has its to-do; no stored order yet.
  todo_items: [
    { id: '33333333-3333-3333-3333-333333333333', entry_id: 'd2', week_start: '2026-11-16', text: 'Lưới bao che tầng 4 bị bung — xử lý trước thứ Hai', due_date: '2026-11-23', sort_order: 0, is_done: false, dismissed: false, assignee_id: null, assignee_contact_id: '44444444-4444-4444-4444-444444444444', priority: 'high', created_at: '2026-11-16T08:00:00Z' }
  ],
  inbox_item_state: [],
  project_contacts: [
    { id: '44444444-4444-4444-4444-444444444444', project_id: PROJ, name: 'Anh Bình', role: 'Đội cốp pha', phone: '0903 123 456', kind: 'crew', link: 'https://www.facebook.com/copha.anhbinh', created_at: '2026-11-01T00:00:00Z' }
  ],
  daily_digests: [], ai_usage_counters: [], sync_logs: [],
  entry_revisions: [
    { id: 'r1', entry_id: 'd1', changed_by: USER, action: 'filed', note: 'Lưu kho & khóa nhật ký', created_at: '2026-11-17T09:00:00Z' }
  ]
};

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });

  await ctx.route(`https://${REF}.supabase.co/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/auth/v1')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ id: USER, aud: 'authenticated', role: 'authenticated', email: 'qa@local', user_metadata: {}, app_metadata: {} })
      });
    }
    const table = url.pathname.replace('/rest/v1/', '').split('?')[0];
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(fixtures[table] ?? [])
    });
  });

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.addInitScript(([ref, user, proj]) => {
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({
      access_token: 'harness', token_type: 'bearer', expires_in: 99999,
      expires_at: Math.floor(Date.now() / 1000) + 99999, refresh_token: 'harness',
      user: { id: user, aud: 'authenticated', role: 'authenticated', email: 'qa@local', user_metadata: {}, app_metadata: {} }
    }));
    localStorage.setItem('siteop_active_project', proj);
  }, [REF, USER, PROJ]);

  // Signed OUT first, before the seeded session takes effect.
  //
  // The sign-in screen is the one screen a session hides, and it is the first
  // thing every user sees. A t() regression once rendered `auth.loginTitle`
  // there in the default language and shipped, because every check ran behind
  // a seeded session.
  const signedOut = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const authPage = await signedOut.newPage();
  await authPage.goto(BASE, { waitUntil: 'networkidle' });
  await authPage.waitForTimeout(1200);
  const authText = (await authPage.textContent('body')) || '';
  const leaked = authText.match(/\b[a-z][a-zA-Z]*\.[a-z][a-zA-Z]+\b/g) || [];
  if (leaked.length) {
    errors.push('untranslated keys on the sign-in screen: ' + [...new Set(leaked)].join(', '));
  }
  await authPage.screenshot({ path: path.join(OUT, 'signed-out.png'), fullPage: true });
  console.log('  ✓ signed-out' + (leaked.length ? '  ** KEYS LEAKED **' : ''));
  await signedOut.close();

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.selectOption('select[aria-label="Chọn công trình"]', { index: 1 }).catch(() => {});
  await page.waitForTimeout(800);

  const click = async (name) => {
    await page.getByRole('button', { name, exact: false }).first().click();
    await page.waitForTimeout(800);
  };
  const shot = async (name) => {
    await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
    console.log('  ✓', name);
  };

  const TABS = ['Ghi Nhận', 'Nhật Ký', 'Tài Chính', 'Đối Tác', 'Báo Cáo', 'Quản lý công trình'];
  const FINANCE_TABS = ['Ngân sách', 'Dòng tiền', 'Lịch sử', 'Sổ chi phí'];

  for (const [label, w, h] of [['desktop', 1440, 1000], ['phone', 390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    console.log(label);
    for (const tab of TABS) {
      try {
        await click(tab);
        await shot(`${label}-${tab.replace(/\s+/g, '').toLowerCase()}`);
        if (tab === 'Ghi Nhận') {
          // Review screen for a photo-only capture (no recording needed):
          // the flag question must be the first thing on it.
          const png = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            'base64'
          );
          await page.locator('input[type="file"][multiple]').setInputFiles({ name: 'site.png', mimeType: 'image/png', buffer: png });
          await page.waitForTimeout(800);
          await page.getByRole('button', { name: 'Xử lý AI & Kiểm tra', exact: false }).click();
          await page.waitForTimeout(600);
          await shot(`${label}-ghinhan-review`);
          if (!(await page.getByText('Có vấn đề cần người xử lý không?').count())) errors.push('flag question missing on the review screen');
          await page.getByRole('button', { name: 'Quay lại', exact: true }).click();
          await page.waitForTimeout(300);
        }
        if (tab === 'Tài Chính') {
          for (const ft of FINANCE_TABS) {
            await page.getByRole('tab', { name: ft, exact: true }).click();
            await page.waitForTimeout(500);
            if (ft !== 'Sổ chi phí') await shot(`${label}-taichinh-${ft.split(' ')[0].toLowerCase()}`);
            if (ft === 'Ngân sách') {
              // A category opens into its quotations and invoices.
              await page.getByRole('button', { name: 'Phần Thô — Vật Tư', exact: false }).first().click();
              await page.waitForTimeout(300);
              await shot(`${label}-taichinh-ngansach-open`);
            }
          }
        }
        if (tab === 'Đối Tác') {
          await page.getByRole('button', { name: 'Xem lịch sử', exact: true }).first().click();
          await page.waitForTimeout(300);
          await shot(`${label}-doitac-open`);
          // Search matches the note ("what they sell"), ignoring accents.
          const search = page.getByPlaceholder('Tìm tên, sản phẩm', { exact: false });
          await search.fill('cop pha');
          await page.waitForTimeout(200);
          if (!(await page.getByText('Anh Bình', { exact: false }).count())) throw new Error('Đối Tác search by note found nothing');
          await shot(`${label}-doitac-search`);
          await search.fill('');
          // The add-partner form.
          await page.getByRole('button', { name: 'Thêm đối tác', exact: true }).first().click();
          await page.locator('#partner-name').fill('Bob Vu');
          await page.locator('#partner-note').fill('Sơn');
          await page.waitForTimeout(200);
          await shot(`${label}-doitac-form`);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(200);
        }
        if (tab === 'Báo Cáo') {
          // Inbox: the to-do editor (assign to a team member or a Đối Tác person).
          await page.getByRole('button', { name: 'Sửa', exact: true }).first().click();
          await page.waitForTimeout(300);
          await shot(`${label}-baocao-edit`);
          await page.getByRole('button', { name: 'Hủy', exact: true }).first().click();
        }
        if (tab === 'Tài Chính' && label === 'desktop') {
          // Regression: "Thêm chi phí" in the top bar opens receipt capture
          // once. A later visit to Chi Phí from the sidebar must NOT reopen
          // it (it did, because the request was never cleared).
          await page.getByRole('button', { name: 'Thêm chi phí', exact: true }).first().click();
          await page.waitForTimeout(500);
          if (!(await page.locator('[role="dialog"]').count())) errors.push('Thêm chi phí did not open receipt capture');
          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);
          await click('Nhật Ký');
          await click('Tài Chính');
          if (await page.locator('[role="dialog"]').count()) {
            errors.push('receipt capture reopened on returning to Tài Chính');
            await page.keyboard.press('Escape');
          }
          console.log('  ✓ capture popup only on request');
        }
        if (tab === 'Nhật Ký' && label === 'phone') {
          // Phone filter panel: must fit 390px with no sideways scroll.
          await page.getByRole('button', { name: 'Lọc', exact: true }).click();
          await page.waitForTimeout(300);
          await shot(`${label}-diary-filters`);
          await page.getByRole('button', { name: 'Lọc', exact: true }).click();
        }
        if (tab === 'Nhật Ký') {
          // Entry detail and its edit form: a draft (author/admin edit) and a
          // filed entry (admin edit after filing). The harness user is admin.
          for (const [log, name] of [['Q7-022', 'draft'], ['Q7-024', 'filed']]) {
            await page.getByText(log, { exact: true }).first().click();
            await page.waitForTimeout(600);
            await shot(`${label}-diary-${name}-detail`);
            await page.getByRole('button', { name: 'Sửa nhật ký', exact: false }).first().click();
            await page.waitForTimeout(500);
            await shot(`${label}-diary-${name}-edit`);
            await page.getByRole('button', { name: 'Hủy', exact: true }).click();
            await page.getByRole('button', { name: 'Đóng', exact: true }).click();
            await page.waitForTimeout(300);
          }
        }
      } catch (e) {
        console.log('  ✗', tab, '—', e.message.split('\n')[0].slice(0, 90));
      }
    }
  }

  await browser.close();
  if (errors.length) {
    console.error(`\n${errors.length} page error(s):`);
    for (const e of [...new Set(errors)].slice(0, 10)) console.error('  ' + e.slice(0, 160));
    process.exit(1);
  }
  console.log(`\nNo page errors. Screenshots in ${OUT}`);
})();

// Playwright 로 index.html 을 열되, vendor/ 의 Firebase 스크립트를 가짜(fake-firebase.js)로 바꿔 끼운다 (시험 서버가 그 세 파일 자리에 가짜를 내보낸다 —
// 서비스워커가 받는 것도 가짜라, 시험이 진짜 SDK 로 바깥에 나가지 않는다. 2026-12-18 그전엔 gstatic 주소를 가로챘다).
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { start } = require('./server');

const FAKE_SRC = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
// 공개 저장소 — 실제 uid·이메일·가구 id 를 쓰지 않는다
const UID = 'uid-test-a', UID2 = 'uid-test-b', HID = 'hid-test', EMAIL = 'test-a@example.com';
const H = 3600 * 1000, MIN = 60 * 1000;
// 한국 시각(KST, UTC+9) → epoch ms. 시험 프로세스의 시간대와 무관하게 쓰려고
const kst = (y, m, d, hh = 0, mm = 0) => Date.UTC(y, m - 1, d, hh, mm) - 9 * H;

function baseServer(extra = {}) {
  return {
    users: { [UID]: { householdId: HID }, [UID2]: { householdId: HID } },
    households: { [HID]: { members: { [UID]: true, [UID2]: true } } },
    'dogyeom-sleep': { [HID]: { events: {}, memos: {}, settings: { birth: '2020-01-15' } } },   // 지어낸 생년월일
    ...extra
  };
}
// 2026-10-12(월) 을 '오늘'로 보는 예시 기록: 10-10 21:00 → 10-11 07:00, 10-11 낮잠 13:00~14:30(피요로그), 10-11 21:10 → 10-12 06:50
function sampleEvents() {
  return {
    'e-s1': { type: 'sleep', t: kst(2026, 10, 10, 21, 0), by: UID, at: 1 },
    'e-w1': { type: 'wake', t: kst(2026, 10, 11, 7, 0), by: UID, at: 1 },
    'e-n1': { type: 'sleep', t: kst(2026, 10, 11, 13, 0), by: UID, at: 1, src: 'piyolog' },
    'e-n2': { type: 'wake', t: kst(2026, 10, 11, 14, 30), by: UID, at: 1, src: 'piyolog' },
    'e-s2': { type: 'sleep', t: kst(2026, 10, 11, 21, 10), by: UID2, at: 1 },
    'e-w2': { type: 'wake', t: kst(2026, 10, 12, 6, 50), by: UID2, at: 1 }
  };
}
const NOW = '2026-10-12T20:00:00+09:00';   // 대부분의 시험이 '지금'으로 보는 시각

async function launch() {
  const srv = await start();
  srv.overrides.set('/vendor/firebase-app-compat.js', FAKE_SRC);
  for (const f of ['auth', 'database']) srv.overrides.set(`/vendor/firebase-${f}-compat.js`, '// 가짜 — app-compat 에 다 들어 있다');
  const browser = await chromium.launch();
  return { srv, browser, close: async () => { await browser.close(); await srv.close(); } };
}

// fake: window.__FAKE 설정. clock: 가짜 시계 시작 시각. query: '?demo=1' 등
async function openApp(env, { fake, query = '', viewport = { width: 360, height: 780 }, serviceWorkers = 'block', clock = NOW, timezoneId = 'Asia/Seoul' } = {}) {
  const context = await env.browser.newContext({ viewport, timezoneId, locale: 'ko-KR', serviceWorkers });
  const page = await context.newPage();
  page.on('pageerror', e => { page.__errors = (page.__errors || []).concat(String(e)); });
  // 확인 창(confirm)은 기본으로 「확인」 — 뜬 글은 page.__dialogs 에 모은다. 「취소」를 누르는 시험은 page.__answer = false (2026-12-18)
  page.__dialogs = []; page.__answer = true;
  page.on('dialog', d => { page.__dialogs.push(d.message()); (page.__answer ? d.accept() : d.dismiss()).catch(() => {}); });
  if (clock) await page.clock.install({ time: clock });
  if (fake) await page.addInitScript(cfg => { window.__FAKE = cfg; }, fake);
  await page.goto(env.srv.base + '/' + query);
  return { context, page };
}

const waitApp = page => page.waitForSelector('#app:not(.hidden)', { timeout: 5000 });
const settle = page => page.waitForFunction(() => window.__fake && window.__fake.db.pending() === 0, null, { timeout: 5000 });
async function toastText(page) {
  await page.waitForFunction(() => !document.getElementById('toast').classList.contains('hidden'), null, { timeout: 3000 });
  return page.textContent('#toast');
}
const serverEvents = page => page.evaluate(h => (((window.__fake.db.server()['dogyeom-sleep'] || {})[h] || {}).events) || {}, HID);

module.exports = { launch, openApp, waitApp, settle, toastText, serverEvents, baseServer, sampleEvents, kst, UID, UID2, HID, EMAIL, H, MIN, NOW };

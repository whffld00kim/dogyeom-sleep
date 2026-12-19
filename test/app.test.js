// 앱 동작 시험 — 가짜 Firebase 위에서 로그인·시작, 저장·수정·삭제(온라인/오프라인/상대와 동시), 자정 넘김, XSS, 「나」, 세 화면 폭
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { launch, openApp, waitApp, settle, toastText, serverEvents, baseServer, sampleEvents, kst, UID, UID2, HID, EMAIL, MIN } = require('./helpers/browser');

let env;
test.before(async () => { env = await launch(); });
test.after(async () => { await env.close(); });

const signedIn = (extra = {}) => ({ user: { uid: UID, email: EMAIL }, server: baseServer({ 'dogyeom-sleep': { [HID]: { events: sampleEvents(), memos: {} } } }), ...extra });
const EV = `dogyeom-sleep/${HID}/events`;

async function run(opts, fn) {
  const { page, context } = await openApp(env, opts);
  try { await fn(page); assert.deepEqual(page.__errors || [], [], '페이지 오류'); }
  finally { await context.close(); }
}

/* ---------- 로그인·시작 ---------- */
test('로그인된 기기: 가구를 읽고 기록을 구독해 앱을 보인다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  assert.equal(await page.isHidden('#auth-screen'), true);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 12일 (월)');
  assert.equal(await page.locator('#rec-events .ev').count(), 1);                       // 10-12 엔 06:50 기상만
  assert.match(await page.locator('#rec-events .ev .dur').textContent(), /9시간 40분/);  // 21:10 → 06:50
  assert.equal((await page.textContent('#rec-total')).replace(/\s/g, ''), '밤9시간40분');   // 0~24시 합(6시간 50분)이 아니라 어젯밤 21:10~06:50 (2026-10-14)
  assert.equal(await page.evaluate(() => localStorage.getItem('dsleep_signed_in')), '1');
}));

test('정리표 날짜 밑: 윗줄 밤잠(그날 아침에 깬 잠)·아랫줄 낮잠, 폰은 9:40 · 넓은 화면은 9시간 40분 (2026-10-14)', async () => {
  for (const [viewport, n11, n12, nap] of [
    [{ width: 360, height: 780 }, '🌙10:00', '🌙9:40', '☀️1:30'],
    [{ width: 1280, height: 800 }, '🌙10시간', '🌙9시간 40분', '☀️1시간 30분']
  ]) {
    await run({ fake: signedIn(), viewport }, async page => {
      await waitApp(page);
      if (viewport.width < 900) await page.click('.tab[data-page="summary"]');
      const xl = page.locator('#x-labels .xl small');
      const vis = async i => (await xl.nth(i).locator('b').evaluateAll(bs => bs.map(b => [...b.childNodes].filter(n => n.nodeType === 3 || getComputedStyle(n).display !== 'none').map(n => n.textContent).join('')))).join('|');
      assert.equal(await vis(0), `${n11}|${nap}`);          // 10-11(일): 10-10 21:00→07:00, 낮잠 13:00~14:30
      assert.equal(await vis(1), n12);                      // 10-12(월, 오늘): 21:10→06:50
      assert.equal((await xl.nth(2).textContent()).trim(), '');   // 내일부터는 빈칸
      assert.equal(await page.textContent('#sum-meta'), '밤잠 평균 9시간 50분 (2일) · 낮잠 1일, 평균 1시간 30분');
    });
  }
});

test('가구가 없는 계정: 안내를 보이고 로그아웃한다 (기기 표시만 지워지고 「나」 설정은 남는다)', () => run({
  fake: { user: { uid: 'uid-nohouse', email: 'nohouse@example.com' }, server: baseServer({ users: {} }) }
}, async page => {
  await page.evaluate(() => localStorage.setItem('dsleep_me', '1'));
  await page.waitForFunction(() => document.getElementById('auth-error').textContent.includes('가구'));
  assert.match(await page.textContent('#auth-error'), /가구에 속해 있지 않습니다[\s\S]*nohouse@example.com/);
  assert.equal(await page.isVisible('#auth-form'), true, '로그인 폼이 다시 보인다');
  assert.equal(await page.isHidden('#app'), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('dsleep_signed_in')), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('dsleep_me')), '1');
}));

test('users 읽기 권한이 없으면 「접근 권한이 없습니다」 뒤 로그아웃', () => run({ fake: signedIn({ deny: ['users/' + UID] }) }, async page => {
  await page.waitForFunction(() => document.getElementById('auth-error').textContent.includes('접근 권한'));
  assert.match(await page.textContent('#auth-error'), /접근 권한이 없습니다 \(test-a@example.com\): PERMISSION_DENIED/);
  assert.equal(await page.isVisible('#btn-email'), true);
}));

test('가구 멤버가 아니라 구독이 거부되면 「불러오기 실패」 뒤 로그아웃', () => run({
  fake: { user: { uid: UID, email: EMAIL }, server: baseServer({ households: { [HID]: { members: { [UID2]: true } } } }) }
}, async page => {
  await page.waitForFunction(() => document.getElementById('auth-error').textContent.includes('불러오기 실패'));
  assert.equal(await page.isHidden('#app'), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('dsleep_signed_in')), null);
}));

test('이메일·비밀번호 로그인: 틀리면 한국어 안내, 맞으면 들어간다', () => run({
  fake: { user: null, accounts: [{ email: EMAIL, pw: 'pw-test', uid: UID }], server: baseServer() }
}, async page => {
  await page.waitForSelector('#btn-email');
  await page.fill('#auth-email', EMAIL); await page.fill('#auth-pw', 'wrong'); await page.click('#btn-email');
  await page.waitForFunction(() => document.getElementById('auth-error').textContent.length > 0);
  assert.equal(await page.textContent('#auth-error'), '로그인 실패: 이메일 또는 비밀번호가 맞지 않습니다');
  await page.fill('#auth-pw', 'pw-test'); await page.click('#btn-email');
  await waitApp(page);
  assert.equal(await page.textContent('#auth-error'), '');
}));

test('구글 로그인: 프로젝트에 없는 계정이면 이메일 로그인 안내', () => run({ fake: { user: null, server: baseServer() } }, async page => {
  await page.click('#btn-google');
  await page.waitForFunction(() => document.getElementById('auth-error').textContent.length > 0);
  assert.match(await page.textContent('#auth-error'), /부부가계부 이메일·비밀번호로 로그인/);
}));

test('오프라인에서 열면 「불러오는 중…」에 머물고, 연결되면 들어간다 (SDK 의 get 은 연결될 때까지 기다린다)', () => run({ fake: signedIn({ online: false }) }, async page => {
  await page.evaluate(() => localStorage.setItem('dsleep_signed_in', '1'));
  await page.waitForTimeout(600);
  assert.equal(await page.isHidden('#app'), true);
  assert.equal(await page.textContent('#auth-status'), '불러오는 중…');
  await page.evaluate(() => window.__fake.db.goOnline());
  await waitApp(page);
}));

/* ---------- 저장·수정·삭제 ---------- */
async function openNew(page, type) { await page.click(`.act[data-type=${type}]`); await page.waitForSelector('#time-modal:not(.hidden)'); }
async function modalTime(page) { return { date: await page.inputValue('#tm-date'), time: await page.inputValue('#tm-time') }; }

test('수면 저장: 보고 있는 날 + 시계 시각으로 push 되고 by·at 이 붙는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep');
  const { date, time } = await modalTime(page);
  assert.equal(date, '2026-10-12');
  assert.equal(await page.textContent('#tm-title'), '수면');
  await page.click('#tm-ok');
  await settle(page);
  const evs = await serverEvents(page);
  const added = Object.entries(evs).filter(([k]) => k.startsWith('-fake'));
  assert.equal(added.length, 1);
  const [hh, mm] = time.split(':').map(Number);
  assert.deepEqual([added[0][1].type, added[0][1].t, added[0][1].by], ['sleep', kst(2026, 10, 12, hh, mm), UID]);
  assert.equal(typeof added[0][1].at, 'number');
  assert.equal(await page.locator('#rec-events .ev').count(), 2);
  assert.match(await page.locator('#rec-events .ev').last().textContent(), /수면[\s\S]*자는 중/);
}));

test('지난 날에 새 기록: 기본 시각 수면 21:00·기상 07:00, 그 날짜로 저장', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#rec-prev'); await page.click('#rec-prev');          // 10-10
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 10일 (토)');
  await openNew(page, 'wake');
  assert.deepEqual(await modalTime(page), { date: '2026-10-10', time: '07:00' });
  await page.click('#tm-cancel');
  await openNew(page, 'sleep');
  assert.deepEqual(await modalTime(page), { date: '2026-10-10', time: '21:00' });
  await page.click('#tm-pm');                                             // 이미 오후 — 그대로
  await page.click('#tm-ok'); await settle(page);
  const added = Object.values(await serverEvents(page)).find(v => v.t === kst(2026, 10, 10, 21, 0) && v.type === 'sleep' && v.at !== 1);
  assert.ok(added, '10-10 21:00 수면이 저장된다');
}));

test('앞으로의 시각은 막는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep');                                           // 지금 20:00 → 오전으로 바꾸면 08:00 (과거), 다시 오후 11시로
  await page.click('#tm-h');
  await page.evaluate(() => { const d = document.getElementById('tm-dial').getBoundingClientRect(); const e = { clientX: d.left + d.width * 0.3, clientY: d.top + d.height * 0.17 }; return e; });
  // 다이얼 11시 자리(왼쪽 위)를 눌러 23:00 으로
  const b = await page.locator('#tm-dial').boundingBox();
  const ang = (11 * 30 - 90) * Math.PI / 180, r = b.width * 99 / 250;
  await page.mouse.click(b.x + b.width / 2 + r * Math.cos(ang), b.y + b.height / 2 + r * Math.sin(ang));
  assert.equal((await modalTime(page)).time, '23:00');
  await page.click('#tm-ok');
  assert.match(await toastText(page), /^앞으로의 시각은 넣을 수 없습니다 — 어젯밤 기록이면/);
  assert.equal(Object.keys(await serverEvents(page)).length, 6);
}));

const journal = page => page.evaluate(() => JSON.parse(localStorage.getItem('dsleep_pending') || 'null'));
// 앱을 닫았다 다시 여는 것 — 같은 context 라 localStorage 는 남고, 가짜 서버는 넘겨준 상태로 다시 시작한다
// 화면을 떠날 때 사본을 바로 쓰므로(2026-10-16) 다시 열면 사본으로 먼저 뜬다 — 서버 값이 와서(stale 풀림) 되살리기를 보낸 뒤까지 기다린다
async function reopen(page, server) {
  await page.addInitScript(st => { window.__FAKE.server = st; }, server); await page.reload(); await waitApp(page);
  await page.waitForFunction(() => !document.body.classList.contains('stale'), null, { timeout: 5000 }); await settle(page);
}
const serverState = page => page.evaluate(() => window.__fake.db.server());

test('오프라인: 누른 기록은 화면에 바로 보이고 서버엔 아직 없다. 연결되면 저장되고 저널에서 지워진다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await openNew(page, 'sleep'); await page.click('#tm-ok');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#rec-events .ev').count(), 2, '로컬 반영으로 줄이 보인다');
  assert.equal(Object.keys(await serverEvents(page)).length, 6, '서버엔 아직 없다');
  // 끊긴 동안 누른 새 기록은 SDK 에 넘기지 않고 기기에 받아 둔다(blind) — 연결이 돌아와 서버 값을 새로 본 뒤에 보낸다 (2026-12-18)
  assert.equal(await page.evaluate(() => window.__fake.db.pending()), 0);
  const j = await journal(page);
  assert.equal(j.length, 1, '못 보낸 쓰기가 기기에 적혀 있다'); assert.equal(j[0].blind, 1);
  await page.evaluate(() => window.__fake.db.goOnline());
  await page.waitForFunction(() => !localStorage.getItem('dsleep_pending'), null, { timeout: 5000 }); await settle(page);
  assert.equal(Object.keys(await serverEvents(page)).length, 7);
  assert.equal(await journal(page), null, '서버가 받으면 저널에서 지운다');
}));

test('오프라인에서 누른 기록은 앱을 닫아도 다음에 열 때 같은 키로 저장되고, 또 열어도 두 건이 되지 않는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(200);
  const [entry] = await journal(page);
  assert.equal(entry.kind, 'set'); assert.match(entry.path, new RegExp(`^${EV}/-fake`)); assert.equal(entry.value.type, 'sleep');
  const before = await serverState(page);
  await reopen(page, before);                                            // 꺼졌다 켜짐 — 서버는 그 기록을 모른다
  const evs = await serverEvents(page);
  assert.equal(Object.keys(evs).length, 7);
  assert.deepEqual([evs[entry.path.split('/').pop()].type, evs[entry.path.split('/').pop()].t], ['sleep', entry.value.t], '같은 키·같은 값');
  assert.equal(await journal(page), null);
  assert.match(await page.textContent('#toast'), /못 보낸 기록 1건을 저장했습니다/);
  await reopen(page, await serverState(page));                           // 한 번 더 열어도
  assert.equal(Object.keys(await serverEvents(page)).length, 7, '두 건이 되지 않는다');
  assert.equal(await page.isHidden('#toast'), true);
}));

test('오프라인에서 한 수정·삭제·메모도 다음에 열 때 반영된다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await page.click('#rec-events .ev[data-id="e-w2"]'); await page.waitForSelector('#time-modal:not(.hidden)'); await page.click('#tm-del');   // 삭제
  await page.click('#rec-prev');
  await page.click('#rec-events .ev[data-id="e-n1"]'); await page.waitForSelector('#time-modal:not(.hidden)'); await page.click('#tm-am'); await page.click('#tm-ok');   // 13:00 → 01:00
  await page.click('#memo-edit'); await page.fill('#memo-input', '오프라인 메모'); await page.click('#memo-ok');
  await page.waitForTimeout(200);
  assert.deepEqual((await journal(page)).map(x => x.kind), ['remove', 'edit', 'set']);
  await reopen(page, await serverState(page));
  const evs = await serverEvents(page);
  assert.equal('e-w2' in evs, false, '삭제');
  assert.deepEqual([evs['e-n1'].type, evs['e-n1'].t, 'src' in evs['e-n1']], ['sleep', kst(2026, 10, 11, 1, 0), false], '수정 — type 유지, src 제거');
  assert.equal((await page.evaluate(h => window.__fake.db.server()['dogyeom-sleep'][h].memos['2026-10-11'].text, HID)), '오프라인 메모');
  assert.equal(await journal(page), null);
  assert.match(await page.textContent('#toast'), /못 보낸 기록 3건/);
}));

test('되살릴 때 상대가 이미 지운 기록의 수정은 조각을 만들지 않고 조용히 건너뛴다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await page.click('#rec-events .ev[data-id="e-w2"]'); await page.waitForSelector('#time-modal:not(.hidden)'); await page.click('#tm-am'); await page.click('#tm-ok');
  await page.waitForTimeout(200);
  const st = await serverState(page); delete st['dogyeom-sleep'][HID].events['e-w2'];   // 그사이 상대가 지움
  await reopen(page, st);
  assert.equal('e-w2' in await serverEvents(page), false, '유령 기록 없음');
  assert.equal((await page.evaluate(() => window.__fake.db.log)).rejected.length, 0);
  assert.equal(await journal(page), null);
  assert.equal(await page.isHidden('#toast'), true, '건너뛴 것은 알리지 않는다');
}));

test('온라인 저장이 끝나면 저널은 비고, 규칙에 막힌 쓰기도 저널에서 지워져 다시 보내지 않는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await settle(page);
  assert.equal(await journal(page), null);
  // 서버가 메모를 거절하면(규칙) — 한국어로 알리고, 저널에 남기지 않고, 창을 다시 열어 쓰던 글을 돌려준다 (2026-12-18)
  await page.evaluate(h => { window.__FAKE.deny = [`dogyeom-sleep/${h}/memos`]; }, HID);
  await page.click('#memo-edit'); await page.fill('#memo-input', '거절될 글'); await page.click('#memo-ok');
  assert.match(await toastText(page), /메모를 저장하지 못했어요 — 서버가 받지 않았어요/);
  await settle(page);
  assert.equal(await journal(page), null);
  assert.equal(await page.isHidden('#memo-text'), true, '규칙에 막힌 메모는 화면에서도 되돌아간다');
  assert.equal(await page.isVisible('#memo-modal'), true, '창이 다시 열린다');
  assert.equal(await page.inputValue('#memo-input'), '거절될 글');
}));

test('피요로그 기록을 고치면 type 은 남고 src 는 지워져 사람 기록이 된다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#rec-prev');                                          // 10-11
  const row = page.locator('#rec-events .ev[data-id="e-n1"]');            // 13:00 낮잠 (피요로그)
  await row.click(); await page.waitForSelector('#time-modal:not(.hidden)');
  assert.deepEqual(await modalTime(page), { date: '2026-10-11', time: '13:00' });
  assert.equal(await page.isVisible('#tm-del'), true, '수정 창엔 삭제가 있다');
  await page.click('#tm-am');                                             // 01:00
  await page.click('#tm-ok'); await settle(page);
  const v = (await serverEvents(page))['e-n1'];
  assert.deepEqual([v.type, v.t, v.by, 'src' in v], ['sleep', kst(2026, 10, 11, 1, 0), UID, false]);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 11일 (일)', '저장 뒤 그 기록의 날을 본다');
}));

test('삭제: 확인 뒤 remove', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#rec-events .ev[data-id="e-w2"]'); await page.waitForSelector('#time-modal:not(.hidden)');
  await page.click('#tm-del'); await settle(page);
  assert.equal('e-w2' in await serverEvents(page), false);
  assert.equal(await page.locator('#rec-events .empty').count(), 1);
}));

test('두 사람이 거의 동시에 수면을 누르면 둘 다 남고(덮지 않음), 합계는 뒤의 것부터 센다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await settle(page);
  await page.evaluate(([p, t]) => window.__fake.db.serverSet(p + '/e-other', { type: 'sleep', t: t, by: 'uid-test-b', at: 2 }), [EV, kst(2026, 10, 12, 20, 0) + 20 * 1000]);
  assert.equal(await page.locator('#rec-events .ev').count(), 3);
  assert.equal(await page.locator('#rec-events .dur.live:not(.warn)').count(), 1, '자는 중 표시는 하나');
  assert.match(await page.locator('#rec-events .dur.live.warn').textContent(), /기상 없음/, '앞의 수면은 짝 없는 줄로 표시된다 (2026-12-18)');
  assert.equal(await page.locator('#rec-strip .fill').count(), 1);
}));

test('수정 창을 연 사이 상대가 그 기록을 지우면: 되살리지도, type 없는 조각을 만들지도 않고 알려 준다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#rec-events .ev[data-id="e-w2"]'); await page.waitForSelector('#time-modal:not(.hidden)');
  await page.evaluate(p => window.__fake.db.serverSet(p + '/e-w2', null), EV);       // 상대가 지움 — 구독으로 줄이 사라진다
  assert.equal(await page.locator('#rec-events .ev[data-id="e-w2"]').count(), 0);
  await page.click('#tm-am'); await page.click('#tm-ok');
  const msg = await toastText(page);
  await settle(page);
  const log = await page.evaluate(() => window.__fake.db.log);
  assert.equal(log.rejected.length, 0, '규칙에 막히는 쓰기(type 없는 조각)를 보내지 않는다: ' + JSON.stringify(log.rejected));
  assert.equal('e-w2' in await serverEvents(page), false, '지운 기록을 되살리지 않는다');
  assert.match(msg, /지워진 기록/, '사용자에게 지워진 기록임을 알린다 (받은 안내: ' + msg + ')');
}));

test('오프라인에서 수정 → 그사이 상대가 지움 → 연결: 조각을 만들지 않고 알려 준다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await page.click('#rec-events .ev[data-id="e-w2"]'); await page.waitForSelector('#time-modal:not(.hidden)');
  await page.evaluate(p => window.__fake.db.serverSet(p + '/e-w2', null), EV);       // 이 기기는 아직 모른다
  await page.click('#tm-am'); await page.click('#tm-ok');
  await page.waitForTimeout(200);
  await page.evaluate(() => window.__fake.db.goOnline());
  const msg = await toastText(page);
  await settle(page);
  const log = await page.evaluate(() => window.__fake.db.log);
  assert.equal(log.rejected.length, 0, '규칙에 막히는 쓰기를 보내지 않는다: ' + JSON.stringify(log.rejected));
  assert.equal('e-w2' in await serverEvents(page), false);
  assert.match(msg, /지워진 기록/);
  assert.equal(await page.locator('#rec-events .ev[data-id="e-w2"]').count(), 0, '화면에도 남지 않는다');
}));

test('메모 저장·삭제와 상대 메모 반영', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#memo-edit'); await page.fill('#memo-input', '  오늘 처음 혼자 양치  '); await page.click('#memo-ok'); await settle(page);
  const memos = () => page.evaluate(h => window.__fake.db.server()['dogyeom-sleep'][h].memos || {}, HID);
  assert.deepEqual((await memos())['2026-10-12'].text, '오늘 처음 혼자 양치');
  assert.equal(await page.textContent('#memo-text'), '오늘 처음 혼자 양치');
  await page.evaluate(h => window.__fake.db.serverSet(`dogyeom-sleep/${h}/memos/2026-10-11`, { text: '상대가 쓴 메모', by: 'uid-test-b', at: 3 }), HID);
  await page.click('#rec-prev');
  assert.equal(await page.textContent('#memo-text'), '상대가 쓴 메모');
  await page.click('#memo-edit'); await page.fill('#memo-input', ''); await page.click('#memo-ok'); await settle(page);
  assert.equal('2026-10-11' in await memos(), false);
}));

/* ---------- 자정 넘김 ---------- */
test('자정을 넘기면 「오늘」을 보던 기록 화면은 새 날로 가고, 기상 시계는 전날 7시가 아니라 지금 시각에서 시작한다', () => run({ fake: signedIn(), clock: '2026-10-12T23:59:00+09:00' }, async page => {
  await waitApp(page);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 12일 (월)');
  await page.clock.pauseAt('2026-10-13T00:00:30+09:00');
  // 화면이 켜져 있던 기기: 1분 간격 다시 그림 / 배경에서 돌아온 기기: visibilitychange
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.runFor(60 * 1000);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 13일 (화)');
  await openNew(page, 'wake');
  assert.deepEqual(await modalTime(page), { date: '2026-10-13', time: '00:01' });
  await page.click('#tm-ok'); await page.clock.runFor(50);
  const added = Object.values(await serverEvents(page)).find(v => v.at !== 1);
  assert.deepEqual([added.type, added.t], ['wake', kst(2026, 10, 13, 0, 1)]);
}));

test('자정 직후 다시 그려지기 전에 눌러도 새 날 기준이고, 다른 날을 보고 있었다면 그대로 둔다', () => run({ fake: signedIn(), clock: '2026-10-12T23:59:50+09:00' }, async page => {
  await waitApp(page);
  await page.clock.pauseAt('2026-10-13T00:00:05+09:00');
  await openNew(page, 'sleep');
  assert.deepEqual(await modalTime(page), { date: '2026-10-13', time: '00:00' });
  await page.click('#tm-cancel');
  await page.click('#rec-prev');                                          // 10-12 를 일부러 본다
  await page.clock.runFor(60 * 1000);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 12일 (월)');
  await openNew(page, 'sleep');
  assert.deepEqual(await modalTime(page), { date: '2026-10-12', time: '21:00' });
}));

test('주가 바뀌는 자정: 「이번 주」를 보던 정리표도 새 주로', () => run({ fake: signedIn(), clock: '2026-10-17T23:59:00+09:00', viewport: { width: 1280, height: 800 } }, async page => {
  await waitApp(page);
  assert.match(await page.textContent('#sum-range'), /^2026년 10월 11일/);
  await page.clock.pauseAt('2026-10-18T00:00:30+09:00');
  await page.clock.runFor(60 * 1000);
  assert.match(await page.textContent('#sum-range'), /^2026년 10월 18일/);
}));

/* ---------- XSS ---------- */
test('메모 글·검색 강조는 HTML 로 해석되지 않는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  const evil = '<img src=x onerror="window.__xss=1"> &lt;b&gt;굵게&lt;/b&gt; <script>window.__xss=2</script>';
  await page.evaluate(([h, t]) => window.__fake.db.serverSet(`dogyeom-sleep/${h}/memos/2026-10-12`, { text: t, by: 'uid-test-b', at: 3 }), [HID, evil]);
  assert.equal(await page.textContent('#memo-text'), evil);
  await page.click('#open-memos'); await page.waitForSelector('#memos-screen:not(.hidden)');
  assert.equal(await page.locator('#memos-list img, #memos-list script').count(), 0);
  assert.equal(await page.locator('#memos-list .mt').textContent(), evil);
  await page.fill('#mm-search', '<img onerror');
  assert.equal(await page.locator('#memos-list mark').count(), 2, '낱말마다 강조');
  assert.equal(await page.locator('#memos-list img').count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
}));

/* ---------- 「나」 프로필 ---------- */
test('?me=1 로 켜면 알약 두 칸이 보이고, 「나」의 기록은 my-sleep/{uid} 에 저장된다', () => run({ fake: signedIn(), query: '?me=1' }, async page => {
  await waitApp(page);
  assert.equal(await page.locator('#rec-who .seg').count(), 2);
  await page.click('#rec-who .seg[data-w=me]');
  assert.equal(await page.title(), '내 수면');
  assert.equal(await page.locator('#rec-events .ev').count(), 0, '「나」는 아직 기록이 없다');
  await openNew(page, 'sleep');
  assert.equal((await modalTime(page)).date, '2026-10-12');
  await page.click('#tm-ok'); await settle(page);
  const mine = await page.evaluate(u => window.__fake.db.server()['my-sleep'][u].events, UID);
  assert.equal(Object.keys(mine).length, 1);
  assert.equal(Object.keys(await serverEvents(page)).length, 6, '도겸 기록엔 안 들어간다');
  await page.click('#rec-who .seg[data-w=dogyeom]');
  assert.equal(await page.locator('#rec-events .ev').count(), 1);
  assert.equal(await page.evaluate(() => localStorage.getItem('dsleep_who')), 'dogyeom');
}));

/* ---------- 세 화면 폭 ---------- */
for (const [name, viewport] of [['360 폰 접은 화면', { width: 360, height: 780 }], ['750 폴드 펼친 화면', { width: 750, height: 1000 }], ['1280 태블릿 가로', { width: 1280, height: 800 }]]) {
  test(`화면 ${name}: 가로 넘침 없이 뜬다 (demo)`, () => run({ query: '?demo=1', viewport, clock: null }, async page => {
    await waitApp(page);
    for (const tab of ['record', 'summary']) {
      if (viewport.width < 900) await page.click(`.tab[data-page=${tab}]`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `${tab} 가로 넘침 ${over}px`);
      assert.equal(await page.isVisible(tab === 'record' ? '#rec-strip .fill' : '#chart .bar'), true, `${tab} 화면이 보인다`);
      await page.screenshot({ path: path.join(__dirname, 'out', `${viewport.width}-${tab}.png`) });
    }
  }));
}

/* ---------- 폰 사본으로 먼저 열기 (2026-10-15) ---------- */
// 한 번 온라인으로 열어 사본을 남긴 뒤, 같은 기기에서 서버가 늦는(오프라인) 상태로 다시 연다
async function reopenFromCache(page, fakeOverride) {
  await page.waitForFunction(() => !!localStorage.getItem('dsleep_cache_v1'), null, { timeout: 5000 });
  await page.addInitScript(cfg => { window.__FAKE = cfg; }, fakeOverride);
  await page.reload();
}

test('폰 사본: 다음에 열면 서버를 기다리지 않고 사본으로 바로 보이고, 서버 값이 오기 전엔 수정·메모만 막는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ online: false }));
  await waitApp(page);                                                                   // 서버(오프라인)를 안 기다리고 열렸다
  assert.equal(await page.locator('#rec-events .ev').count(), 1, '사본의 10-12 기상 기록이 보인다');
  assert.equal(await page.evaluate(() => document.body.classList.contains('stale')), true);
  assert.match(await page.textContent('#sync-badge'), /최신 기록 확인 중/);
  await page.click('#rec-events .ev');                                                   // 기존 기록 수정은 막는다
  assert.match(await toastText(page), /확인하는 중/);
  assert.equal(await page.isHidden('#time-modal'), true, '수정 창이 열리지 않는다');
  await page.click('#memo-edit');
  assert.equal(await page.isHidden('#memo-modal'), true, '메모 창도 열리지 않는다');
  await page.evaluate(() => window.__fake.db.goOnline());
  await page.waitForFunction(() => !document.body.classList.contains('stale'), null, { timeout: 5000 });
  assert.equal(await page.isHidden('#sync-badge'), true);
  await page.click('#rec-events .ev');
  assert.equal(await page.isVisible('#time-modal'), true, '서버 값이 온 뒤엔 고칠 수 있다');
}));

/* ---------- 서버 확인 전에 누른 새 기록 (2026-10-16) ---------- */
test('서버 확인 전: 수면을 누르면 바로 저장·표시되고, 서버 값이 오면 보낸다 (안내 토스트 없음)', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ online: false }));
  await waitApp(page);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(200);
  assert.equal(await page.locator('#rec-events .ev').count(), 2, '누른 기록이 바로 보인다');
  const [entry] = await journal(page);
  assert.equal(entry.blind, 1); assert.equal(entry.value.type, 'sleep');
  assert.equal(Object.keys(await serverEvents(page)).length, 6, '서버엔 아직 없다');
  await page.reload(); await waitApp(page);                                              // 그사이 앱이 꺼졌다 켜져도
  assert.equal(await page.locator('#rec-events .ev').count(), 2, '다시 열어도 받아 둔 기록이 보인다');
  await page.evaluate(() => window.__fake.db.goOnline()); await settle(page);
  await page.waitForFunction(() => !localStorage.getItem('dsleep_pending'), null, { timeout: 5000 });
  const evs = await serverEvents(page);
  const key = entry.path.split('/').pop();
  assert.deepEqual([evs[key].type, evs[key].t], ['sleep', entry.value.t], '같은 키·같은 값으로 저장');
  assert.equal(Object.keys(evs).length, 7);
  assert.equal(await page.locator('#rec-events .ev').count(), 2);
}));

test('서버 확인 전: 그사이 다른 기기가 같은 순간의 수면을 넣었으면, 방금 누른 것은 버리고 알린다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ online: false }));
  await waitApp(page);
  // 상대가 2분 전 수면을 기록 (이 기기는 오프라인이라 모른다)
  await page.evaluate(p => window.__fake.db.serverSet(p, { type: 'sleep', t: Date.now() - 2 * 60 * 1000, by: 'uid-test-b', at: 3 }), `${EV}/e-other`);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(200);
  await page.evaluate(() => window.__fake.db.goOnline());
  assert.match(await toastText(page), /다른 기기에서 이미[\s\S]*수면[\s\S]*넣지 않았어요/);
  await settle(page);
  const evs = await serverEvents(page);
  assert.equal(Object.keys(evs).length, 7, '상대 기록 하나만 늘었다');
  assert.ok(evs['e-other']);
  assert.equal(await journal(page), null);
  assert.equal(await page.locator('#rec-events .ev').count(), 2, '내 것은 화면에서도 빠지고 상대 것이 보인다');
}));

test('서버 확인 전: 상대 기록이 반대 종류(기상)거나 1시간 넘게 떨어져 있으면 그대로 보낸다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ online: false }));
  await waitApp(page);
  await page.evaluate(p => window.__fake.db.serverSet(p, { type: 'wake', t: Date.now() - 5 * 60 * 1000, by: 'uid-test-b', at: 3 }), `${EV}/e-wake`);
  await page.evaluate(p => window.__fake.db.serverSet(p, { type: 'sleep', t: Date.now() - 3 * 60 * 60 * 1000, by: 'uid-test-b', at: 3 }), `${EV}/e-nap`);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(200);
  await page.evaluate(() => window.__fake.db.goOnline());
  await page.waitForFunction(() => !localStorage.getItem('dsleep_pending'), null, { timeout: 5000 });
  await settle(page);
  assert.equal(Object.keys(await serverEvents(page)).length, 9, '상대 둘 + 내 것 하나');
}));

test('로그인 확인 전(폰이 느릴 때)에 누른 기록도 받아 두었다가, 로그인·서버 값 뒤에 보낸다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ authDelay: 1500 }));
  await waitApp(page);
  await openNew(page, 'wake'); await page.click('#tm-ok'); await page.waitForTimeout(100);
  const [entry] = await journal(page);
  assert.equal(entry.blind, 1);
  assert.doesNotMatch(entry.path, /-fake/, 'SDK 를 부르지 않고 키를 직접 만들었다');
  assert.match(entry.path, new RegExp(`^${EV}/[-0-9A-Za-z_]{20}$`), 'push 키 모양');
  assert.equal(await page.locator('#rec-events .ev').count(), 2);
  await page.waitForFunction(() => !localStorage.getItem('dsleep_pending'), null, { timeout: 5000 });
  await settle(page);
  const evs = await serverEvents(page);
  assert.equal(evs[entry.path.split('/').pop()].type, 'wake');
  assert.equal(await page.isHidden('#toast'), true, '이 화면에서 누른 것은 「못 보낸 기록」 안내를 띄우지 않는다');
}));

test('도겸 ↔ 나 전환: 머리글 높이가 같아 아래 화면이 오르내리지 않는다 (나이 줄은 글자만 숨김, 2026-10-16)', () => run({ fake: signedIn(), query: '?me=1' }, async page => {
  await waitApp(page);
  // 1px 안쪽(소수점 반올림 — 빈 요약 줄 등)은 같은 것으로 본다
  const top = () => page.evaluate(() => [document.getElementById('rec-events').getBoundingClientRect().top, document.getElementById('chart').getBoundingClientRect().top].map(Math.round));
  const near = (x, y, msg) => assert.ok(x.every((v, i) => Math.abs(v - y[i]) <= 1), msg + ` (${x} / ${y})`);
  const a = await top();
  await page.click('#rec-who .seg[data-w="me"]');
  assert.equal(await page.isVisible('#rec-age'), false, '「나」에선 나이 글자가 안 보인다');
  near(await top(), a, '기록 목록 위치가 그대로');
  await page.click('.tab[data-page="summary"]');
  const b = await top();
  await page.click('#sum-who .seg[data-w="dogyeom"]');
  near(await top(), b, '정리표 위치도 그대로');
}));

test('옛 주소(github.io)로 열면 새 주소로 넘기고, 못 보낸 기록이 남은 기기는 넘기지 않는다 (2026-10-16)', async () => {
  const html = require('fs').readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const head = require('fs').readFileSync(path.join(__dirname, '..', 'js', 'head.js'), 'utf8');   // 넘기는 코드는 js/head.js 에 있다 (2026-12-18)
  for (const pending of [false, true]) {
    const context = await env.browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    if (pending) await page.addInitScript(() => { if (location.hostname.endsWith('github.io')) localStorage.setItem('dsleep_pending', '[{"id":"p1"}]'); });
    await page.route('https://whffld00kim.github.io/**', r => r.request().url().endsWith('/dogyeom-sleep/?me=1') ? r.fulfill({ status: 200, contentType: 'text/html', body: html })
      : /\/js\/head\.js/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: 'text/javascript', body: head }) : r.fulfill({ status: 404, body: '' }));
    await page.route('https://dogyeom-sleep.web.app/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>new</title>' }));
    await page.goto('https://whffld00kim.github.io/dogyeom-sleep/?me=1').catch(() => {});
    if (pending) { await page.waitForTimeout(300); assert.match(page.url(), /github\.io\/dogyeom-sleep\//, '못 보낸 기록이 있으면 옛 주소에 머문다'); }
    else { await page.waitForURL('https://dogyeom-sleep.web.app/?me=1', { timeout: 5000 }); }
    await context.close();
  }
});

test('정리표: 폰에서 숨어 있으면 서버 값이 와도 그리지 않고, 탭을 열면 그린다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  assert.equal(await page.locator('#chart .col').count(), 0, '숨은 정리표는 아직 안 그렸다');
  await page.click('.tab[data-page="summary"]');
  assert.equal(await page.locator('#chart .col').count(), 7);
}));

test('폰 사본: 연 사이 다른 기기에서 넣은 기록은 서버 값이 오면 반영되고, 사본도 새 값으로 바뀐다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ online: false }));
  await waitApp(page);
  await page.evaluate(([p, t]) => window.__fake.db.serverSet(p, { type: 'sleep', t, by: 'uid-test-b', at: 2 }), [`${EV}/e-x1`, kst(2026, 10, 12, 13, 0)]);
  assert.equal(await page.locator('#rec-events .ev').count(), 1, '오프라인이라 아직 안 보인다');
  await page.evaluate(() => window.__fake.db.goOnline());
  await page.waitForFunction(() => document.querySelectorAll('#rec-events .ev').length === 2, null, { timeout: 5000 });
  await page.waitForFunction(() => /e-x1/.test(localStorage.getItem('dsleep_cache_v1') || ''), null, { timeout: 5000 });
}));

test('폰 사본: 가구 번호를 사본에서 쓰고, 로그아웃되면 사본을 지우고 로그인 화면으로', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.waitForFunction(() => !!localStorage.getItem('dsleep_cache_v1'), null, { timeout: 5000 });
  const c = JSON.parse(await page.evaluate(() => localStorage.getItem('dsleep_cache_v1')));
  assert.equal(c.uid, UID); assert.equal(c.hid, HID);
  await page.evaluate(() => window.__fake.auth.setUser(null));
  await page.waitForSelector('#auth-screen:not(.hidden)', { timeout: 5000 });
  assert.equal(await page.evaluate(() => localStorage.getItem('dsleep_cache_v1')), null);
}));

test('폰 사본: 다른 계정의 사본이면 쓰지 않는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.waitForFunction(() => !!localStorage.getItem('dsleep_cache_v1'), null, { timeout: 5000 });
  await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('dsleep_cache_v1')); c.uid = 'uid-someone-else'; localStorage.setItem('dsleep_cache_v1', JSON.stringify(c)); });
  await page.reload();
  await waitApp(page);   // 남의 사본을 버리고 다시 열어 내 기록으로 (사본도 내 것으로 바뀐다)
  await page.waitForFunction(u => JSON.parse(localStorage.getItem('dsleep_cache_v1') || '{}').uid === u, UID, { timeout: 5000 });
  assert.equal(await page.locator('#rec-events .ev').count(), 1);
}));

test('생년월일은 코드가 아니라 데이터의 설정값에서 온다 — 없으면 나이·「태어난 지」가 비고, 오면 바로 보이고, 사본에도 남는다 (2026-12-03)', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  assert.equal(await page.textContent('#rec-age'), '', '설정값이 없으면 나이는 빈칸');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.since .since-n')).visibility), 'hidden', '「태어난 지」도 숨긴다');
  await page.evaluate(h => window.__fake.db.serverSet('dogyeom-sleep/' + h + '/settings/birth', '2020-01-15'), HID);   // 지어낸 날짜
  await page.waitForFunction(() => document.getElementById('rec-age').textContent !== '', null, { timeout: 3000 });
  assert.equal(await page.textContent('#rec-age'), '6세 8개월 27일');
  assert.equal(await page.textContent('#rec-since'), '2462');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.since .since-n')).visibility), 'visible');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('dsleep_cache_v1') || '{}').birth === '2020-01-15', null, { timeout: 5000 });
  await page.evaluate(() => window.__fake.db.goOffline());
  await page.reload();
  await waitApp(page);
  assert.equal(await page.textContent('#rec-age'), '6세 8개월 27일', '다시 열면 사본의 값으로 바로 보인다');
  assert.equal(await page.evaluate(() => /Date(d{4}, ?d+, ?d+)/.test(document.documentElement.innerHTML)), false);
}));

/* ---------- 2026-12-18 전체 점검에서 고친 것 ---------- */
const memosOf = page => page.evaluate(h => window.__fake.db.server()['dogyeom-sleep'][h].memos || {}, HID);
// 기상이 빠진 채 날이 바뀐 자료: 10-10 21:00 수면 뒤로 기록이 없다 (오늘은 10-12 20:00)
const missedWake = () => ({ user: { uid: UID, email: EMAIL }, server: baseServer({ 'dogyeom-sleep': { [HID]: { events: { 'e-s1': { type: 'sleep', t: kst(2026, 10, 10, 21, 0), by: UID, at: 1 } }, memos: {} } } }) });

test('기상이 빠진 수면: 오늘 화면 맨 위에 안내가 뜨고, 누르면 기상을 채울 날(다음 날 아침)로 간다', () => run({ fake: missedWake() }, async page => {
  await waitApp(page);
  assert.equal(await page.isVisible('#rec-alert'), true);
  assert.match(await page.textContent('#rec-alert'), /10월 10일 오후 9:00 수면에 기상이 빠져 있어요 — 눌러서 10월 11일 화면에서 채우기/);
  await page.click('#rec-alert');
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 11일 (일)');
  assert.match(await page.textContent('#rec-alert'), /아래 「기상」으로 일어난 시각을 넣어 주세요/);
  await openNew(page, 'wake'); await page.click('#tm-ok'); await settle(page);     // 지난 날 기본 07:00
  assert.deepEqual(page.__dialogs, [], '짝이 맞는 기록은 묻지 않는다');
  assert.equal(await page.isHidden('#rec-alert'), true, '기상을 채우면 안내가 사라진다');
  assert.equal((await page.textContent('#rec-total')).replace(/\s/g, ''), '밤10시간0분');
}));

test('기상이 빠진 채 새 수면을 누르면 저장 전에 알리고, 「취소」면 넣지 않는다 — 짝이 맞는 날엔 안내가 없다', async () => {
  await run({ fake: missedWake() }, async page => {
    await waitApp(page);
    page.__answer = false;
    await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(150);
    assert.equal(page.__dialogs.length, 1);
    assert.match(page.__dialogs[0], /10월 10일 오후 9:00 수면에 기상이 없어요[\s\S]*합계에서 빠집니다[\s\S]*그래도 저장할까요/);
    assert.equal(Object.keys(await serverEvents(page)).length, 1, '취소하면 저장하지 않는다');
    assert.equal(await page.isVisible('#time-modal'), true, '창은 그대로 — 시각을 고치거나 취소할 수 있다');
  });
  await run({ fake: signedIn() }, async page => {
    await waitApp(page);
    assert.equal(await page.isHidden('#rec-alert'), true);
    await openNew(page, 'sleep'); await page.click('#tm-ok'); await settle(page);
    assert.deepEqual(page.__dialogs, []);
    page.__answer = false;
    await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(150);   // 수면 뒤 또 수면
    assert.equal(page.__dialogs.length, 1);
    await page.click('#tm-cancel');
    await page.click('#rec-prev'); await openNew(page, 'wake');                                  // 10-11 07:00 기상 — 이미 07:00 기상이 있다 → 기상 뒤 기상
    await page.click('#tm-ok'); await page.waitForTimeout(150);
    assert.match(page.__dialogs[1], /짝/);
    assert.equal(Object.keys(await serverEvents(page)).length, 7);
  });
});

test('잠든 시각이 몇 분 앞이어도 「자는 중」 시간이 음수로 보이지 않는다', () => run({ fake: signedIn({ server: baseServer({ 'dogyeom-sleep': { [HID]: { events: { 'e-f': { type: 'sleep', t: kst(2026, 10, 12, 20, 3), by: UID2, at: 1 } }, memos: {} } } }) }) }, async page => {
  await waitApp(page);
  const txt = await page.locator('#rec-events .ev .dur.live').textContent();
  assert.match(txt, /자는 중/); assert.doesNotMatch(txt, /-/);
}));

test('메모: 쓰던 글은 창 바깥을 눌러도 닫히지 않고, 뒤로 버튼으로 닫혀도 다시 열면 되살아난다. 취소는 한 번 묻는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#memo-edit'); await page.fill('#memo-input', '쓰던 글');
  assert.match(await page.textContent('#memo-modal-date'), /10월 12일 \(월\)/);
  await page.mouse.click(5, 5);                                           // 창 바깥
  assert.equal(await page.isVisible('#memo-modal'), true, '바깥을 눌러도 닫히지 않는다');
  await page.goBack(); await page.waitForSelector('#memo-modal', { state: 'hidden' });   // 뒤로 버튼
  await page.click('#memo-edit');
  assert.equal(await page.inputValue('#memo-input'), '쓰던 글', '다시 열면 되살린다');
  page.__answer = false; await page.click('#memo-cancel');
  assert.match(page.__dialogs[0], /쓰던 글을 버릴까요/);
  assert.equal(await page.isVisible('#memo-modal'), true);
  page.__answer = true; await page.click('#memo-cancel');
  assert.equal(await page.isHidden('#memo-modal'), true);
  await page.click('#memo-edit');
  assert.equal(await page.inputValue('#memo-input'), '', '버린 글은 되살리지 않는다');
  assert.deepEqual(await memosOf(page), {});
}));

test('메모: 자정을 넘겨 저장해도 창을 연 날의 메모가 되고, 5,000자를 넘기면 창을 닫지 않고 알린다', () => run({ fake: signedIn(), clock: '2026-10-12T23:58:00+09:00' }, async page => {
  await waitApp(page);
  await page.click('#memo-edit'); await page.fill('#memo-input', '자기 전에 쓴 글');
  await page.clock.pauseAt('2026-10-13T00:00:30+09:00');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.runFor(60 * 1000);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 13일 (화)', '화면은 새 날로 넘어갔다');
  await page.click('#memo-ok'); await page.clock.runFor(100);
  assert.deepEqual(Object.keys(await memosOf(page)), ['2026-10-12']);
  await page.click('#memo-edit');
  await page.evaluate(() => { document.getElementById('memo-input').value = 'x'.repeat(5001); });   // 글 칸은 5,000자에서 멈춘다(maxlength) — 그래도 넘어온 값이면
  await page.click('#memo-ok');
  assert.match(await page.textContent('#toast'), /글이 너무 길어요 \(5,001자/);
  assert.equal(await page.isVisible('#memo-modal'), true);
  assert.equal(await page.getAttribute('#memo-input', 'maxlength'), '5000');
}));

test('메모를 다 비우고 저장하면 지우기 전에 묻고, 「취소」면 그대로 둔다', () => run({ fake: signedIn({ server: baseServer({ 'dogyeom-sleep': { [HID]: { events: sampleEvents(), memos: { '2026-10-12': { text: '있던 메모', by: UID, at: 1 } } } } }) }) }, async page => {
  await waitApp(page);
  page.__answer = false;
  await page.click('#memo-edit'); await page.fill('#memo-input', ''); await page.click('#memo-ok');
  assert.match(page.__dialogs[0], /이 날 메모를 지울까요/);
  assert.equal((await memosOf(page))['2026-10-12'].text, '있던 메모');
}));

test('화면이 떠 있는 채 끊긴 사이 상대가 같은 순간을 눌렀으면, 연결이 돌아온 뒤 두 건이 되지 않는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(100);     // 내 폰: 20:00 수면 (끊긴 채)
  await page.evaluate(([p, t]) => window.__fake.db.serverSet(p + '/e-other', { type: 'sleep', t, by: 'uid-test-b', at: 2 }), [EV, kst(2026, 10, 12, 19, 58)]);   // 상대 폰: 19:58 수면
  await page.evaluate(() => window.__fake.db.goOnline());
  assert.match(await toastText(page), /다른 기기에서 이미 오후 7:58 수면을 기록해서/);
  await page.waitForFunction(() => !localStorage.getItem('dsleep_pending'), null, { timeout: 5000 }); await settle(page);
  const sleeps = Object.values(await serverEvents(page)).filter(v => v.type === 'sleep' && v.t > kst(2026, 10, 12, 12, 0));
  assert.equal(sleeps.length, 1, '서버엔 상대의 한 건만');
  assert.equal(await page.locator('#rec-events .ev').count(), 2);
}));

test('1분 넘게 가려졌다 다시 보이면 서버 값을 새로 확인한다 — 새 값이 오기 전에 누른 기록은 받아 두었다가 확인 뒤에 보낸다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  const hide = v => page.evaluate(v => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }, v);
  await hide(true); await page.clock.runFor(30 * 1000);
  // 30초만 가려졌으면 새로 확인하지 않는다 — 누르면 바로 보낸다
  const press = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'));
    document.querySelector('.act[data-type="sleep"]').click(); document.getElementById('tm-ok').click();
    return JSON.parse(localStorage.getItem('dsleep_pending') || '[]').map(x => x.blind || 0);
  });
  assert.deepEqual(await press(), [0], '짧게 가려졌다 돌아오면 종전대로 바로 보낸다');
  await settle(page);
  await page.click('#rec-events .ev:last-child'); await page.waitForSelector('#time-modal:not(.hidden)'); await page.click('#tm-del'); await settle(page);
  await hide(true); await page.clock.runFor(90 * 1000);
  assert.deepEqual(await press(), [1], '오래 가려졌다 돌아온 직후에 누른 것은 받아 둔다');
  await page.waitForFunction(() => !localStorage.getItem('dsleep_pending'), null, { timeout: 5000 }); await settle(page);
  assert.equal(Object.keys(await serverEvents(page)).length, 7, '서버 값을 새로 받은 뒤에 보낸다');
}));

test('7일 넘게 못 보낸 수정·메모는 보내지 않고 알린다 — 새 수면·기상 누름은 며칠이 지나도 보낸다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  const old = Date.parse('2026-10-01T09:00:00+09:00');
  await page.evaluate(([uid, ev, hid, old, t]) => localStorage.setItem('dsleep_pending', JSON.stringify([
    { uid, path: `dogyeom-sleep/${hid}/memos/2026-10-01`, kind: 'set', value: { text: '옛 메모', by: uid, at: old }, id: 'pold1aaaa', at: old },
    { uid, path: `${ev}/e-w2`, kind: 'remove', id: 'pold2aaaa', at: old },
    { uid, path: `${ev}/-oldpress000000000001`, kind: 'set', value: { type: 'sleep', t, by: uid, at: old }, id: 'pold3aaaa', at: old }
  ])), [UID, EV, HID, old, kst(2026, 10, 1, 21, 0)]);
  await reopen(page, (await serverState(page)));
  assert.match(await page.textContent('#toast'), /7일 넘게 못 보낸 수정·메모 2건은 보내지 않았어요|못 보낸 기록 1건을 저장했습니다/);
  const evs = await serverEvents(page);
  assert.equal('e-w2' in evs, true, '옛 삭제는 보내지 않는다');
  assert.equal(evs['-oldpress000000000001'].type, 'sleep', '새 누름은 보낸다');
  assert.deepEqual(await memosOf(page), {});
  assert.equal(await journal(page), null);
}));

test('달력으로는 오늘까지만 고를 수 있다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => { const i = document.getElementById('rec-date-input'); i.showPicker = () => {}; });
  await page.click('#rec-date');
  assert.equal(await page.getAttribute('#rec-date-input', 'max'), '2026-10-12');
  await page.evaluate(() => { const i = document.getElementById('rec-date-input'); i.value = '2026-11-20'; i.dispatchEvent(new Event('change')); });
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 12일 (월)', '앞날을 넣어도 오늘에 머문다');
}));

test('폰을 가로로 돌려도 태블릿 2단이 되지 않는다 (기기 높이 500 미만) — 태블릿 가로는 2단', async () => {
  for (const [viewport, two] of [[{ width: 915, height: 412 }, false], [{ width: 1323, height: 804 }, true]]) {
    await run({ fake: signedIn(), viewport }, async page => {
      await waitApp(page);
      assert.equal(await page.isVisible('.tabbar'), !two);
      assert.equal(await page.isVisible('#page-summary'), two);
    });
  }
});

test('판 번호·계정·로그아웃이 메모 화면 아래에 있고, 로그아웃하면 로그인 화면으로 간다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.click('#open-memos');
  const ver = require('fs').readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8').match(/const CACHE = 'dsleep-v([^']+)'/)[1];
  assert.equal(await page.textContent('#about-text'), `판 ${ver} · ${EMAIL}`, 'app.js APP_VER 가 sw.js CACHE 와 같다');
  await page.click('#about-logout');
  assert.match(page.__dialogs[0], /로그아웃할까요/);
  await page.waitForSelector('#auth-screen:not(.hidden)');
  assert.equal(await page.isVisible('#auth-form'), true);
}));

/* ---------- 2026-12-19: 방금 누른 기록 되돌리기 ---------- */
test('되돌리기: 새 기록을 넣으면 띠가 뜨고, 누르면 그 기록만 지워진다 — 수정에는 띠가 없다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  assert.equal(await page.isHidden('#undo'), true);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await settle(page);
  assert.equal(await page.isVisible('#undo'), true);
  assert.equal(await page.textContent('#undo-text'), '🌙 수면 오후 8:00 기록');
  assert.equal(Object.keys(await serverEvents(page)).length, 7);
  const box = await page.locator('#undo-btn').boundingBox();
  assert.ok(box.height >= 40 && box.width >= 60, '누를 자리 ' + JSON.stringify(box));
  await page.click('#undo-btn'); await settle(page);
  assert.equal(await page.isHidden('#undo'), true);
  assert.deepEqual(Object.keys(await serverEvents(page)).sort(), Object.keys(sampleEvents()).sort(), '방금 넣은 것만 지워졌다');
  assert.equal(await page.locator('#rec-events .ev').count(), 1);
  assert.match(await toastText(page), /기록을 되돌렸어요/);
  assert.equal(await journal(page), null);
  assert.deepEqual(page.__dialogs, [], '되돌리기는 다시 묻지 않는다');
  await page.click('#rec-events .ev'); await page.waitForSelector('#time-modal:not(.hidden)'); await page.click('#tm-ok'); await settle(page);
  assert.equal(await page.isHidden('#undo'), true, '수정에는 띠가 없다');
}));

test('되돌리기 띠는 8초 뒤 사라지고 기록은 남는다 — 프로필을 바꿔도 사라진다', () => run({ fake: signedIn(), query: '?me=1' }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await settle(page);
  assert.equal(await page.isVisible('#undo'), true);
  await page.clock.fastForward(7000);
  assert.equal(await page.isVisible('#undo'), true, '7초까지는 보인다');
  await page.clock.fastForward(1500);
  assert.equal(await page.isHidden('#undo'), true);
  assert.equal(Object.keys(await serverEvents(page)).length, 7, '기록은 그대로');
  await openNew(page, 'wake'); await page.click('#tm-ok'); await settle(page);
  assert.equal(await page.textContent('#undo-text'), '☀️ 기상 오후 8:00 기록');
  await page.click('#rec-who .seg[data-w=me]');
  assert.equal(await page.isHidden('#undo'), true, '다른 프로필 화면에서는 띠가 없다');
  assert.equal(Object.keys(await serverEvents(page)).length, 8);
}));

test('되돌리기: 끊긴 채 누른 기록(아직 안 보낸 것)은 보낼 목록에서 빠져, 연결돼도 서버에 가지 않는다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await page.evaluate(() => window.__fake.db.goOffline());
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(200);
  assert.equal((await journal(page)).length, 1);
  assert.equal(await page.locator('#rec-events .ev').count(), 2);
  await page.click('#undo-btn');
  assert.equal(await journal(page), null, '보낼 목록에서 뺐다');
  assert.equal(await page.locator('#rec-events .ev').count(), 1);
  await page.evaluate(() => window.__fake.db.goOnline()); await page.waitForTimeout(400); await settle(page);
  assert.equal(Object.keys(await serverEvents(page)).length, 6, '서버에 가지 않았다');
  assert.equal(await page.locator('#rec-events .ev').count(), 1);
  await reopen(page, await serverState(page));
  assert.equal(await page.locator('#rec-events .ev').count(), 1, '다시 열어도 되살아나지 않는다');
}));

test('되돌리기: 저장된 뒤 끊긴 채 되돌리고 앱이 꺼져도, 다음에 열 때 지워진다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await settle(page);
  assert.equal(Object.keys(await serverEvents(page)).length, 7);
  await page.evaluate(() => window.__fake.db.goOffline());
  await page.click('#undo-btn'); await page.waitForTimeout(200);
  assert.equal(await page.locator('#rec-events .ev').count(), 1, '화면에서는 바로 빠진다');
  const j = await journal(page);
  assert.deepEqual([j.length, j[0].kind], [1, 'remove'], '지우기가 기기에 적혀 있다');
  assert.equal(Object.keys(await serverEvents(page)).length, 7, '서버는 아직 모른다');
  await reopen(page, await serverState(page));
  assert.deepEqual(Object.keys(await serverEvents(page)).sort(), Object.keys(sampleEvents()).sort());
  assert.equal(await journal(page), null);
  assert.equal(await page.locator('#rec-events .ev').count(), 1);
}));

test('되돌리기 띠: 상대가 같은 순간을 먼저 눌러 내 기록이 버려지면 띠도 내려간다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  await reopenFromCache(page, signedIn({ online: false }));
  await waitApp(page);
  await page.evaluate(p => window.__fake.db.serverSet(p, { type: 'sleep', t: Date.now() - 2 * 60 * 1000, by: 'uid-test-b', at: 3 }), `${EV}/e-other`);
  await openNew(page, 'sleep'); await page.click('#tm-ok'); await page.waitForTimeout(200);
  assert.equal(await page.isVisible('#undo'), true);
  await page.evaluate(() => window.__fake.db.goOnline());
  assert.match(await toastText(page), /넣지 않았어요/);
  await settle(page);
  assert.equal(await page.isHidden('#undo'), true, '되돌릴 내 기록이 없으니 띠도 없다 (상대 기록을 지우면 안 된다)');
  assert.ok((await serverEvents(page))['e-other']);
}));

test('둘러보기(?demo=1)에서도 되돌리기가 된다', () => run({ query: '?demo=1' }, async page => {
  await waitApp(page);
  const n = await page.locator('#rec-events .ev').count();
  await openNew(page, 'sleep'); await page.click('#tm-ok');
  assert.equal(await page.locator('#rec-events .ev').count(), n + 1);
  await page.click('#undo-btn');
  assert.equal(await page.locator('#rec-events .ev').count(), n);
  assert.equal(await page.isHidden('#undo'), true);
}));

/* ---------- 2026-12-19: 날짜·시각은 기기 시간대가 아니라 한국 시각 ---------- */
test('한국에 있는 기기에는 시각 안내가 없다', () => run({ fake: signedIn() }, async page => {
  await waitApp(page);
  assert.equal(await page.isHidden('#tz-note'), true);
  await openNew(page, 'sleep');
  assert.equal(await page.isHidden('#tm-tz'), true);
}));

test('해외에서 열어도 날짜·시각·합계·정리표가 한국에서와 같고, 한 줄로 알린다', async () => {
  const snap = async page => {
    await waitApp(page);
    const rec = { date: await page.textContent('#rec-date'), total: (await page.textContent('#rec-total')).replace(/\s/g, ''), rows: (await page.locator('#rec-events .ev').allTextContents()).map(t => t.replace(/\s+/g, ' ').trim()),
      age: await page.textContent('#rec-age'), since: await page.textContent('#rec-since'), strip: await page.locator('#rec-strip .fill').evaluateAll(els => els.map(e => e.getAttribute('style'))) };
    await page.click('#rec-prev');
    rec.prev = { date: await page.textContent('#rec-date'), rows: (await page.locator('#rec-events .ev').allTextContents()).map(t => t.replace(/\s+/g, ' ').trim()), total: (await page.textContent('#rec-total')).replace(/\s/g, '') };
    await page.evaluate(() => document.getElementById('rec-next').click());   // 다음 날 화살표는 화면에 안 보인다(밀어서 넘김)
    await page.click('.tab[data-page="summary"]');
    rec.sum = { range: await page.textContent('#sum-range'), meta: await page.textContent('#sum-meta'), labels: await page.locator('#x-labels .xl').allTextContents(), bars: await page.locator('#chart .bar').evaluateAll(els => els.map(e => e.getAttribute('style') + '|' + e.textContent)), days: await page.locator('#chart .col').evaluateAll(els => els.map(e => e.dataset.day)) };
    await page.click('#sum-range'); await page.waitForSelector('#week-modal:not(.hidden)');
    rec.weeks = [await page.inputValue('#wk-year'), await page.inputValue('#wk-month'), ...(await page.locator('#wk-list .wk').allTextContents()).map(t => t.replace(/\s+/g, ' ').trim())];
    await page.click('#wk-cancel');
    await page.click('.tab[data-page="record"]');
    await page.click('#open-memos');
    rec.memoMonth = await page.textContent('#mm-month'); rec.memoNext = await page.isDisabled('#mm-next');
    await page.click('#mm-prev'); rec.memoPrev = await page.textContent('#mm-month');
    await page.click('#memos-back');
    return rec;
  };
  const fake = () => signedIn({ server: baseServer({ 'dogyeom-sleep': { [HID]: { events: sampleEvents(), memos: { '2026-10-11': { text: '시험 메모', by: UID, at: 1 } }, settings: { birth: '2020-01-15' } } } }) });
  // 한국 시각 11월 1일 00:30 — 로스앤젤레스는 아직 10월 31일 아침, 오클랜드는 같은 날 새벽
  for (const clock of [undefined, '2026-11-01T00:30:00+09:00']) {
    let seoul;
    await run({ fake: fake(), ...(clock ? { clock } : {}) }, async page => { seoul = await snap(page); });
    if (!clock) { assert.equal(seoul.date, '2026년 10월 12일 (월)'); assert.match(seoul.rows[0], /오전6:50/); }
    else { assert.equal(seoul.date, '2026년 11월 1일 (일)'); assert.equal(seoul.memoMonth, '2026년 11월'); assert.match(seoul.sum.range, /^2026년 11월 1일 ~ 11월 7일/); }
    for (const [timezoneId, note] of [['Asia/Ho_Chi_Minh', '이곳보다 2시간 빠름'], ['America/Los_Angeles', '이곳보다 16시간 빠름'], ['Asia/Kolkata', '이곳보다 3시간 30분 빠름'], ['Pacific/Auckland', '이곳보다 4시간 느림']]) {
      await run({ fake: fake(), timezoneId, ...(clock ? { clock } : {}) }, async page => {
        const got = await snap(page);
        assert.deepEqual(got, seoul, timezoneId + ' — 한국에서 본 화면과 같아야 한다');
        assert.equal(await page.isVisible('#tz-note'), true);
        assert.equal(await page.textContent('#tz-note'), `🌏 시각은 모두 한국 시각이에요 (${note})`);
      });
    }
  }
});

test('해외에서 새 기록: 시계는 한국 시각으로 뜨고, 그대로 저장하면 지금 순간으로 들어간다 (손으로 고르는 시각도 한국 시각)', () => run({ fake: signedIn(), timezoneId: 'Asia/Ho_Chi_Minh' }, async page => {
  await waitApp(page);
  await openNew(page, 'sleep');
  assert.deepEqual(await modalTime(page), { date: '2026-10-12', time: '20:00' });
  assert.equal(await page.textContent('#tm-tz'), '한국 시각으로 넣어요 · 지금 한국 오후 8:00 (이곳 오후 6:00)');
  await page.click('#tm-ok'); await settle(page);
  let added = Object.entries(await serverEvents(page)).filter(([k]) => k.startsWith('-fake'));
  assert.equal(added[0][1].t, kst(2026, 10, 12, 20, 0), '지금 순간');
  assert.equal(await page.textContent('#undo-text'), '🌙 수면 오후 8:00 기록');
  // 지난 날에 손으로: 기본 07:00 → 한국 시각 07:00 으로 저장
  await page.click('#undo-btn'); await settle(page);
  await page.click('#rec-prev'); await page.click('#rec-prev');
  await openNew(page, 'wake');
  assert.deepEqual(await modalTime(page), { date: '2026-10-10', time: '07:00' });
  page.__answer = true; await page.click('#tm-ok'); await settle(page);
  added = Object.entries(await serverEvents(page)).filter(([k]) => k.startsWith('-fake'));
  assert.equal(added.length, 1);
  assert.equal(added[0][1].t, kst(2026, 10, 10, 7, 0));
  // 달력은 한국 날짜의 오늘까지
  await page.click('#rec-date');
  assert.equal(await page.getAttribute('#rec-date-input', 'max'), '2026-10-12');
}));

test('해외의 자정은 날을 넘기지 않고, 한국의 자정에 새 날로 간다', () => run({ fake: signedIn(), timezoneId: 'Asia/Ho_Chi_Minh', clock: '2026-10-12T23:59:00+09:00' }, async page => {
  await waitApp(page);
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 12일 (월)');
  await page.clock.fastForward(2 * 60 * 1000);                       // 한국 00:01 (이곳은 22:01)
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 13일 (화)');
  await page.clock.fastForward(2 * 3600 * 1000);                     // 이곳의 자정을 지나도
  assert.equal(await page.textContent('#rec-date'), '2026년 10월 13일 (화)');
}));

test('코드가 기기 시간대의 달력·시계 칸을 쓰지 않는다 (안내 글의 「이곳 시각」 한 곳만)', () => {
  const fs = require('fs');
  const lines = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').split(/\r?\n/).filter(l => /\.(?:get|set)(?:Hours|Minutes|Date|Day|Month|FullYear)\(|new Date\(\s*\d|new Date\(\s*[a-z]+\s*,/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));
  assert.deepEqual(lines('sleep.js'), []);
  const app = lines('app.js');
  assert.equal(app.length, 1, app.join('\n'));
  assert.match(app[0], /function hereClock/);
});

test('index.html 에 줄 안 스크립트·바깥 스크립트가 없다 (응답 머리 script-src 가 막는다)', () => {
  const html = require('fs').readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.ok(tags.length >= 6);
  for (const t of tags) { assert.match(t[1], /\bsrc="(?:js|vendor)\/[^"]+"/, '같은 출처 파일만: ' + t[0].slice(0, 80)); assert.equal(t[2].trim(), ''); }
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, '줄 안 이벤트 속성도 없다');
});

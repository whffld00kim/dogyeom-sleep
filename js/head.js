/* 도겸 수면 — 화면을 그리기 전에 먼저 도는 짧은 일 셋 (2026-12-18, index.html 의 줄 안 스크립트에서 옮김 — 페이지 안에 스크립트를 직접 쓰지 않는다:
   firebase.json 의 Content-Security-Policy script-src 가 줄 안 스크립트를 막는다). index.html 의 <link rel="manifest"> 바로 뒤에서 부른다 */
(function () {
  'use strict';
  // ① 옛 주소(github.io)로 열면 새 주소로 넘긴다 (2026-10-16). 이 기기에 못 보낸 기록(dsleep_pending)이 남아 있으면 넘기지 않고
  //    앱을 띄워 먼저 보내게 한다 — 그 기록은 옛 주소의 보관함에만 있다. 보내고 나면 다음에 열 때 넘어간다
  if (/\.github\.io$/.test(location.hostname)) {
    var pend = null; try { pend = localStorage.getItem('dsleep_pending'); } catch (e) {}
    if (!pend || pend === '[]') { location.replace('https://dogyeom-sleep.web.app/' + location.search + location.hash); return; }
  }
  // ② 탭이면 가로용 설정 파일(manifest-tab.json, "landscape")로 바꿔 끼운다 — 폰·폴드는 manifest.json("natural" = 세로) 그대로 (2026-11-24).
  //    설치할 때 그 페이지에 걸린 설정 파일의 방향이 설치 앱에 박힌다. 탭 = 화면 짧은 변 600 이상 + 긴 변/짧은 변 1.3 이상
  //    (폴드 펼침 약 1.1 · 폰 600 미만). 주소에 ?tab=1 / ?tab=0 이면 그 값이 이긴다. manifest 두 벌 — 이름·아이콘을 고치면 둘 다
  try {
    var a = Math.min(screen.width, screen.height), b = Math.max(screen.width, screen.height);
    var q = /[?&]tab=([01])/.exec(location.search);
    if (q ? q[1] === '1' : (a >= 600 && b / a >= 1.3)) document.querySelector('link[rel="manifest"]').href = 'manifest-tab.json';
  } catch (e) {}
  // ③ 로그인했던 기기면 로그인 버튼 대신 「불러오는 중…」을 먼저 보인다 (css `.resuming .auth …`, app.js noResume 이 뗀다)
  try { if (localStorage.getItem('dsleep_signed_in') === '1') document.documentElement.classList.add('resuming'); } catch (e) {}
})();

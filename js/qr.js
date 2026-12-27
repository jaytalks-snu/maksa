(function () {
  'use strict';
  // 앱 첫 화면 주소로 QR을 만들어요. 모임 자리에서 이 화면을 띄워 두면 처음 오신 분이 카메라로 찍어 바로 열 수 있어요.
  // (카톡 링크를 누르면 카톡 안에서 열려 홈 화면에 추가가 안 되는데, 카메라로 찍으면 사파리·크롬으로 바로 열려요.)
  var app = document.getElementById('app');
  TM.setBanner(null);
  var url = location.origin + location.pathname.replace(/[^\/]*$/, '');
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function svg() {
    try {
      var q = qrcode(0, 'M');
      q.addData(url);
      q.make();
      return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    } catch (e) {
      return '<p class="hint" style="margin:0">QR을 만들 수 없어요. 아래 주소를 복사해서 보내 주세요.</p>';
    }
  }
  app.innerHTML =
    '<div class="card" style="text-align:center">' +
      '<div class="qr-box" id="qr-box">' + svg() + '</div>' +
      '<p style="margin:12px 0 2px;font-size:17px;font-weight:800">폰 카메라로 이 QR을 찍어 주세요</p>' +
      '<p class="hint" style="margin:0">열린 화면에서 <b>이름을 고르고 참여</b>한 뒤, <b>홈 화면에 추가</b>하면 앱처럼 쓸 수 있어요.</p>' +
      '<p class="hint" style="margin:10px 0 0;word-break:break-all">' + esc(url) + '</p>' +
      '<div class="btn-row" style="margin:10px 0 0"><button class="btn ghost" id="qr-copy">주소 복사</button><a class="btn" style="text-decoration:none;text-align:center" href="index.html">홈으로</a></div>' +
    '</div>' +
    '<div class="card"><h2>홈 화면에 추가하는 방법</h2>' +
      '<p style="margin:0 0 6px"><b>아이폰 사파리</b>: 오른쪽 아래 ⋯ → 공유 → 더 보기 → <b>홈 화면에 추가</b> → <b>추가</b></p>' +
      '<p style="margin:0 0 6px"><b>아이폰 크롬</b>: 주소창 왼쪽 끝 공유 버튼 → 더 보기 → <b>홈 화면에 추가</b> → <b>추가</b></p>' +
      '<p style="margin:0"><b>안드로이드</b> 크롬: 오른쪽 위 ⋮ 메뉴 → <b>홈 화면에 추가</b>(또는 앱 설치)</p></div>';
  document.getElementById('qr-copy').addEventListener('click', function () {
    TM.copy(url).then(function () { TM.toast('주소를 복사했어요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
  });
})();

/* 총무 화면: 식사 시작(QR) → 체크인 현황 → 총액 입력·마감 → 승인 현황 */
(function () {
  'use strict';

  var esc = TM.esc, won = TM.won;
  var PAID = '__paid'; // 결제한 카드 칸에서 '회원이 본인 카드로 먼저 냈어요(대납)'를 뜻하는 값
  var app = document.getElementById('app');

  var S = {
    pin: TM.store.get('pin'),
    data: null,        // ledger 응답 (meals, members, topups, balances, settings, group)
    contacts: null,    // 관리자만 볼 수 있는 이메일·번호·신청 (contacts 응답)
    role: '',          // 'admin'(관리자PIN) | 'organizer'(총무PIN)
    sig: '',
    mode: 'home',      // 'home' | 'meal'
    activeId: '',
    dirty: false
  };
  var UI = {
    newMeal: { date: TM.todayYmd(), place: '', memo: '', organizer: '' },
    total: '',
    treater: '',
    treat: '',
    treatFrom: 'own',
    card: '',
    payer: '',
    cardAdd: '',
    receipt: null,
    topup: { name: '', kind: 'in', amount: null, date: TM.todayYmd(), memo: '' },
    addCk: '',
    bulk: {},
    bulkOpen: false,
    addMember: '',
    addEmail: '',
    addPhone: '',
    addBulk: '',
    busy: false
  };

  function active() {
    if (!S.data || !S.activeId) return null;
    for (var i = 0; i < S.data.meals.length; i++) if (S.data.meals[i].id === S.activeId) return S.data.meals[i];
    return null;
  }
  function isFinal(m) { return !m || m.status === 'confirmed' || m.status === 'cancelled'; }
  function unfinished() {
    return S.data.meals.filter(function (m) { return m.status === 'open' || m.status === 'closed' || m.status === 'disputed'; });
  }

  // ───────── 불러오기 ─────────
  function isAdmin() { return S.role === 'admin'; }

  function loadContacts() {
    if (!S.pin || !isAdmin()) return Promise.resolve();
    return TM.post('contacts', { pin: S.pin }).then(function (r) { S.contacts = r.contacts || []; }).catch(function () { /* 서버를 아직 새 버전으로 배포하지 않았으면 연락처 기능만 빠져요 */ });
  }

  function pendingContacts() {
    return (S.contacts || []).filter(function (c) { return c.state === 'pending'; });
  }

  function load(opts) {
    var wantContacts = !(opts && opts.contacts === false) || !S.contacts;
    return Promise.all([opts && opts.ledger ? opts.ledger : TM.get('ledger'), wantContacts ? loadContacts() : Promise.resolve()]).then(function (arr) {
      var d = arr[0];
      var firstLoad = !S.data;
      S.data = d;
      if (firstLoad) {
        var un = unfinished();
        var saved = TM.store.get('active');
        var keep = d.meals.filter(function (m) { return m.id === saved && m.status !== 'cancelled'; })[0];
        // 총무는 직전에 보던 진행 중인 식사로 바로 이어서 들어가요. 관리자는 항상 홈(목록)에서 시작해요. (충전·명단·카드 관리가 홈에 있어서)
        if (un.length && !isAdmin() && keep && !isFinal(keep)) { S.mode = 'meal'; S.activeId = keep.id; prefill(active()); try { history.replaceState({ tm: 'home' }, ''); } catch (e) {} pushMealState(); }
      }
      var sig = JSON.stringify(d.meals) + '|' + d.members.join(',') + '|' + (S.contacts || []).map(function (c) { return c.name + c.state + c.reqAt + c.phone; }).join(',');
      var changed = sig !== S.sig;
      S.sig = sig;
      if (opts && opts.force) { render(); return; }
      if (!changed) return;
      if (isEditing()) { S.dirty = true; updatePreview(); return; }
      render();
    });
  }

  function isEditing() {
    var ae = document.activeElement;
    return !!(ae && app.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName));
  }

  function prefill(m) {
    if (!m) return;
    UI.total = m.total ? String(m.total) : '';
    UI.treat = m.treat > 0 ? String(m.treat) : '';
    UI.treater = m.treat > 0 ? (m.treater || '') : '';
    UI.treaterOther = false;
    UI.treatFrom = m.treat > 0 && m.treatFrom === 'balance' ? 'balance' : 'own';
    UI.card = m.payer ? PAID : (m.card || '');
    UI.payer = m.payer || '';
    UI.receipt = null;
  }

  // ───────── 공통 조각 ─────────
  function qrSvg(url) {
    try {
      var qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (e) {
      return '<div class="empty">QR을 만들 수 없어요.<br>링크를 복사해서 단톡방에 보내주세요.</div>';
    }
  }

  function checkinUrl(m) { return TM.pageUrl('checkin.html', 'm=' + encodeURIComponent(m.id)); }

  function shareText(m) {
    return TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산이에요.\n' +
      (m.status === 'open' ? '참석 체크인 👉 ' : '내 금액 확인하고 승인해 주세요 👉 ') + checkinUrl(m);
  }

  // 승인 현황 요약: 몇 명이 승인했고, 아직 안 한 사람이 누구인지 맨 위에 크게 보여줘요.
  function waitingNames(m) {
    return m.checkins.filter(function (c) { return c.approval === 'pending'; }).map(function (c) { return c.name; });
  }
  function approvalSummary(m) {
    var total = m.checkins.length;
    var done = m.checkins.filter(function (c) { return c.approval === 'approved' || c.approval === 'auto'; }).length;
    var wait = waitingNames(m);
    var disputed = m.checkins.filter(function (c) { return c.approval === 'disputed'; }).length;
    if (!wait.length && !disputed) return '<div class="banner ok" style="margin:0 0 8px"><b>승인 ' + done + '/' + total + '명 · 모두 승인했어요 ✓</b></div>';
    return '<div class="banner ' + (wait.length ? 'warn' : 'bad') + '" style="margin:0 0 8px"><b>승인 ' + done + '/' + total + '명</b>' +
      (wait.length ? '<br>아직 안 한 사람: <b>' + wait.map(esc).join(', ') + '</b>' : '') +
      (disputed ? '<br>이의를 낸 사람이 ' + disputed + '명 있어요' : '') + '</div>';
  }
  // 폰의 공유 창을 열어 카카오톡·문자 등에서 받는 사람을 고르게 해요. 공유 창을 못 쓰면 문구를 복사해요.
  function shareOrCopy(txt, copiedMsg) {
    if (navigator.share) {
      return navigator.share({ text: txt }).catch(function (err) {
        if (err && err.name === 'AbortError') return; // 공유창을 닫았을 때
        return TM.copy(txt).then(function () { TM.toast(copiedMsg); }, function () { TM.toast('복사하지 못했어요.', true); });
      });
    }
    return TM.copy(txt).then(function () { TM.toast(copiedMsg); }, function () { TM.toast('복사하지 못했어요.', true); });
  }
  function personText(m, name) {
    return name + '님, ' + TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산 승인이 아직이에요.\n내 금액 확인하고 승인해 주세요 👉 ' + checkinUrl(m);
  }
  function waitingText(m) {
    var wait = waitingNames(m);
    return TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산 승인이 아직이에요.\n' +
      wait.join(', ') + '님, 내 금액 확인하고 승인해 주세요 👉 ' + checkinUrl(m);
  }

  function approvalList(m) {
    var rows = m.checkins.map(function (c) {
      var reason = c.approval === 'disputed' && c.reason ? '<div class="reason">“' + esc(c.reason) + '”</div>' : '';
      var ask = m.status === 'closed' && c.approval === 'pending'
        ? '<div><button class="btn ghost sm" style="margin-top:6px" data-act="ask-approve" data-name="' + esc(c.name) + '">승인 요청 보내기</button></div>' : '';
      return '<li style="display:block"><div class="stat-line" style="align-items:center"><div class="who">' + esc(c.name) + (c.by === '총무' ? ' <span class="proxy">총무가 체크인</span>' : '') + reason + '</div><div class="right"><span class="amt">' +
        won(c.amount) + '</span>' + TM.approvalBadge(c.approval) + '</div></div>' + ask + '</li>';
    }).join('');
    return '<ul class="list">' + rows + '</ul>';
  }

  function mealRow(m) {
    var sub = [m.organizer ? '총무 ' + m.organizer : '', m.place, m.status === 'open' ? m.checkins.length + '명 체크인' : (m.treatAll ? m.treater + '님이 쏨 · ' + m.count + '명' : m.total ? won(m.total) + (m.treat > 0 ? ' (' + m.treater + ' ' + won(m.treat) + ' 쏨)' : '') + ' · ' + m.count + '명' : '')]
      .filter(Boolean).join(' · ');
    return '<li data-act="open-meal" data-id="' + esc(m.id) + '" style="cursor:pointer"><div class="who">' + esc(TM.fmtDate(m.date)) +
      '<div class="hint" style="margin:0">' + esc(sub) + '</div></div><div class="right">' + TM.statusBadge(m.status) + '</div></li>';
  }

  // ───────── 로그인 ─────────
  function viewLogin() {
    return '<div class="card"><h2>총무 확인</h2><p class="hint" style="margin:0 0 12px">구글 시트 “설정” 탭의 총무PIN(충전·명단까지 관리하는 관리자는 관리자PIN)을 입력해주세요. 이 기기에만 저장돼요.</p>' +
      '<input type="password" id="pin" inputmode="numeric" autocomplete="off" placeholder="총무 PIN">' +
      '<div class="btn-row"><button class="btn" data-act="login">들어가기</button></div></div>' +
      '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a></p>';
  }

  // ───────── 잔액·충전 ─────────
  function balanceRows() {
    var d = S.data, bal = d.balances || {};
    return Object.keys(bal)
      .filter(function (n) { return d.members.indexOf(n) >= 0 || bal[n].balance !== 0; })
      .map(function (n) { return { name: n, active: d.members.indexOf(n) >= 0, b: bal[n] }; })
      .sort(function (a, b) { return a.b.balance - b.b.balance || (a.name < b.name ? -1 : 1); });
  }

  function lowNames() {
    var st = S.data.settings || {};
    return balanceRows().filter(function (r) { return r.active && TM.isLow(TM.proj(r.b), st); });
  }

  function topupForm() {
    var d = S.data, st = d.settings || {}, f = UI.topup;
    var names = d.members.slice();
    balanceRows().forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); });
    var amount = f.amount !== null ? f.amount : (f.kind === 'in' ? String(st.topup || 50000) : '');
    return '<h2 style="margin-top:20px">충전 기록</h2>' +
      '<p class="hint" style="margin:0 0 4px">모임통장에 입금된 것을 확인한 뒤 기록하세요.</p>' +
      '<label class="field" for="tp-name">누가</label><select id="tp-name"><option value="">이름 선택</option>' +
      names.map(function (n) { return '<option value="' + esc(n) + '"' + (n === f.name ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>' +
      '<div class="row"><div><label class="field" for="tp-kind">구분</label><select id="tp-kind">' +
      '<option value="in"' + (f.kind === 'in' ? ' selected' : '') + '>충전</option>' +
      '<option value="out"' + (f.kind === 'out' ? ' selected' : '') + '>환급(돌려줌)</option></select></div>' +
      '<div><label class="field" for="tp-amount">금액 (원)</label><input type="tel" id="tp-amount" inputmode="numeric" value="' + esc(amount) + '"></div></div>' +
      '<div class="row"><div><label class="field" for="tp-date">날짜</label><input type="date" id="tp-date" value="' + esc(f.date) + '"></div>' +
      '<div><label class="field" for="tp-memo">메모 (선택)</label><input type="text" id="tp-memo" maxlength="50" value="' + esc(f.memo) + '"></div></div>' +
      '<div class="btn-row"><button class="btn" data-act="add-topup">기록하기</button></div>';
  }

  function topupHistory() {
    var list = (S.data.topups || []).slice(0, 6);
    if (!list.length) return '';
    return '<h2 style="margin-top:20px">최근 충전 기록</h2><ul class="list">' + list.map(function (t) {
      return '<li><div class="who">' + esc(t.name) + '<div class="hint" style="margin:0">' + esc(TM.fmtDate(t.date)) + (t.memo ? ' · ' + esc(t.memo) : '') + '</div></div>' +
        '<div class="right"><span class="amt">' + (t.amount > 0 ? '+' : '') + won(t.amount) + '</span>' +
        '<button class="btn ghost sm" data-act="rm-topup" data-id="' + esc(t.id) + '" aria-label="기록 취소">취소</button></div></li>';
    }).join('') + '</ul>';
  }

  function balanceCard() {
    var d = S.data, rows = balanceRows(), st = d.settings || {};
    if (!rows.length) return '';
    var total = rows.reduce(function (sum, r) { return sum + r.b.balance; }, 0);
    var low = lowNames();
    var h = '<div class="card"><h2>모임통장 잔액 <span class="count">장부 합계 ' + won(total) + '</span></h2><ul class="list">' +
      rows.map(function (r) {
        var isLow = r.active && TM.isLow(TM.proj(r.b), st);
        var left = TM.mealsLeft(TM.proj(r.b), st);
        var badge = isLow ? '<span class="badge bad">' + (TM.proj(r.b) < 0 ? '마이너스' + (r.b.negDays ? ' ' + r.b.negDays + '일째' : '') : '충전 필요') + (left !== null ? ' · ' + left + '회분' : '') + '</span>' : '';
        var acts = badge +
          (isLow ? '<button class="btn ghost sm" data-act="nudge" data-name="' + esc(r.name) + '">독촉 보내기</button>' : '') +
          (isAdmin() ? '<button class="btn ghost sm" data-act="fill-topup" data-name="' + esc(r.name) + '">충전</button>' : '') +
          (r.b.pending ? '<span class="hint" style="margin-left:auto">대기 ' + won(r.b.pending) + '</span>' : '');
        // 두 줄: 윗줄은 이름과 잔액, 아랫줄은 상태와 버튼 (좁은 화면에서도 이름이 잘리지 않게)
        return '<li style="display:block"><div class="stat-line" style="align-items:center"><div class="who">' + esc(r.name) + (r.active ? '' : '<span class="tag">명단 제외</span>') + '</div>' +
          '<span class="amt"' + (r.b.balance < 0 ? ' style="color:var(--bad)"' : '') + '>' + won(r.b.balance) + '</span></div>' +
          (acts ? '<div class="row-act">' + acts + '</div>' : '') + '</li>';
      }).join('') + '</ul>' +
      '<p class="hint">확정된 식사만 차감해요. 경고는 승인 대기분까지 뺀 예상 잔액 기준이에요(한 번 식사 금액 ' + (st.typical ? won(st.typical) : '아직 없음') + ' × 2 이하). 장부 합계가 실제 모임통장 잔액과 맞는지 가끔 비교해 보세요.</p>';
    if (low.length) h += '<div class="btn-row"><button class="btn ghost" data-act="copy-low">충전 안내 문구 복사 (' + low.length + '명)</button></div>';
    if (!isAdmin()) return h + '<p class="hint">충전·환급 기록은 관리자만 할 수 있어요. 충전이 필요한 사람이 있으면 관리자에게 알려 주세요.</p></div>';
    return h + topupForm() + topupHistory() + '</div>';
  }

  // 가장 위에 보이는 경고: 충전이 필요한 사람, 이메일이 없어 자동 안내가 안 가는 사람
  function riskBanner() {
    var low = lowNames();
    if (!low.length) return '';
    var mailOn = S.data.hasEmail || {};
    var neg = low.filter(function (r) { return TM.proj(r.b) < 0; });
    var noMail = low.filter(function (r) { return !mailOn[r.name]; });
    var h = '<div class="banner bad"><b>' + (neg.length ? '⚠ 마이너스 예정 ' + neg.length + '명 · ' : '') + '충전이 필요한 사람 ' + low.length + '명</b><br>' +
      low.map(function (r) { return esc(r.name) + ' ' + won(TM.proj(r.b)); }).join(' · ');
    if (noMail.length) h += '<br><small>이메일이 없어 자동 안내가 안 가요: ' + noMail.map(function (r) { return esc(r.name); }).join(', ') + ' — 단톡방에 직접 알려 주세요.</small>';
    return h + '</div>';
  }

  function lowMessage() {
    var st = S.data.settings || {};
    var lines = lowNames().map(function (r) { return '- ' + r.name + ' (예상 잔액 ' + won(TM.proj(r.b)) + ')'; });
    return '[' + (S.data.group || '식사 정산') + '] 모임통장 충전이 필요해요\n' + lines.join('\n') + '\n\n' +
      won(st.topup || 50000) + '씩 충전해 주세요.' + (st.note ? '\n' + st.note : '');
  }

  // 회원이 신청한 이메일·휴대폰 번호 승인 대기
  function contactRequestsCard() {
    var list = pendingContacts();
    if (!list.length) return '';
    return '<div class="card"><h2>연락처 승인 대기 <span class="count">' + list.length + '명</span></h2>' +
      '<p class="hint" style="margin:0 0 8px">번호가 맞는지 폰 연락처에서 이름을 검색해 확인한 뒤 승인하세요. 모르는 번호면 단톡방이나 개인톡으로 물어보세요.</p><ul class="list">' +
      list.map(function (c) {
        return '<li><div class="who">' + esc(c.name) + '<div class="hint" style="margin:0;font-weight:400">' + esc(c.reqPhone) + ' · ' + esc(c.reqEmail) + '</div></div>' +
          '<div class="right"><button class="btn sm" data-act="approve-contact" data-name="' + esc(c.name) + '">승인</button>' +
          '<button class="btn ghost sm" data-act="reject-contact" data-name="' + esc(c.name) + '">거절</button></div></li>';
      }).join('') + '</ul>' +
      (list.length > 1 ? '<div class="btn-row"><button class="btn ghost" data-act="approve-all">모두 승인 (' + list.length + '명)</button></div>' : '') + '</div>';
  }

  // 충전이 필요한 한 사람에게 보낼 개인 문구
  function nudgeMessage(name) {
    var st = S.data.settings || {}, b = (S.data.balances || {})[name], p = TM.proj(b);
    return '[' + (S.data.group || '식사 정산') + '] ' + name + '님, 모임통장 ' + (p < 0 ? '잔액이 마이너스(' + won(p) + ')예요.' : '예상 잔액이 ' + won(p) + '이에요.') +
      ' 다음 식사 전에 ' + won(st.topup || 50000) + '을 충전해 주세요.' + (st.note ? '\n' + st.note : '');
  }

  // ───────── 홈 ─────────
  function viewHome() {
    var d = S.data, nm = UI.newMeal, h = '';
    h += '<p class="hint" style="margin:0 0 8px">' + (isAdmin() ? '관리자로 들어왔어요 · 충전·환급, 명단, 연락처 승인도 할 수 있어요.' : '총무로 들어왔어요 · 충전·환급과 명단 관리는 관리자가 해요.') + '</p>';
    h += '<div class="card"><h2>새 식사 시작</h2>' +
      '<label class="field" for="nm-date">날짜</label><input type="date" id="nm-date" value="' + esc(nm.date) + '">' +
      '<label class="field" for="nm-org">오늘 총무 (선택 · 그날 가장 많이 진 사람)</label><select id="nm-org"><option value="">선택 안 함</option>' +
      d.members.map(function (n) { return '<option value="' + esc(n) + '"' + (n === nm.organizer ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>' +
      '<label class="field" for="nm-place">장소 (선택)</label><input type="text" id="nm-place" maxlength="40" placeholder="예) 야탑 칼국수" value="' + esc(nm.place) + '">' +
      '<label class="field" for="nm-memo">메모 (선택)</label><input type="text" id="nm-memo" maxlength="100" placeholder="예) 시월 정기모임" value="' + esc(nm.memo) + '">' +
      '<div class="btn-row"><button class="btn ball" data-act="create">식사 시작 · QR 만들기</button></div></div>';

    var un = unfinished();
    if (un.length) {
      h += '<div class="card"><h2>진행 중인 식사 <span class="count">' + un.length + '</span></h2><ul class="list">' + un.map(mealRow).join('') + '</ul></div>';
    }
    h += contactRequestsCard();
    h += payerDueCard();
    h += riskBanner();
    h += balanceCard();

    var recent = d.meals.filter(function (m) { return isFinal(m); }).slice(0, 8);
    if (recent.length) {
      h += '<div class="card"><h2>최근 식사</h2><ul class="list">' + recent.map(mealRow).join('') + '</ul>' +
        '<p class="hint">눌러서 열면 다시 열기·취소를 할 수 있어요.</p></div>';
    }

    if (isAdmin()) h += auditCard();
    if (isAdmin()) h += cardsCard();

    var mailOn = d.hasEmail || {};
    var phones = {};
    (S.contacts || []).forEach(function (c) { if (c.phone) phones[c.name] = c.phone; });
    var notReg = S.contacts ? S.contacts.filter(function (c) { return c.state !== 'ok'; }).map(function (c) { return c.name; }) : [];
    h += '<div class="card"><h2>명단 <span class="count">' + d.members.length + '명</span></h2>' +
      (S.contacts ? '<p class="hint" style="margin:0 0 8px">연락처 등록 ' + (S.contacts.length - notReg.length) + '/' + S.contacts.length + '명' +
        (notReg.length ? ' · 아직: ' + notReg.map(esc).join(', ') : ' ✓') + '</p>' : '') +
      (d.members.length
        ? '<div class="chips">' + d.members.map(function (n) {
            return '<span class="chip">' + esc(n) +
              (phones[n] ? '<a href="tel:' + esc(phones[n].replace(/-/g, '')) + '" title="' + esc(phones[n]) + '로 전화" aria-label="' + esc(n) + ' 전화">📞</a>' : '') +
 
              (isAdmin() && mailOn[n] ? '<button data-act="test-mail" data-name="' + esc(n) + '" title="알림 메일 테스트" aria-label="' + esc(n) + ' 알림 메일 테스트">✉</button>' : '') +
              (isAdmin() ? '<button data-act="rm-member" data-name="' + esc(n) + '" aria-label="' + esc(n) + ' 빼기">✕</button>' : '') + '</span>';
          }).join('') + '</div>'
        : '<p class="hint" style="margin:0 0 8px">아직 명단이 비어 있어요. 모임 사람들 이름을 추가해주세요.</p>') +
      (isAdmin() ? '<label class="field" for="am">이름</label><input type="text" id="am" maxlength="20" placeholder="새 이름" value="' + esc(UI.addMember) + '">' +
      '<label class="field" for="am-email">이메일 (선택 · 충전 알림 메일용)</label><input type="text" id="am-email" inputmode="email" autocomplete="off" placeholder="name@example.com" value="' + esc(UI.addEmail) + '">' +
      '<label class="field" for="am-phone">휴대폰 (선택)</label><input type="tel" id="am-phone" inputmode="tel" autocomplete="off" placeholder="010-1234-5678" value="' + esc(UI.addPhone) + '">' +
      '<div class="btn-row"><button class="btn ghost" data-act="add-member">추가</button></div>' +
      '<details class="meal" style="margin-top:12px"><summary><div class="t">여러 명 한 번에 추가</div><div class="s">카톡 명단 붙여 넣기</div></summary>' +
      '<p class="hint" style="margin:8px 0">한 줄에 한 명씩 붙여 넣으세요. 1. 2. 같은 번호나 빈 줄, 이미 있는 이름은 알아서 처리돼요.</p>' +
      '<textarea id="am-bulk" placeholder="홍길동&#10;김철수&#10;이영희">' + esc(UI.addBulk) + '</textarea>' +
      '<div class="btn-row"><button class="btn" data-act="add-members">한 번에 추가</button></div></details>' +
      contactManage() +
      '<p class="hint">이메일을 넣어 두면 잔액이 기준 이하가 될 때 그 사람에게 충전 안내 메일이 가요. 이미 있는 이름에 이메일을 넣으려면 같은 이름으로 다시 추가하세요. ✉ 표시를 누르면 테스트 메일을 보내요. 명단에서 빼도 지난 기록은 그대로 남아요.</p>' : '<p class="hint" style="margin:8px 0 0">명단 추가·수정과 연락처 관리는 관리자가 해요. 명단에 없는 사람이 있으면 관리자에게 알려 주세요.</p>') + '</div>';

    h += '<p class="footer-links"><a href="' + esc(TM.pageUrl('ledger.html')) + '">장부 보기</a></p>';
    return h;
  }

  // ───────── 식사 패널 ─────────
  function backLink() {
    return '<p style="margin:0 0 12px"><a href="#" data-act="home" style="color:var(--court-2);font-weight:700;text-decoration:none">← 목록으로</a></p>';
  }

  function receiptStatus(m) {
    if (UI.receipt) return '사진을 골랐어요 ✓ 마감하면 함께 올라가요.';
    if (m.hasReceipt) return '이미 올라가 있어요 ✓ <a href="#" data-act="show-receipt">보기</a> · 바꾸려면 새 사진을 고르세요.';
    return '아직 없어요.';
  }

  // ───────── 결제 카드 ─────────
  function cardList() { return ((S.data && S.data.settings) || {}).cards || []; }
  function cardRequired() { return !!((S.data && S.data.settings) || {}).cardRequired; }
  // 마감할 때 결제 방법이 정해졌는지: 카드를 골랐거나, 대납이면 낸 사람을 골랐거나
  function payChosen() { return UI.card === PAID ? !!UI.payer : !!UI.card; }
  function paidOptions(m) {
    var names = S.data.members.slice();
    return '<option value="">먼저 낸 사람 고르기</option>' + names.map(function (n) { return '<option value="' + esc(n) + '"' + (n === UI.payer ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('');
  }
  function cardOptions(cur, blank) {
    var list = cardList().slice();
    if (cur && list.indexOf(cur) < 0) list.push(cur);
    return '<option value="">' + esc(blank) + '</option>' + list.map(function (n) { return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('');
  }
  // 마감한 식사에서 카드를 잘못 골랐을 때 고치는 칸
  function cardFix(m) {
    if (m.payer || (!cardList().length && !m.card)) return '';
    return '<label class="field" for="card-fix" style="margin-top:0">결제 카드</label><select id="card-fix">' + cardOptions(m.card, '기록 없음') + '</select>' +
      '<p class="hint" style="margin:4px 0 8px">잘못 골랐다면 여기서 바로 고칠 수 있어요.</p>';
  }
  // 관리자만: 결제 카드를 가진 사람 목록 관리
  // ───────── 공정성 점검 (관리자 전용) ─────────
  function auditCard() {
    var A = UI.audit || {};
    var h = '<div class="card"><h2>공정성 점검 <span class="count">월 1회</span></h2>' +
      '<p class="hint" style="margin:0 0 10px">앱 안의 기록이 서로 맞는지 계산하고, Toss 모임통장 잔액과도 맞는지 확인해요. 한 달에 한 번쯤 해 보세요. 관리자만 볼 수 있어요.</p>';
    if (!A.report) {
      return h + '<div class="btn-row"><button class="btn" data-act="audit-run">' + (A.busy ? '점검하는 중…' : '점검하기') + '</button></div>' +
        (A.err ? '<div class="banner bad" style="margin:10px 0 0">' + esc(A.err) + '</div>' : '') + auditHistory(A) + '</div>';
    }
    var r = A.report;
    var bad = r.checks.filter(function (c) { return !c.ok; }).length;
    h += '<div class="banner ' + (bad ? 'bad' : 'ok') + '" style="margin:0 0 10px">' + (bad ? '확인이 필요한 항목이 ' + bad + '개 있어요.' : '앱 안의 모든 점검 항목이 이상 없어요 ✓') + '</div>';
    h += '<ul class="list">' + r.checks.map(function (c) {
      return '<li style="display:block"><div><b>' + (c.ok ? '✓ ' : '⚠ ') + esc(c.title) + '</b></div>' +
        '<div class="hint" style="margin:2px 0 0">' + esc(c.detail) + '</div>' +
        (c.items && c.items.length ? '<ul style="margin:6px 0 0;padding-left:18px">' + c.items.slice(0, 8).map(function (x) { return '<li class="hint" style="margin:0;list-style:disc">' + esc(x) + '</li>'; }).join('') +
          (c.items.length > 8 ? '<li class="hint" style="margin:0;list-style:none">… 외 ' + (c.items.length - 8) + '건</li>' : '') + '</ul>' : '') + '</li>';
    }).join('') + '</ul>';
    h += '<h3 style="margin:16px 0 6px">Toss 모임통장과 맞는지</h3>' +
      '<p class="hint" style="margin:0 0 8px">앱이 계산한 모임통장 예상 잔액은 <b>' + won(r.expected) + '</b>이에요. (충전 ' + won(r.topSum) + ' − 모임카드로 결제한 금액 ' + won(r.cardOut) + ', 아직 돌려주지 않은 대납과 진행 중인 식사는 제외)</p>' +
      '<label class="field" for="audit-toss">Toss 모임통장의 지금 잔액 (원)</label><input type="text" id="audit-toss" inputmode="numeric" placeholder="예: 1,250,000" value="' + esc(fmtN(A.toss)) + '">' +
      '<label class="field" for="audit-memo">메모 (선택)</label><input type="text" id="audit-memo" maxlength="100" placeholder="예: 이자 120원 포함" value="' + esc(A.memo || '') + '">' +
      '<div class="btn-row"><button class="btn" data-act="audit-save">' + (A.busy ? '저장하는 중…' : '점검 결과 저장') + '</button>' +
      '<button class="btn ghost" data-act="audit-run">다시 점검</button></div>';
    if (A.last) {
      h += '<div class="banner ' + (A.last.diff === 0 ? 'ok' : 'bad') + '" style="margin:10px 0 0">' + (A.last.diff === 0
        ? 'Toss 잔액 ' + won(A.last.toss) + ' = 앱 예상 잔액 ✓ 차이가 없어요.'
        : 'Toss 잔액 ' + won(A.last.toss) + '이 앱 예상보다 ' + won(Math.abs(A.last.diff)) + (A.last.diff > 0 ? ' 많아요' : ' 적어요') + '. 입금 누락, 이자, 카드 결제 누락 등을 확인해 보세요.') + '</div>';
    }
    return h + auditHistory(A) + '<p class="footer-links" style="margin:10px 0 0"><a href="#" data-act="audit-close">닫기</a></p></div>';
  }
  function fmtN(v) { v = String(v || ''); var neg = v.charAt(0) === '-'; return (neg ? '-' : '') + v.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function auditHistory(A) {
    var hs = (A.history || []).slice(0, 6);
    if (!hs.length) return '';
    return '<h3 style="margin:16px 0 6px">지난 점검</h3><ul class="list">' + hs.map(function (x) {
      return '<li><div class="who">' + esc(TM.fmtDate(x.date)) + (x.memo ? '<div class="hint" style="margin:0">' + esc(x.memo) + '</div>' : '') + '</div>' +
        '<div class="right"><span class="amt">' + won(x.toss) + '</span><div class="hint" style="margin:0;text-align:right;color:' + (x.diff === 0 ? 'var(--ok)' : 'var(--bad)') + '">' +
        (x.diff === 0 ? '차이 없음 ✓' : '차이 ' + (x.diff > 0 ? '+' : '−') + won(Math.abs(x.diff))) + '</div></div></li>';
    }).join('') + '</ul>';
  }

  // 쏜 사람 고르기: 목록에서 고르는 선택 상자예요. (체크인한 사람 먼저, 잔액으로 쏠 때는 체크인한 사람만)
  function treaterPicker(m, who) {
    var ck = m.checkins.map(function (c) { return c.name; });
    var bal = UI.treatFrom === 'balance';
    var others = bal ? [] : who.filter(function (n) { return ck.indexOf(n) < 0; });
    var inList = ck.indexOf(UI.treater) >= 0 || others.indexOf(UI.treater) >= 0;
    var other = !bal && (UI.treaterOther || (UI.treater && !inList));
    var opt = function (n) { return '<option value="' + esc(n) + '"' + (!other && n === UI.treater ? ' selected' : '') + '>' + esc(n) + '</option>'; };
    return '<label class="field" for="treater-sel">쏜 사람</label><select id="treater-sel"><option value="">이름 고르기</option>' +
      (ck.length ? '<optgroup label="이 식사에 체크인한 사람">' + ck.map(opt).join('') + '</optgroup>' : '') +
      (others.length ? '<optgroup label="그 외 회원">' + others.map(opt).join('') + '</optgroup>' : '') +
      (bal ? '' : '<option value="__other"' + (other ? ' selected' : '') + '>명단에 없는 사람 (직접 입력)</option>') + '</select>' +
      '<input type="text" id="treater" maxlength="20" placeholder="이름을 직접 적어주세요" style="margin-top:8px;' + (other ? '' : 'display:none') + '" value="' + esc(other ? UI.treater : '') + '">';
  }

  // 관리자: 등록된 연락처를 보고, 잘못 묶인 사람은 지워서 다시 등록하게 해요.
  function contactManage() {
    if (!isAdmin() || !S.contacts) return '';
    var ok = S.contacts.filter(function (c) { return c.state === 'ok'; });
    if (!ok.length) return '';
    return '<details class="meal" style="margin-top:12px"><summary><div class="t">등록된 연락처 관리</div><div class="s">' + ok.length + '명 · 잘못 등록되었으면 지우기</div></summary>' +
      '<p class="hint" style="margin:8px 0">지우면 그 사람이 다시 등록할 수 있어요. 이메일·번호를 직접 고치려면 위에서 같은 이름으로 다시 추가하세요.</p><ul class="list">' +
      ok.map(function (c) {
        return '<li><div class="who">' + esc(c.name) + '<div class="hint" style="margin:0;font-weight:400">' + esc(c.phone) + ' · ' + esc(c.email) + '</div></div>' +
          '<div class="right"><button class="btn ghost sm" data-act="clear-contact" data-name="' + esc(c.name) + '">지우기</button></div></li>';
      }).join('') + '</ul></details>';
  }

  function cardsCard() {
    var list = cardList();
    var rest = S.data.members.filter(function (n) { return list.indexOf(n) < 0; });
    return '<div class="card"><h2>결제 카드 주인 <span class="count">' + list.length + '명</span></h2>' +
      (list.length
        ? '<div class="chips">' + list.map(function (n) { return '<span class="chip">' + esc(n) + '<button data-act="card-rm" data-name="' + esc(n) + '" aria-label="' + esc(n) + ' 빼기">✕</button></span>'; }).join('') + '</div>'
        : '<p class="hint" style="margin:0 0 8px">비어 있어요. 비우면 식사를 마감할 때 카드를 받지 않아요.</p>') +
      (rest.length ? '<div class="row" style="margin-top:12px"><select id="card-add-sel"><option value="">추가할 사람</option>' +
        rest.map(function (n) { return '<option value="' + esc(n) + '"' + (n === UI.cardAdd ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') +
        '</select><button class="btn sm fixed" data-act="card-add" style="align-self:center">추가</button></div>' : '') +
      '<p class="hint">모임통장 카드를 가진 분들이에요. 총무가 식사를 마감할 때 이 중에서 고르고, 통계에도 쓰여요. 이름은 명단에 있어야 해요. 지난 식사 기록은 그대로 남아요.</p></div>';
  }

  // 대납 안내: 누가 먼저 냈고 돌려줬는지. 돌려줬다는 표시는 관리자만 해요.
  function payerInfo(m) {
    if (!m.payer) return '';
    return '<div class="banner ' + (m.payerDone ? 'ok' : 'bad') + '" style="margin:0 0 8px"><b>' + esc(m.payer) + '님이 본인 카드로 먼저 냈어요 · ' + won(m.payerAmt) + '</b><br>' +
      (m.payerDone ? '모임통장에서 돌려줬어요 ✓' : '아직 돌려주지 않았어요. 모임통장에서 ' + esc(m.payer) + '님께 ' + won(m.payerAmt) + '을 이체해 주세요.') +
      (isAdmin() ? '<div class="btn-row" style="margin-top:8px"><button class="btn sm ' + (m.payerDone ? 'ghost' : '') + '" data-act="settle" data-id="' + esc(m.id) + '" data-done="' + (m.payerDone ? '0' : '1') + '">' + (m.payerDone ? '돌려줬다는 표시 취소' : '돌려줬어요 (정산 완료)') + '</button></div>' : '<br><small>돌려줬다는 표시는 관리자가 해요.</small>') + '</div>';
  }
  // 총무 페이지 홈: 아직 안 돌려준 대납 목록
  function payerDueList() {
    return S.data.meals.filter(function (m) { return m.payer && !m.payerDone && (m.status === 'closed' || m.status === 'confirmed' || m.status === 'disputed'); });
  }
  function payerDueCard() {
    var list = payerDueList();
    if (!list.length) return '';
    var sum = {};
    list.forEach(function (m) { sum[m.payer] = (sum[m.payer] || 0) + m.payerAmt; });
    return '<div class="banner bad"><b>대납 정산 필요 ' + list.length + '건</b><div class="hint" style="margin:4px 0 6px;color:inherit">' +
      Object.keys(sum).map(function (n) { return esc(n) + '님께 ' + won(sum[n]); }).join(' · ') + ' 이체</div><ul class="list" style="margin:0">' +
      list.map(function (m) {
        return '<li><div class="who" data-act="open-meal" data-id="' + esc(m.id) + '" style="cursor:pointer">' + esc(m.payer) + ' · ' + won(m.payerAmt) +
          '<div class="hint" style="margin:0;font-weight:400">' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') + '</div></div>' +
          '<div class="right">' + (isAdmin() ? '<button class="btn sm" data-act="settle" data-id="' + esc(m.id) + '" data-done="1">돌려줬어요</button>' : '') + '</div></li>';
      }).join('') + '</ul>' + (isAdmin() ? '' : '<div class="hint" style="margin:6px 0 0;color:inherit">이체를 확인하고 \'돌려줬어요\'를 누르는 건 관리자가 해요.</div>') + '</div>';
  }

  // 영수증 총액·쏜 금액 안내와 영수증 보기 버튼
  function amountInfo(m) {
    var t = TM.treatLine(m);
    var h = t ? '<p class="hint" style="margin:0 0 6px">' + t + '</p>' : '';
    if (m.id && !m.treatAll) h += payerInfo(m) + cardFix(m);
    if (m.hasReceipt) h += '<p class="hint" style="margin:0 0 6px"><a href="#" data-act="show-receipt">영수증 사진 보기</a></p>';
    return h;
  }

  // 여러 명 한 번에 체크인: 체크박스로 고르고 한 번에 누르기
  function prevAttendees(m) {
    var prev = S.data.meals.filter(function (x) { return x.id !== m.id && (x.status === 'confirmed' || x.status === 'closed') && x.checkins.length; })
      .sort(function (a, b) { var ka = a.date + '|' + a.createdAt, kb = b.date + '|' + b.createdAt; return ka < kb ? 1 : ka > kb ? -1 : 0; })[0];
    return prev ? prev.checkins.map(function (c) { return c.name; }) : [];
  }
  function bulkCount(remain) { return remain.filter(function (n) { return UI.bulk[n]; }).length; }
  function bulkBox(m, remain) {
    if (!remain.length) return '';
    var prevN = prevAttendees(m).filter(function (n) { return remain.indexOf(n) >= 0; });
    var cnt = bulkCount(remain);
    return '<details class="opt" id="bulk-box"' + (UI.bulkOpen ? ' open' : '') + '><summary>여러 명 한 번에 체크인</summary>' +
      '<p class="hint" style="margin:6px 0 8px">오늘 함께한 사람을 모두 체크하고 한 번에 눌러요. 대신 체크인된 분도 본인 폰에서 금액을 확인하고 승인해야 확정돼요.</p>' +
      '<div class="btn-row" style="margin:0 0 8px">' + (prevN.length ? '<button class="btn ghost sm" data-act="bulk-prev">지난 식사 참석자 선택 (' + prevN.length + '명)</button>' : '') +
      '<button class="btn ghost sm" data-act="bulk-all">모두 선택</button><button class="btn ghost sm" data-act="bulk-none">선택 해제</button></div>' +
      '<div class="chk-grid">' + remain.map(function (n) {
        return '<label class="chk"><input type="checkbox" data-bulk="' + esc(n) + '"' + (UI.bulk[n] ? ' checked' : '') + '> ' + esc(n) + '</label>';
      }).join('') + '</div>' +
      '<div class="btn-row"><button class="btn" id="bulk-btn" data-act="bulk-ck"' + (cnt ? '' : ' disabled') + '>' + (cnt ? '선택한 ' + cnt + '명 체크인' : '체크인할 사람을 골라주세요') + '</button></div></details>';
  }
  function updateBulkBtn() {
    var m = active(), b = document.getElementById('bulk-btn');
    if (!m || !b) return;
    var names = m.checkins.map(function (c) { return c.name; });
    var cnt = bulkCount(S.data.members.filter(function (n) { return names.indexOf(n) < 0; }));
    b.disabled = !cnt;
    b.textContent = cnt ? '선택한 ' + cnt + '명 체크인' : '체크인할 사람을 골라주세요';
  }

  function viewOpen(m) {
    var url = checkinUrl(m);
    var names = m.checkins.map(function (c) { return c.name; });
    var h = backLink();

    h += '<div class="card center"><h2>참석자는 이 QR을 찍어주세요</h2><div class="qr-box">' + qrSvg(url) + '</div>' +
      '<p class="url-line">' + esc(url) + '</p>' +
      '<div class="btn-row" style="justify-content:center"><button class="btn ghost sm" data-act="copy-link">링크 복사</button>' +
      '<button class="btn ghost sm" data-act="copy-msg">단톡방에 문구 보내기</button></div></div>';

    var remain = S.data.members.filter(function (n) { return names.indexOf(n) < 0; });
    h += '<div class="card"><h2>총무</h2><select id="org-sel"><option value="">총무 선택 (선택사항)</option>' +
      S.data.members.map(function (n) { return '<option value="' + esc(n) + '"' + (n === m.organizer ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') +
      '</select><p class="hint" style="margin:6px 0 0">그날 식사하는 사람 중 경기에서 가장 많이 진 사람(같으면 나이 어린 사람)이에요. 기록에 남아요.</p></div>';
    h += '<div class="card"><h2>체크인 <span class="count">' + m.checkins.length + '명</span></h2>';
    h += names.length
      ? '<div class="chips">' + names.map(function (n) {
          var pc = m.checkins.filter(function (c) { return c.name === n; })[0];
          return '<span class="chip">' + esc(n) + (pc && pc.by === '총무' ? '<small title="총무가 대신 체크인" style="opacity:.7">·대신</small>' : '') + '<button data-act="rm-ck" data-name="' + esc(n) + '" aria-label="' + esc(n) + ' 빼기">✕</button></span>';
        }).join('') + '</div>'
      : '<p class="hint" style="margin:0">아직 아무도 체크인하지 않았어요.</p>';
    if (remain.length) {
      h += '<div class="row" style="margin-top:12px"><select id="addck"><option value="">대신 체크인할 사람</option>' +
        remain.map(function (n) { return '<option value="' + esc(n) + '"' + (n === UI.addCk ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') +
        '</select><button class="btn sm fixed" data-act="add-ck" style="align-self:center">추가</button></div>';
    }
    h += bulkBox(m, remain) + '</div>';

    var req = !!(S.data.settings || {}).receiptRequired;
    var who = S.data.members.slice();
    h += '<div class="card"><h2>식사가 끝났나요?</h2>' +
      '<label class="field" for="receipt-file">영수증 사진 ' + (req ? '(필수)' : '(선택)') + '</label>' +
      '<input type="file" id="receipt-file" class="file-pick" accept="image/*">' +
      '<p class="hint" id="receipt-status" style="margin:6px 0 0">' + receiptStatus(m) + '</p>' +
      '<label class="field" for="total" style="margin-top:12px">영수증 총액 (원)</label>' +
      '<input type="tel" id="total" inputmode="numeric" placeholder="예) 112000" value="' + esc(UI.total) + '">' +
      '<label class="field" for="card-sel" style="margin-top:12px">결제한 카드 ' + (cardRequired() ? '(필수)' : '(선택)') + '</label><select id="card-sel">' + cardOptions(UI.card === PAID ? '' : UI.card, '카드 주인 고르기') + '<option value="' + PAID + '"' + (UI.card === PAID ? ' selected' : '') + '>회원이 본인 카드로 먼저 냈어요 (대납)</option></select>' +
        (UI.card === PAID ? '<label class="field" for="payer-sel">먼저 낸 사람</label><select id="payer-sel">' + paidOptions(m) + '</select><p class="hint" style="margin:6px 0 0">모임통장에서 그 분께 이 식사 결제액을 돌려줘야 해요. 돌려주면 관리자가 정산 완료로 표시해요.</p>'
          : '<p class="hint" style="margin:6px 0 0">모임통장 카드를 누구 것으로 긁었는지 골라요. 전액을 본인 카드로 쏜 날은 비워 두세요.</p>') +
      '<details class="opt"' + (UI.treat || UI.treater || UI.treatFrom === 'balance' ? ' open' : '') + '><summary>이 중 일부(또는 전부)를 누가 쐈나요? (선택)</summary>' +
      '<label class="field" for="treatfrom">어떻게 쐈나요?</label>' +
      '<select id="treatfrom"><option value="own"' + (UI.treatFrom !== 'balance' ? ' selected' : '') + '>쏜 사람이 본인 카드로 따로 냈어요 (차감 없음)</option>' +
      '<option value="balance"' + (UI.treatFrom === 'balance' ? ' selected' : '') + '>모임통장 카드로 결제하고, 쏜 사람 잔액에서 차감해요</option></select>' +
      '<p class="hint" id="treat-hint" style="margin:6px 0 8px"></p>' +
      treaterPicker(m, who) +
      '<label class="field" for="treat" style="margin-top:10px">쏜 금액 (원)</label>' +
      '<div class="row"><input type="tel" id="treat" inputmode="numeric" placeholder="예) 30000" value="' + esc(UI.treat) + '"><button class="btn ghost sm fixed" data-act="treat-all" style="align-self:center">전액</button></div>' +
      '</details>' +
      '<div class="preview" id="preview"></div>' +
      '<div class="btn-row"><button class="btn" id="close-btn" data-act="close" disabled>금액 확정 · 승인 요청</button></div>' +
      '<p class="hint">체크인한 사람끼리 똑같이 나눠요. 모두 승인하면(또는 대기시간이 지나면) 각자 모임통장 잔액에서 차감돼요.</p></div>';
    return h;
  }

  function viewClosed(m) {
    var h = backLink();
    h += '<div class="card"><h2>승인 대기 중 <span class="count">총 ' + won(m.total) + ' · ' + m.count + '명</span></h2>' +
      approvalSummary(m) + amountInfo(m) +
      '<p class="hint" style="margin:0 0 6px">인당 ' + TM.mealPerText(m) + ' · 응답이 없으면 <b id="cd" data-t="' +
      esc(m.autoConfirmAt) + '">' + esc(TM.timeLeft(m.autoConfirmAt)) + '</b> 뒤 자동 확정</p>' + approvalList(m) +
      (waitingNames(m).length ? '<div class="btn-row"><button class="btn" data-act="copy-waiting">아직 안 한 분께 문구 보내기</button></div>' : '') +
      '<div class="btn-row"><button class="btn ghost" data-act="copy-msg">단톡방에 문구 보내기</button></div>' +
      '<div class="btn-row"><button class="btn ghost" data-act="reopen">금액 고치기 (다시 열기)</button></div>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel">이 식사 취소</button></div></div>';
    return h;
  }

  function viewDisputed(m) {
    var h = backLink();
    h += '<div class="banner bad"><b>이의가 접수됐어요.</b> 내용을 확인하고 금액이나 참석자를 고친 뒤 다시 마감하세요.</div>';
    h += '<div class="card"><h2>이의 현황 <span class="count">총 ' + won(m.total) + ' · ' + m.count + '명</span></h2>' + amountInfo(m) + approvalList(m) +
      '<div class="btn-row"><button class="btn" data-act="reopen">고치려고 다시 열기</button></div>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel">이 식사 취소</button></div></div>';
    return h;
  }

  function viewConfirmed(m) {
    var h = backLink();
    if (m.treatAll) {
      h += '<div class="banner ok"><b>🎉 ' + esc(m.treater) + '님이 쐈어요.</b> 모임통장에서는 차감하지 않았어요.</div>';
      h += '<div class="card"><h2>' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') + '</h2>' +
        '<p class="hint" style="margin:0 0 6px">영수증 ' + won(m.total) + ' · ' + m.count + '명 참석</p>' + amountInfo({ hasReceipt: m.hasReceipt }) +
        '<div class="chips">' + m.checkins.map(function (c) { return '<span class="chip">' + esc(c.name) + '</span>'; }).join('') + '</div>' +
        '<div class="btn-row"><button class="btn ghost" data-act="reopen">잘못됐어요 (다시 열기)</button></div>' +
        '<div class="btn-row"><button class="btn danger" data-act="cancel">기록 취소</button></div></div>';
      return h;
    }
    var how = m.confirmedBy === 'auto' ? '응답 기한이 지나 자동 확정' : '전원 승인으로 확정';
    h += '<div class="banner ok"><b>✓ 확정됐어요.</b> ' + how + '</div>';
    h += '<div class="card"><h2>' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') + '</h2>' +
      amountInfo(m) + '<p class="hint" style="margin:0 0 6px">총 ' + won(m.total) + ' · ' + m.count + '명 · 인당 ' + TM.mealPerText(m) + ' · 각자 잔액에서 차감됐어요</p>' + approvalList(m) +
      '<div class="btn-row"><button class="btn ghost" data-act="reopen">잘못됐어요 (다시 열기)</button></div>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel">기록 취소</button></div></div>';
    return h;
  }

  function viewMeal() {
    var m = active();
    if (!m) { S.mode = 'home'; return viewHome(); }
    switch (m.status) {
      case 'open': return viewOpen(m);
      case 'closed': return viewClosed(m);
      case 'disputed': return viewDisputed(m);
      case 'confirmed': return viewConfirmed(m);
    }
    S.mode = 'home';
    return viewHome();
  }

  // ───────── 그리기 ─────────
  function render() {
    S.dirty = false;
    var ae = document.activeElement;
    var keepId = ae && app.contains(ae) ? ae.id : '';
    var keepPos = keepId && ae.selectionStart !== undefined ? ae.selectionStart : null;

    var topLinks = document.getElementById('toplinks');
    if (!S.pin) {
      topLinks.innerHTML = '';
      document.getElementById('sub').textContent = '';
      app.innerHTML = viewLogin();
      return;
    }
    topLinks.innerHTML = '<a href="' + esc(TM.pageUrl('ledger.html')) + '">장부</a><button data-act="logout">나가기</button>';
    if (S.data) document.getElementById('group').textContent = S.data.group || '식사 정산';

    var m = active();
    document.getElementById('title').textContent = S.mode === 'meal' && m ? TM.fmtDate(m.date) + ' 식사' : '총무 페이지';
    document.getElementById('sub').textContent = S.mode === 'meal' && m ? [m.place, m.memo].filter(Boolean).join(' · ') : '식사를 시작하고 정산을 확정해요';
    app.innerHTML = S.mode === 'meal' ? viewMeal() : viewHome();
    updatePreview();

    if (keepId) {
      var el = document.getElementById(keepId);
      if (el) {
        el.focus();
        try { if (keepPos !== null) el.setSelectionRange(keepPos, keepPos); } catch (e) {}
      }
    }
  }

  function updatePreview() {
    var pv = document.getElementById('preview');
    var btn = document.getElementById('close-btn');
    var m = active();
    if (!pv || !btn || !m || m.status !== 'open') return;
    var names = m.checkins.map(function (c) { return c.name; });
    var total = parseInt(UI.total || '0', 10);
    var treat = parseInt(UI.treat || '0', 10) || 0;
    var treater = (UI.treater || '').trim();
    var req = !!(S.data && S.data.settings && S.data.settings.receiptRequired);
    var st = document.getElementById('receipt-status');
    if (st) st.innerHTML = receiptStatus(m);
    var fromBal = UI.treatFrom === 'balance' && treat > 0;
    var th = document.getElementById('treat-hint');
    if (th) th.textContent = UI.treatFrom === 'balance'
      ? '쏜 사람은 이 식사에 체크인한 사람이어야 해요. 쏜 금액과 자기 몫이 그 분 잔액에서 차감되고, 그 분이 승인하면 확정돼요.'
      : '쏜 사람이 본인 카드로 따로 낸 금액이에요. 총액에서 빼고 나머지만 참석자들이 나눠요. 전액이면 아무도 차감되지 않고 바로 확정돼요.';
    btn.textContent = total > 0 && treat >= total && !fromBal ? '쏨으로 기록 (차감 없음)' : '금액 확정 · 승인 요청';
    if (!names.length) { pv.textContent = '먼저 참석자가 체크인해야 해요.'; btn.disabled = true; return; }
    if (!(total > 0)) { pv.textContent = '총액을 입력하면 인당 금액이 계산돼요.'; btn.disabled = true; return; }
    if (treat > total) { pv.textContent = '쏜 금액이 영수증 총액보다 커요.'; btn.disabled = true; return; }
    if (treat > 0 && !treater) { pv.textContent = '쏜 사람 이름을 적어주세요.'; btn.disabled = true; return; }
    if (req && !UI.receipt && !m.hasReceipt) { pv.textContent = '영수증 사진을 올려주세요.'; btn.disabled = true; return; }
    var pay = total - treat;
    if (fromBal && names.indexOf(treater) < 0) { pv.textContent = '잔액으로 쏘는 사람은 체크인한 사람이어야 해요. 이름을 확인해주세요.'; btn.disabled = true; return; }
    if (!(pay === 0 && !fromBal) && UI.card === PAID && !UI.payer) { pv.textContent = '먼저 낸 사람을 골라주세요.'; btn.disabled = true; return; }
    if (!(pay === 0 && !fromBal) && cardRequired() && !payChosen()) { pv.textContent = '결제한 카드를 골라주세요.'; btn.disabled = true; return; }
    if (pay === 0 && !fromBal) {
      pv.innerHTML = esc(treater) + '님이 전액 쐈어요. 아무도 차감되지 않고 바로 확정돼요.';
      btn.disabled = false;
      return;
    }
    var r = TM.computeShares(pay, names);
    if (fromBal) {
      pv.innerHTML = esc(treater) + '님이 ' + won(treat) + ' 쏨 (잔액에서 차감)' + (pay > 0 ? ' → 나눌 금액 ' + won(pay) + ' · 인당 <b>' + TM.perPersonText(r) + '</b>' : '') +
        '<div class="hint" style="margin:4px 0 0">' + esc(treater) + '님은 쏜 금액 + 자기 몫 <b>' + won(r.amounts[treater] + treat) + '</b>이 차감돼요.</div>';
      btn.disabled = false;
      return;
    }
    pv.innerHTML = (treat > 0 ? esc(treater) + '님이 ' + won(treat) + ' 쏨 → 나눌 금액 ' + won(pay) + '<br>' : '') + names.length + '명 · 인당 <b>' + TM.perPersonText(r) + '</b>' +
      (r.remainder > 0 ? '<div class="hint" style="margin:4px 0 0">나눠떨어지지 않는 ' + r.remainder + '원은 먼저 체크인한 ' + r.remainder + '명이 1원씩 더 내요.</div>' : '');
    btn.disabled = false;
  }

  // ───────── 동작 ─────────
  function pinPost(action, body) {
    UI.lastAction = action;
    return TM.post(action, Object.assign({ pin: S.pin }, body || {})).catch(function (err) {
      if (/PIN/.test(err.message)) { logout(); }
      throw err;
    });
  }

  var CONTACT_ACTIONS = /Contact|Member/;
  function setBusy(on, label) {
    UI.busy = on;
    document.body.classList.toggle('working', on);
    var btn = UI.busyBtn && UI.busyBtn.tagName === 'BUTTON' ? UI.busyBtn : null;
    if (on && btn && btn.isConnected) { btn.setAttribute('data-label', btn.textContent); btn.disabled = true; btn.textContent = label || '처리 중…'; }
    if (!on) { UI.busyBtn = null; if (btn && btn.isConnected) { btn.disabled = false; if (btn.hasAttribute('data-label')) btn.textContent = btn.getAttribute('data-label'); } }
  }

  // promise: 서버 요청. opts.label: 누른 버튼에 보일 글자, opts.contacts: 연락처도 다시 읽을지
  function run(promise, okMsg, opts) {
    if (UI.busy) return Promise.resolve();
    opts = opts || {};
    if (opts.contacts === undefined) opts.contacts = CONTACT_ACTIONS.test(UI.lastAction || '');
    setBusy(true, opts.label);
    return promise.then(function (res) {
      if (okMsg) TM.toast(okMsg);
      return load({ force: true, contacts: opts.contacts !== false }).then(function () { return res; });
    }).catch(function (err) {
      TM.toast(err.message, true);
    }).finally(function () { setBusy(false); });
  }

  function logout() {
    UI.audit = null;
    TM.store.del('pin');
    S.pin = ''; S.role = ''; S.data = null; S.contacts = null; S.sig = ''; S.mode = 'home'; S.activeId = '';
    render();
  }

  // '나가기' 버튼: PIN을 지우고 앱 홈으로 돌아가요. (PIN이 틀려서 로그인 화면으로 돌아갈 때는 logout 만 씁니다)
  function leave() {
    logout();
    location.href = TM.pageUrl('index.html');
  }

  // ── 폰의 뒤로가기: 식사 화면에 들어갈 때 기록 한 칸을 쌓아서, 뒤로가기를 누르면 목록으로 돌아오게 해요.
  function inMealState() { return !!(window.history && history.state && history.state.tm === 'meal'); }
  function pushMealState() {
    try { if (window.history && history.pushState && !inMealState()) history.pushState({ tm: 'meal' }, ''); } catch (e) { /* 기록을 못 쌓아도 앱은 그대로 써요 */ }
  }
  function popMealState() { // 화면만 목록으로 바뀐 경우, 쌓아 둔 기록 한 칸도 같이 정리
    try { if (inMealState()) history.back(); } catch (e) { /* ignore */ }
  }
  window.addEventListener('popstate', function () {
    if (S.mode === 'meal') { S.mode = 'home'; render(); window.scrollTo(0, 0); }
  });

  function openMeal(id) {
    S.activeId = id;
    S.mode = 'meal';
    pushMealState();
    TM.store.set('active', id);
    prefill(active());
    render();
    window.scrollTo(0, 0);
  }

  app.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    e.preventDefault();
    var a = b.getAttribute('data-act');
    var m = active();
    if (UI.busy) { return; }
    UI.busyBtn = b;

    switch (a) {
      case 'login': {
        var pin = (document.getElementById('pin').value || '').trim();
        if (!pin) { TM.toast('PIN을 입력해주세요.', true); return; }
        S.pin = pin;
        setBusy(true, '확인하는 중…');
        // PIN 확인과 장부 읽기를 동시에 보내서 기다리는 시간을 줄여요.
        var pre = TM.get('ledger'); pre.catch(function () {});
        TM.post('verify', { pin: pin }).then(function (v) {
          S.role = v.role || 'admin'; // 예전 서버는 역할을 안 알려줘요(PIN 하나였으니 관리자로 취급)
          TM.store.set('pin', pin);
          return load({ force: true, ledger: pre }).then(startPolling);
        }).catch(function (err) {
          S.pin = ''; S.role = ''; TM.store.del('pin');
          TM.toast(err.message, true);
        }).finally(function () { setBusy(false); });
        break;
      }
      case 'logout': leave(); break;
      case 'home': S.mode = 'home'; render(); popMealState(); break;
      case 'open-meal': openMeal(b.getAttribute('data-id')); break;

      case 'create':
        run(pinPost('createMeal', UI.newMeal), '식사를 시작했어요.').then(function (res) {
          if (res && res.meal) { UI.newMeal.place = ''; UI.newMeal.memo = ''; UI.newMeal.organizer = ''; openMeal(res.meal.id); }
        });
        break;

      case 'copy-link':
        TM.copy(checkinUrl(m)).then(function () { TM.toast('링크를 복사했어요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
        break;
      case 'copy-waiting':
        shareOrCopy(waitingText(m), '문구를 복사했어요. 단톡방에 붙여 넣으세요.');
        break;
      case 'ask-approve': {
        var an = b.getAttribute('data-name');
        shareOrCopy(personText(m, an), an + '님께 보낼 문구를 복사했어요. 카톡에 붙여넣으세요.');
        break;
      }
      case 'copy-msg':
        shareOrCopy(shareText(m), '단톡방 문구를 복사했어요.');
        break;

      case 'rm-ck':
        run(pinPost('removeCheckin', { mealId: m.id, name: b.getAttribute('data-name') }));
        break;
      case 'bulk-prev': case 'bulk-all': case 'bulk-none': {
        var haveN = m.checkins.map(function (c) { return c.name; });
        var rem = S.data.members.filter(function (n) { return haveN.indexOf(n) < 0; });
        var pick = a === 'bulk-all' ? rem : a === 'bulk-prev' ? prevAttendees(m).filter(function (n) { return rem.indexOf(n) >= 0; }) : [];
        UI.bulk = {}; pick.forEach(function (n) { UI.bulk[n] = true; });
        UI.bulkOpen = true;
        render();
        break;
      }
      case 'bulk-ck': {
        var haveN2 = m.checkins.map(function (c) { return c.name; });
        var chosen = S.data.members.filter(function (n) { return UI.bulk[n] && haveN2.indexOf(n) < 0; });
        if (!chosen.length) { TM.toast('체크인할 사람을 골라주세요.', true); return; }
        if (!confirm(chosen.length + '명을 체크인할까요?\n' + chosen.join(', ') + '\n\n대신 체크인된 분도 본인 폰에서 금액을 승인해야 확정돼요.')) return;
        UI.bulk = {}; UI.bulkOpen = false;
        run(pinPost('checkinMany', { mealId: m.id, names: chosen }), chosen.length + '명을 체크인했어요.');
        break;
      }
      case 'add-ck': {
        var who = document.getElementById('addck');
        if (!who || !who.value) { TM.toast('추가할 사람을 골라주세요.', true); return; }
        UI.addCk = '';
        run(pinPost('checkin', { mealId: m.id, name: who.value }), who.value + '님을 체크인했어요.');
        break;
      }

      case 'treat-all': {
        UI.treat = UI.total;
        var tr0 = document.getElementById('treat');
        if (tr0) tr0.value = UI.treat;
        updatePreview();
        break;
      }

      case 'show-receipt':
        TM.showReceipt(m.id);
        break;

      case 'close': {
        var total = parseInt(UI.total || '0', 10);
        if (!(total > 0)) return;
        var treat = parseInt(UI.treat || '0', 10) || 0;
        var treater = (UI.treater || '').trim();
        if (treat < 0 || treat > total) return;
        if (treat > 0 && !treater) { TM.toast('쏜 사람 이름을 적어주세요.', true); return; }
        if (treat === 0) treater = '';
        var reqR = !!((S.data.settings || {}).receiptRequired);
        if (reqR && !UI.receipt && !m.hasReceipt) { TM.toast('영수증 사진을 올려주세요.', true); return; }
        var pay = total - treat;
        var names = m.checkins.map(function (c) { return c.name; });
        var fromBal = UI.treatFrom === 'balance' && treat > 0;
        if (fromBal && names.indexOf(treater) < 0) { TM.toast('잔액으로 쏘는 사람은 체크인한 사람이어야 해요.', true); return; }
        var usesCard = !(pay === 0 && !fromBal);
        var payerName = usesCard && UI.card === PAID ? UI.payer : '';
        var cardName = usesCard && UI.card !== PAID ? UI.card : '';
        if (usesCard && UI.card === PAID && !payerName) { TM.toast('먼저 낸 사람을 골라주세요.', true); return; }
        if (usesCard && cardRequired() && !cardName && !payerName) { TM.toast('결제한 카드를 골라주세요.', true); return; }
        var r = TM.computeShares(pay, names);
        if (!r) return;
        if (fromBal) r.amounts[treater] += treat; // 쏜 사람은 자기 몫 + 쏜 금액
        var bal = S.data.balances || {};
        var st0 = S.data.settings || {};
        var sf = TM.shortfalls(r.amounts, bal, st0);
        var short = sf.hard.concat(sf.soft);
        var reasonText = function (x) {
          return '· ' + x.name + ' (예상 잔액 ' + won(x.proj) + ', 이번 ' + won(x.amount) + (x.reason === 'limit' ? ' → 마이너스 한도 ' + won(st0.negLimit || 0) + ' 초과' : x.reason === 'overdue' ? ' → 마이너스 ' + x.negDays + '일째, 충전 기한 지남' : '') + ')';
        };
        var msg = fromBal
          ? '영수증 ' + won(total) + ' 중 ' + treater + '님이 ' + won(treat) + ' 쏨 (잔액에서 차감)\n' + treater + '님은 쏜 금액 + 자기 몫 ' + won(r.amounts[treater]) + '이 차감돼요.\n\n마감하고 승인 요청을 보낼까요?'
          : pay === 0
          ? '영수증 ' + won(total) + ' 전액을 ' + treater + '님이 쐈어요.\n아무도 차감되지 않고 바로 확정돼요. 기록할까요?'
          : (treat > 0 ? '영수증 ' + won(total) + ' 중 ' + treater + '님이 ' + won(treat) + ' 쏨\n나눌 금액 ' + won(pay) : '총 ' + won(total)) +
            ' · ' + names.length + '명\n인당 ' + TM.perPersonText(r) + '\n\n마감하고 승인 요청을 보낼까요?';
        if (sf.hard.length) {
          alert('이 식사로 잔액이 마이너스가 되는 사람이 있어서 마감할 수 없어요:\n' + sf.hard.map(reasonText).join('\n') + '\n\n' + (isAdmin() ? '먼저 충전을 받아 \'충전 기록\'을 남긴 뒤 다시 마감해 주세요.' : '그 분이 모임통장에 입금하고 관리자가 충전을 기록한 뒤에 다시 마감해 주세요.'));
          return;
        }
        if (sf.soft.length) {
          msg = (TM.negMode(st0) === 'grace'
            ? '이 식사로 마이너스가 되는 사람이 있어요. (한 번 식사 금액 ' + won(st0.negLimit || 0) + ' 이내라 마감은 가능해요)\n'
            : '⚠ 이 식사로 잔액이 마이너스가 되는 사람이 있어요:\n') + sf.soft.map(reasonText).join('\n') +
            (TM.negMode(st0) === 'grace'
              ? '\n\n마이너스가 된 지 ' + (st0.graceDays || 7) + '일 안에 충전하지 않으면 그 분이 낀 식사는 마감할 수 없어요.\n\n마감할까요?'
              : '\n\n마이너스는 다른 회원의 충전금을 쓰는 거예요. 먼저 충전을 받아 기록한 뒤 마감하길 권해요.\n\n그래도 지금 마감할까요?');
        }
        if (m.organizer && names.indexOf(m.organizer) < 0 && !confirm('총무로 기록된 ' + m.organizer + '님이 체크인하지 않았어요.\n총무는 식사하는 사람 중에서 정하는 게 규칙이에요. 그래도 마감할까요?')) return;
        if (cardName) msg = '결제 카드: ' + cardName + '\n' + msg;
        if (payerName) msg = payerName + '님이 본인 카드로 먼저 냄 (대납) → 마감 뒤 모임통장에서 돌려줘야 해요\n' + msg;
        if (!confirm(msg)) return;
        var job = (UI.receipt
          ? pinPost('uploadReceipt', { mealId: m.id, image: UI.receipt }).then(function () { UI.receipt = null; })
          : Promise.resolve())
          .then(function () {
            return pinPost('closeMeal', { mealId: m.id, total: total, treat: treat, treater: treater, treatFrom: fromBal ? 'balance' : 'own', card: cardName, payer: payerName, force: sf.soft.length > 0 });
          })
          .then(function (res) {
            if (res && res.needTopup) throw new Error('잔액이 부족한 사람이 있어요: ' + res.needTopup.map(function (x) { return x.name; }).join(', ') + '. 충전을 먼저 기록해 주세요.');
            UI.treat = ''; UI.treater = ''; UI.treaterOther = false; UI.treatFrom = 'own'; UI.card = ''; UI.payer = '';
            return res;
          });
        run(job, pay === 0 && !fromBal ? '쏨으로 기록했어요.' : '승인 요청을 보냈어요.');
        break;
      }

      case 'reopen':
        if (!confirm(m.status === 'confirmed'
          ? '확정된 기록을 다시 열면 모두 다시 승인해야 해요. 다시 열까요?'
          : '다시 열면 지금까지의 승인이 모두 초기화돼요. 다시 열까요?')) return;
        run(pinPost('reopenMeal', { mealId: m.id }), '다시 열었어요.');
        break;
      case 'cancel':
        if (!confirm('이 식사를 취소할까요? 장부에서도 빠져요.')) return;
        run(pinPost('cancelMeal', { mealId: m.id }), '취소했어요.').then(function () {
          S.mode = 'home'; S.activeId = ''; TM.store.del('active'); render(); popMealState();
        });
        break;

      case 'add-member': {
        var inp = document.getElementById('am');
        var name = (inp.value || '').trim();
        if (!name) { TM.toast('이름을 입력해주세요.', true); return; }
        var mail = (document.getElementById('am-email').value || '').trim();
        var tel = (document.getElementById('am-phone').value || '').trim();
        UI.addMember = ''; UI.addEmail = ''; UI.addPhone = '';
        run(pinPost('addMember', { name: name, email: mail, phone: tel }), name + '님을 추가했어요.');
        break;
      }
      case 'add-members': {
        var bulk = (document.getElementById('am-bulk').value || '').trim();
        if (!bulk) { TM.toast('이름을 붙여 넣어주세요.', true); return; }
        if (UI.busy) return;
        UI.busy = true;
        pinPost('addMembers', { names: bulk }).then(function (res) {
          UI.addBulk = '';
          TM.toast(res.added.length + '명을 추가했어요.' + (res.existed.length ? ' (이미 있는 ' + res.existed.length + '명은 건너뛰었어요)' : ''));
          return load({ force: true });
        }).catch(function (err) { TM.toast(err.message, true); }).finally(function () { UI.busy = false; });
        break;
      }
      case 'settle': {
        var sid = b.getAttribute('data-id') || (active() || {}).id;
        var done = b.getAttribute('data-done') !== '0';
        var sm = S.data.meals.filter(function (x) { return x.id === sid; })[0];
        if (!sm) return;
        if (done && !confirm(sm.payer + '님께 ' + won(sm.payerAmt) + '을 모임통장에서 돌려주셨나요? 이체를 확인하셨으면 \'확인\'을 누르세요.')) return;
        run(pinPost('settlePayer', { mealId: sid, done: done }), done ? '정산 완료로 표시했어요.' : '표시를 취소했어요.');
        break;
      }
      case 'audit-run': {
        if (UI.audit && UI.audit.busy) return;
        UI.audit = Object.assign(UI.audit || {}, { busy: true, err: '', last: null });
        render();
        pinPost('audit').then(function (r) { UI.audit = Object.assign(UI.audit, { report: r.report, history: r.history, busy: false }); })
          .catch(function (err) { UI.audit = Object.assign(UI.audit || {}, { busy: false, err: err.message }); TM.toast(err.message, true); })
          .then(function () { render(); });
        break;
      }
      case 'audit-save': {
        var A = UI.audit || {};
        if (A.busy) return;
        var tossEl = document.getElementById('audit-toss');
        var tossV = (tossEl ? tossEl.value : A.toss || '').replace(/[^\d-]/g, '');
        if (!tossV) { TM.toast('Toss 모임통장의 잔액을 입력해주세요.', true); return; }
        if (!A.reqId) A.reqId = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        A.busy = true; render();
        pinPost('saveAudit', { toss: tossV, memo: A.memo || '', reqId: A.reqId }).then(function (r) {
          A.report = r.report; A.history = r.history; A.last = r.history[0]; A.reqId = ''; A.toss = ''; A.memo = ''; A.busy = false;
          TM.toast('점검 결과를 저장했어요.');
        }).catch(function (err) { A.busy = false; TM.toast(err.message, true); }).then(function () { render(); });
        break;
      }
      case 'audit-close': UI.audit = null; render(); break;
      case 'card-add': {
        var addN = UI.cardAdd;
        if (!addN) { TM.toast('추가할 사람을 골라주세요.', true); return; }
        UI.cardAdd = '';
        run(pinPost('setCards', { cards: cardList().concat([addN]).join(',') }), addN + '님을 결제 카드 주인에 추가했어요.');
        break;
      }
      case 'card-rm': {
        var rmN = b.getAttribute('data-name');
        if (!confirm(rmN + '님을 결제 카드 주인에서 뺄까요? 지난 식사 기록은 그대로 남아요.')) return;
        run(pinPost('setCards', { cards: cardList().filter(function (n) { return n !== rmN; }).join(',') }), rmN + '님을 뺐어요.');
        break;
      }
      case 'approve-contact':
        run(pinPost('approveContact', { name: b.getAttribute('data-name') }), b.getAttribute('data-name') + '님 연락처를 승인했어요.');
        break;
      case 'clear-contact': {
        var cn = b.getAttribute('data-name');
        if (!confirm(cn + '님의 이메일·번호를 지울까요? 그 사람이 다시 등록할 수 있게 돼요.')) return;
        run(pinPost('clearContact', { name: cn }), cn + '님의 연락처를 지웠어요.', { contacts: true });
        break;
      }
      case 'reject-contact':
        if (!confirm(b.getAttribute('data-name') + '님의 신청을 거절할까요? 다시 신청할 수 있어요.')) return;
        run(pinPost('rejectContact', { name: b.getAttribute('data-name') }), '신청을 거절했어요.');
        break;
      case 'approve-all':
        if (!confirm('대기 중인 신청 ' + pendingContacts().length + '명을 모두 승인할까요? 번호가 맞는지 확인하셨나요?')) return;
        run(pinPost('approveContact', { all: true }), '모두 승인했어요.');
        break;
      case 'fill-topup':
        UI.topup.name = b.getAttribute('data-name');
        UI.topup.kind = 'in';
        UI.topup.amount = null;
        render();
        var tn = document.getElementById('tp-amount');
        if (tn) { if (tn.scrollIntoView) tn.scrollIntoView({ block: 'center' }); tn.focus(); }
        break;
      case 'add-topup': {
        var nameSel = document.getElementById('tp-name');
        var who = nameSel ? nameSel.value : '';
        var f = UI.topup;
        var shown = document.getElementById('tp-amount').value.replace(/[^\d]/g, '');
        var amt = parseInt(shown || '0', 10);
        if (!who) { TM.toast('누구의 기록인지 골라주세요.', true); return; }
        if (!(amt > 0)) { TM.toast('금액을 입력해주세요.', true); return; }
        if (!UI.topupReq) UI.topupReq = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        run(pinPost('addTopup', { name: who, amount: f.kind === 'out' ? -amt : amt, date: f.date, memo: f.memo, reqId: UI.topupReq }),
          who + '님 ' + (f.kind === 'out' ? '환급' : '충전') + '을 기록했어요.', { label: '기록 중…' }).then(function (res) {
          if (res) { UI.topupReq = null; UI.topup.amount = null; UI.topup.memo = ''; UI.topup.name = ''; render(); }
        });
        break;
      }
      case 'rm-topup':
        if (!confirm('이 충전 기록을 취소할까요?')) return;
        run(pinPost('removeTopup', { id: b.getAttribute('data-id') }), '기록을 취소했어요.');
        break;
      case 'nudge': {
        var nn = b.getAttribute('data-name'), txt = nudgeMessage(nn);
        if (navigator.share) {
          navigator.share({ text: txt }).catch(function (err) {
            if (err && err.name === 'AbortError') return; // 공유창을 닫았을 때
            TM.copy(txt).then(function () { TM.toast(nn + '님께 보낼 문구를 복사했어요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
          });
        } else {
          TM.copy(txt).then(function () { TM.toast(nn + '님께 보낼 문구를 복사했어요. 카톡에 붙여넣으세요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
        }
        break;
      }
      case 'copy-low':
        TM.copy(lowMessage()).then(function () { TM.toast('충전 안내 문구를 복사했어요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
        break;

      case 'test-mail': {
        var tn2 = b.getAttribute('data-name');
        if (!confirm(tn2 + '님 이메일로 테스트 메일을 보낼까요?')) return;
        if (UI.busy) return;
        UI.busy = true;
        pinPost('sendTestMail', { name: tn2 }).then(function (res) {
          TM.toast(res.to + ' 로 테스트 메일을 보냈어요.');
        }).catch(function (err) { TM.toast(err.message, true); }).finally(function () { UI.busy = false; });
        break;
      }
      case 'rm-member': {
        var nm = b.getAttribute('data-name');
        var rowBal = (S.data.balances || {})[nm];
        if (!confirm(rowBal && rowBal.balance !== 0
          ? nm + '님 잔액이 ' + won(rowBal.balance) + ' 남아 있어요. 먼저 환급·정리를 기록하는 걸 권해요. 그래도 명단에서 뺄까요?'
          : nm + '님을 명단에서 뺄까요? (지난 기록은 남아요)')) return;
        run(pinPost('removeMember', { name: nm }), nm + '님을 뺐어요.');
        break;
      }
    }
  });

  app.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'total') {
      var digits = t.value.replace(/[^\d]/g, '');
      if (digits !== t.value) t.value = digits;
      UI.total = digits;
      updatePreview();
    } else if (t.id === 'audit-toss') { var dgT = t.value.replace(/[^\d-]/g, ''); UI.audit = UI.audit || {}; UI.audit.toss = dgT; var nT = dgT.replace(/^-?/, ''); t.value = (dgT.charAt(0) === '-' ? '-' : '') + nT.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    } else if (t.id === 'audit-memo') { UI.audit = UI.audit || {}; UI.audit.memo = t.value;
    } else if (t.id === 'nm-place') UI.newMeal.place = t.value;
    else if (t.id === 'nm-memo') UI.newMeal.memo = t.value;
    else if (t.id === 'treater') { UI.treater = t.value; updatePreview(); }
    else if (t.id === 'treat') {
      var dg2 = t.value.replace(/[^\d]/g, '');
      if (dg2 !== t.value) t.value = dg2;
      UI.treat = dg2;
      updatePreview();
    } else if (t.id === 'am') UI.addMember = t.value;
    else if (t.id === 'am-email') UI.addEmail = t.value;
    else if (t.id === 'am-phone') UI.addPhone = t.value;
    else if (t.id === 'am-bulk') UI.addBulk = t.value;
    else if (t.id === 'tp-amount') {
      var dg = t.value.replace(/[^\d]/g, '');
      if (dg !== t.value) t.value = dg;
      UI.topup.amount = dg;
    } else if (t.id === 'tp-memo') UI.topup.memo = t.value;
  });

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'addck') UI.addCk = t.value;
    if (t.getAttribute && t.getAttribute('data-bulk')) { UI.bulk[t.getAttribute('data-bulk')] = !!t.checked; UI.bulkOpen = true; updateBulkBtn(); }
    if (t.id === 'treater') UI.treater = t.value;
    if (t.id === 'treater-sel') {
      if (t.value === '__other') { UI.treaterOther = true; UI.treater = ''; render(); var ti = document.getElementById('treater'); if (ti) ti.focus(); }
      else { UI.treaterOther = false; UI.treater = t.value; updatePreview(); }
    }
    if (t.id === 'card-sel') { UI.card = t.value; if (t.value !== PAID) UI.payer = ''; render(); }
    if (t.id === 'payer-sel') { UI.payer = t.value; updatePreview(); }
    if (t.id === 'card-add-sel') UI.cardAdd = t.value;
    if (t.id === 'card-fix') { var cm = active(); if (cm) run(pinPost('setCard', { mealId: cm.id, card: t.value }), t.value ? '결제 카드를 ' + t.value + '님으로 고쳤어요.' : '결제 카드 기록을 지웠어요.'); }
    if (t.id === 'treatfrom') { UI.treatFrom = t.value === 'balance' ? 'balance' : 'own'; render(); }
    if (t.id === 'receipt-file' && t.files && t.files[0]) {
      var st1 = document.getElementById('receipt-status');
      if (st1) st1.textContent = '사진을 줄이는 중…';
      TM.compressImage(t.files[0]).then(function (url) {
        UI.receipt = url;
        updatePreview();
      }).catch(function (err) { TM.toast(err.message, true); updatePreview(); });
    }
    else if (t.id === 'tp-name') UI.topup.name = t.value;
    else if (t.id === 'tp-kind') { UI.topup.kind = t.value; UI.topup.amount = null; render(); }
    else if (t.id === 'tp-date') UI.topup.date = t.value || TM.todayYmd();
    else if (t.id === 'nm-date') UI.newMeal.date = t.value || TM.todayYmd();
    else if (t.id === 'nm-org') UI.newMeal.organizer = t.value;
    else if (t.id === 'org-sel') { var mm = active(); if (mm) run(pinPost('setOrganizer', { mealId: mm.id, name: t.value }), '총무를 ' + (t.value ? t.value + '님으로 ' : '비우도록 ') + '기록했어요.'); }
  });

  app.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.id === 'pin') {
      e.preventDefault();
      app.querySelector('[data-act="login"]').click();
    }
  });

  // 입력 중이라 미뤄 둔 화면 갱신은, 입력칸에서 벗어나면 반영
  app.addEventListener('focusout', function () {
    setTimeout(function () { if (S.dirty && !isEditing()) render(); }, 250);
  });

  // 위쪽 링크(장부 / 나가기)도 같은 처리
  document.getElementById('toplinks').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act="logout"]');
    if (b) leave();
  });

  setInterval(function () {
    var el = document.getElementById('cd');
    if (el) el.textContent = TM.timeLeft(el.getAttribute('data-t'));
  }, 30000);

  // 처음 한 번 불러온 뒤(로그인 직후 포함) 진행 중인 식사가 열려 있을 때만 5초마다 갱신
  var pollStarted = false;
  function startPolling() {
    if (pollStarted) return;
    pollStarted = true;
    TM.poll(function () {
      var m = active();
      if (S.pin && S.mode === 'meal' && m && !isFinal(m)) return load();
      return Promise.resolve();
    }, 5000);
  }

  function start() {
    try { if (inMealState()) history.replaceState({ tm: 'home' }, ''); } catch (e) { /* ignore */ } // 새로고침 뒤에는 목록에서 시작해요
    if (!S.pin) { render(); return; }
    document.body.classList.add('working');
    var pre = TM.get('ledger'); pre.catch(function () {});
    TM.post('verify', { pin: S.pin }).then(function (v) { S.role = v.role || 'admin'; }).then(function () { return load({ force: true, ledger: pre }); }).then(startPolling).then(function () { document.body.classList.remove('working'); }).catch(function (err) {
      document.body.classList.remove('working');
      if (/PIN/.test(err.message)) { logout(); return; } // 저장된 PIN이 바뀌었으면 다시 입력
      app.innerHTML = '<div class="card center"><div class="banner bad">' + esc(err.message) + '</div>' +
        '<button class="btn ghost" id="retry">다시 시도</button></div>' +
        '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a></p>';
      document.getElementById('retry').onclick = start;
    });
  }

  start();
})();

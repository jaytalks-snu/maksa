/* 총무 화면: 식사 기록(함께 드신 분 선택 + 영수증·총액) → 확인 현황 */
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
    ntc: { text: '', days: 7, holder: '' },
    newMeal: { date: TM.todayYmd(), place: '', memo: '', organizer: '' },
    total: '',
    treater: '',
    treat: '',
    treatFrom: 'own',
    card: '',
    payer: '',
    cardAdd: '',
    receipt: null,
    scan: null,        // 영수증에서 읽은 금액 제안 { state: 'busy'|'done', list: [금액…] }
    topup: { name: '', kind: 'in', amount: null, date: TM.todayYmd(), memo: '' },
    addCk: '',
    att: {},
    attSeen: {},
    addMember: '',
    addEmail: '',
    addPhone: '',
    addBulk: '',
    addInvite: true,
    busy: false
  };

  function active() {
    if (!S.data || !S.activeId) return null;
    for (var i = 0; i < S.data.meals.length; i++) if (S.data.meals[i].id === S.activeId) return S.data.meals[i];
    return null;
  }
  function isFinal(m) { return !m || m.status === 'confirmed' || m.status === 'cancelled'; }
  // 이 폰에 가입된 내 이름 (명단에 있을 때만)
  function myMember() {
    var n = TM.store.get('name');
    return n && S.data && S.data.members.indexOf(n) >= 0 ? n : '';
  }

  // 식사 날짜로부터 지난 일수 (오늘이면 0)
  function daysSince(ymd) {
    var a = String(ymd || '').split('-'), t = String(TM.todayYmd()).split('-');
    if (a.length !== 3 || t.length !== 3) return 0;
    var d = Math.round((Date.UTC(+t[0], +t[1] - 1, +t[2]) - Date.UTC(+a[0], +a[1] - 1, +a[2])) / 86400000);
    return d > 0 ? d : 0;
  }
  // 마감이 늦어진 식사: 충전 대기로 저장돼 있거나 날짜가 지났는데 아직 기록 중인 식사
  function lateMeals() {
    return S.data.meals.filter(function (m) { return m.status === 'open' && (m.hold || daysSince(m.date) >= 1); });
  }
  function lateMessage(m) {
    var d = daysSince(m.date), org = m.organizer || '총무';
    return '[' + (S.data.group || '막사정산') + '] ' + org + '님, ' + TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산이 아직 마감되지 않았어요' + (d ? ' (' + d + '일째)' : '') + '.' +
      (m.hold ? ' 충전 대기 중이에요. 부족한 분께 충전을 받은 뒤 마감해 주세요.' : ' 앱에서 마감해 주세요.') + ' 총무가 마감해야 모두의 잔액이 맞아요.';
  }
  // 충전 대기로 저장된 식사에서 아직 잔액이 모자라는 사람들 (이미 충전이 확인된 사람은 빠져요)
  function heldShort(m) {
    if (!m.hold) return [];
    var bal = balForMeal(m), amounts = {};
    m.checkins.forEach(function (c) { if (c.amount) amounts[c.name] = c.amount; });
    return TM.shortfalls(amounts, bal, S.data.settings || {}).hard;
  }
  // 충전 대기 식사: 누구 때문에 충전이 필요한지, 그 자리에서 바로 요청하는 버튼들
  function heldBox(m) {
    var box = '';
    if (!m.hold) return box;
    var hs = heldShort(m);
      if (!hs.length) {
        box = '<div class="banner ok" style="margin:8px 0 0">충전이 모두 확인됐어요. 총무가 식사 화면에서 마감하면 돼요.</div>';
      } else {
        var reqs = S.data.topupReqs || [];
        box = '<div style="margin:8px 0 0"><b style="font-size:14px">충전이 필요한 분 ' + hs.length + '명</b><ul class="list" style="margin-top:4px">' + hs.map(function (x, i) {
          var a = blockAmounts(x), phn = smsPhone(x.name), asked = reqs.filter(function (q) { return q.name === x.name; })[0];
          return '<li style="display:block"><div class="stat-line" style="align-items:center"><div class="who">' + esc(x.name) +
            '<div class="hint" style="margin:0;font-weight:400">예상 잔액 ' + won(x.proj) + ' · 이번 ' + won(x.amount) + ' → 최소 ' + won(a.min) + ' 필요 · 권장 ' + won(a.rec) + '</div></div>' +
            (asked ? '<span class="badge">송금 신청 ' + won(asked.amount) + ' · 입금 확인 대기</span>' : '') + '</div>' +
            '<div class="row-act">' + (phn ? '<button class="btn sm" data-act="hs-sms" data-id="' + esc(m.id) + '" data-i="' + i + '">문자</button><button class="btn ghost sm" data-act="call" data-name="' + esc(x.name) + '">전화</button>' : '') + mailBtn(x.name, 'hs', m.id, i) +
            '<button class="btn sm" data-act="hs-nudge" data-id="' + esc(m.id) + '" data-i="' + i + '">' + (asked ? '다시 요청하기' : '독촉 보내기') + '</button></div></li>';
        }).join('') + '</ul>' + (hs.length > 1 ? '<div class="btn-row"><button class="btn ghost" data-act="hs-nudge-all" data-id="' + esc(m.id) + '">모두에게 한 번에 보내기</button></div>' : '') + '</div>';
      }
    return box;
  }
  // 관리자 전용: 시작만 하고 아무것도 기록하지 않은 식사 (참석자·금액 없음)
  function emptyMeals() {
    return (S.data.meals || []).filter(function (m) { return m.status === 'open' && !m.hold && !(Number(m.total) > 0) && !(m.checkins || []).length; });
  }
  function emptyCard() {
    if (!isAdmin()) return '';
    var list = emptyMeals();
    if (!list.length) return '';
    return '<div class="card"><h2>비어 있는 기록 중 식사 <span class="count">' + list.length + '</span></h2>' +
      '<p class="hint" style="margin:0 0 8px">시작만 하고 참석자와 금액을 하나도 입력하지 않은 식사예요. 시험 삼아 열어 본 것들이라면 한꺼번에 정리할 수 있어요. 입력한 내용이 있는 식사는 건드리지 않아요.</p>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel-empty">비어 있는 ' + list.length + '건 한꺼번에 삭제</button></div></div>';
  }

  function lateCard() {
    if (!isAdmin()) return ''; // 총무·결제 담당은 '내가 맡은 마감 전 식사'에서 봐요
    var me0 = myMember();
    var list = lateMeals().filter(function (m) { return !me0 || m.organizer !== me0; });
    if (!list.length) return '';
    var urgent = list.some(function (m) { return daysSince(m.date) >= 3; });
    return '<div class="card" id="c-late"><h2>마감이 늦어진 식사 <span class="count">' + list.length + '</span></h2>' +
      '<div class="banner ' + (urgent ? 'bad' : 'warn') + '" style="margin:0 0 8px">총무가 마감해야 각자 잔액에 반영돼요.' + (isAdmin() ? ' 아래에서 총무에게 재촉할 수 있어요.' : ' 충전 대기 식사는 아래에서 충전이 필요한 분께 바로 요청할 수 있어요.') + '</div><ul class="list">' +
      list.map(function (m) {
        var d = daysSince(m.date), ph = isAdmin() && m.organizer ? smsPhone(m.organizer) : '';
        var acts = isAdmin() ? '<div><button class="btn ghost sm" style="margin-top:6px" data-act="late-nudge" data-id="' + esc(m.id) + '">총무에게 재촉</button>' +
          (ph ? '<button class="btn sm" style="margin:6px 0 0 6px" data-act="late-sms" data-id="' + esc(m.id) + '">문자</button><button class="btn ghost sm" style="margin:6px 0 0 6px" data-act="call" data-name="' + esc(m.organizer) + '">전화</button>' : '') +
          (m.organizer ? mailBtn(m.organizer, 'late', m.id).replace('class="btn ghost sm"', 'class="btn ghost sm" style="margin:6px 0 0 6px"') : '') + '</div>' : '';
        var shortBox = heldBox(m);
        return '<li style="display:block"><div class="stat-line" style="align-items:center;cursor:pointer" data-act="open-meal" data-id="' + esc(m.id) + '"><div class="who">' + esc(TM.fmtDate(m.date)) +
          '<div class="hint" style="margin:0">총무 ' + esc(m.organizer || '미정') + (d ? ' · ' + d + '일째' : '') + (m.hold ? ' · 충전 대기 ' + won(m.total) : '') + '</div></div>' +
          (m.hold ? '<span class="badge bad">충전 대기</span>' : '<span class="badge">' + (d >= 3 ? '재촉 필요' : '기록 중') + '</span>') + '</div>' + shortBox + acts + '</li>';
      }).join('') + '</ul></div>';
  }

  function unfinished() {
    return S.data.meals.filter(function (m) { return m.status === 'open' || m.status === 'closed' || m.status === 'disputed'; });
  }

  // ───────── 불러오기 ─────────
  function isAdmin() { return S.role === 'admin'; }
  function isPayer() { return S.role === 'payer'; }
  function canTopup() { return isAdmin() || isPayer(); } // 충전 기록은 관리자와 결제 담당(입금을 확인하는 분)이 해요

  function loadContacts() {
    // 총무·결제 담당은 등록이 끝난 전원의 전화·메일을 받아요(신청 내용은 안 받아요). 한 번 받으면 로그아웃 전까지 다시 받지 않아요.
    if (S.pin && !isAdmin()) { // 총무·결제 담당
      if (S.phones) return Promise.resolve();
      return TM.post('phones', { pin: S.pin }).then(function (r) {
        S.phones = {}; S.mails = {}; S.reachScope = r.scope || 'all';
        (r.phones || []).forEach(function (x) { if (x.phone) S.phones[x.name] = x.phone; if (x.email) S.mails[x.name] = x.email; });
      }).catch(function () { S.phones = null; });
    }
    if (!S.pin || !isAdmin()) return Promise.resolve();
    return TM.post('contacts', { pin: S.pin }).then(function (r) { S.contacts = r.contacts || []; }).catch(function () { /* 서버를 아직 새 버전으로 배포하지 않았으면 연락처 기능만 빠져요 */ });
  }

  function pendingContacts() {
    return (S.contacts || []).filter(function (c) { return c.state === 'pending'; });
  }

  function reachKey(d) {
    return (d.meals || []).filter(function (m) { return m.status === 'open' || m.status === 'closed' || m.status === 'disputed'; })
      .map(function (m) { return m.id + ':' + (m.checkins || []).map(function (c) { return c.name; }).sort().join(','); }).join('|');
  }

  function load(opts) {
    var wantContacts = !(opts && opts.contacts === false) || !S.contacts;
    var cp = wantContacts ? loadContacts() : Promise.resolve();
    // 연락처는 화면을 그리는 데 꼭 필요하지 않아서, 처음 열 때는 기다리지 않고 도착하면 다시 그려요.
    if (opts && opts.lazy) { cp.then(function () { if (!isEditing() && !UI.busy) render(); }).catch(function () {}); cp = Promise.resolve(); }
    return Promise.all([opts && opts.ledger ? opts.ledger : TM.get('ledger'), cp]).then(function (arr) {
      var d = arr[0];
      TM.ledgerCache.set(d);
      var firstLoad = !S.data;
      S.data = d;
      if (firstLoad) {
        var un = unfinished();
        var saved = TM.store.get('active');
        var keep = d.meals.filter(function (m) { return m.id === saved && m.status !== 'cancelled'; })[0];
        // PIN을 입력하고 들어오면 누구나 홈(목록)에서 시작해요. 내가 맡은 마감 전 식사는 홈 맨 위 카드에서 바로 열 수 있어요.
        if (false && un.length && !isAdmin() && keep && !isFinal(keep)) { S.mode = 'meal'; S.activeId = keep.id; prefill(active()); try { history.replaceState({ tm: 'home' }, ''); } catch (e) {} pushMealState(); }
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
    UI.receipt = null; UI.scan = null;
    UI.att = {}; UI.attSeen = {};
  }

  // ───────── 공통 조각 ─────────
  function qrSvg(url) {
    try {
      var qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (e) {
      return '<div class="empty">QR을 만들 수 없어요.<br>아래 보내기 버튼으로 링크를 보내 주세요.</div>';
    }
  }

  function checkinUrl(m) { return TM.pageUrl('checkin.html', 'm=' + encodeURIComponent(m.id)); }

  function shareText(m) {
    return TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산이에요.\n' +
      (m.status === 'open' ? '참석 체크인 👉 ' : '내 몫 확인하고, 이의가 있으면 알려 주세요.\n홈 화면의 \'막사정산\' 앱을 열면 \'승인할 식사가 있어요\'가 보여요.\n앱이 없으면 👉 ') + checkinUrl(m);
  }

  // 확인 현황 요약: 몇 명이 확인했고, 아직 안 한 사람이 누구인지 맨 위에 크게 보여줘요.
  function waitingNames(m) {
    return m.checkins.filter(function (c) { return c.approval === 'pending'; }).map(function (c) { return c.name; });
  }
  function approvalSummary(m) {
    var total = m.checkins.length;
    var done = m.checkins.filter(function (c) { return c.approval === 'approved' || c.approval === 'auto'; }).length;
    var wait = waitingNames(m);
    var disputed = m.checkins.filter(function (c) { return c.approval === 'disputed'; }).length;
    if (!wait.length && !disputed) return '<div class="banner ok" style="margin:0 0 8px"><b>확인 ' + done + '/' + total + '명 · 모두 확인했어요 ✓</b></div>';
    return '<div class="banner ' + (wait.length ? 'warn' : 'bad') + '" style="margin:0 0 8px"><b>확인 ' + done + '/' + total + '명</b>' +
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
    return name + '님, ' + TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산 확인 부탁드려요.\n내 몫 확인하고, 이의가 있으면 알려 주세요.\n홈 화면의 \'막사정산\' 앱을 열면 \'승인할 식사가 있어요\'가 보여요.\n앱이 없으면 👉 ' + checkinUrl(m);
  }
  function waitingText(m) {
    var wait = waitingNames(m);
    return TM.fmtDate(m.date) + (m.place ? ' ' + m.place : '') + ' 식사 정산 확인 부탁드려요.\n' +
      wait.join(', ') + '님, 내 몫 확인하고, 이의가 있으면 알려 주세요.\n홈 화면의 \'막사정산\' 앱을 열면 \'승인할 식사가 있어요\'가 보여요.\n앱이 없으면 👉 ' + checkinUrl(m);
  }

  function approvalList(m) {
    var rows = m.checkins.map(function (c) {
      var reason = c.approval === 'disputed' && c.reason ? '<div class="reason">“' + esc(c.reason) + '”</div>' : '';
      // 아직 확인하지 않은 분께는 카톡 등(공유 창) · 문자 · 전화 · 메일 버튼으로 한 사람씩 알릴 수 있어요. 문자와 메일은 문구가 미리 채워져요.
      var ask = m.status === 'closed' && c.approval === 'pending'
        ? '<div class="row-act" style="margin-top:6px">' +
          (smsPhone(c.name) ? '<button class="btn sm" data-act="ask-sms" data-name="' + esc(c.name) + '">문자</button><button class="btn ghost sm" data-act="call" data-name="' + esc(c.name) + '">전화</button>' : '') +
          mailBtn(c.name, 'ask', m.id) +
          '<button class="btn ghost sm" data-act="ask-approve" data-name="' + esc(c.name) + '">' + (smsPhone(c.name) ? '카톡 등으로' : '확인 요청 보내기') + '</button></div>' : '';
      return '<li style="display:block"><div class="stat-line" style="align-items:center"><div class="who">' + esc(c.name) + (c.by === '총무' ? ' <span class="proxy">총무가 체크인</span>' : '') + reason + '</div><div class="right"><span class="amt">' +
        won(c.amount) + '</span>' + TM.approvalBadge(c.approval) + '</div></div>' + ask + '</li>';
    }).join('');
    return '<ul class="list">' + rows + '</ul>';
  }

  function mealRow(m) {
    var sub = [m.organizer ? '총무 ' + m.organizer : '', m.place, m.status === 'open' ? (m.hold ? '충전 대기 ' + won(m.total) : '기록 중') : (m.treatAll ? m.treater + '님이 쏨 · ' + m.count + '명' : m.total ? won(m.total) + (m.treat > 0 ? ' (' + m.treater + ' ' + won(m.treat) + ' 쏨)' : '') + ' · ' + m.count + '명' : '')]
      .filter(Boolean).join(' · ');
    return '<li data-act="open-meal" data-id="' + esc(m.id) + '" style="cursor:pointer"><div class="who">' + esc(TM.fmtDate(m.date)) +
      '<div class="hint" style="margin:0">' + esc(sub) + '</div></div><div class="right">' + TM.statusBadge(m.status) + '</div></li>';
  }

  // ───────── 로그인 ─────────
  function viewLogin() {
    return TM.backTop(TM.pageUrl('index.html'), '홈') + '<div class="card"><h2>총무 확인</h2><p class="hint" style="margin:0 0 12px">구글 시트 “설정” 탭의 총무PIN(충전·명단까지 관리하는 관리자는 관리자PIN)을 입력해주세요. 이 기기에만 저장돼요.</p>' +
      '<input type="password" id="pin" inputmode="numeric" autocomplete="off" placeholder="총무 PIN">' +
      '<div class="btn-row"><button class="btn" data-act="login">들어가기</button></div></div>' +
      TM.backBottom(TM.pageUrl('index.html'), '홈');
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
    return balanceRows().filter(function (r) { return r.active && TM.lowFor(r.b, st); });
  }

  function topupForm() {
    var d = S.data, st = d.settings || {}, f = UI.topup;
    var names = d.members.slice();
    balanceRows().forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); });
    var amount = f.amount !== null ? f.amount : (f.kind === 'in' ? String(st.topup || 100000) : '');
    return '<h2 style="margin-top:20px">충전 기록</h2>' +
      '<p class="hint" style="margin:0 0 4px">토스에서 모임통장에 입금된 것을 확인한 뒤 기록하세요.' + (isAdmin() ? '' : ' 누가 기록했는지 이름이 함께 남아요.') + '</p>' +
      '<label class="field" for="tp-name">누가</label><select id="tp-name"><option value="">이름 선택</option>' +
      names.map(function (n) { return '<option value="' + esc(n) + '"' + (n === f.name ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>' +
      '<div class="row"><div><label class="field" for="tp-kind">구분</label><select id="tp-kind">' +
      '<option value="in"' + (f.kind === 'in' ? ' selected' : '') + '>충전</option>' +
      (isAdmin() ? '<option value="out"' + (f.kind === 'out' ? ' selected' : '') + '>환급(돌려줌)</option>' : '') + '</select></div>' +
      '<div><label class="field" for="tp-amount">금액 (원)</label><input type="tel" id="tp-amount" inputmode="numeric" value="' + esc(amount) + '"></div></div>' +
      '<label class="field" for="tp-date">날짜</label><input type="date" id="tp-date" value="' + esc(f.date) + '">' +
      '<label class="field" for="tp-memo">메모 (선택)</label><input type="text" id="tp-memo" maxlength="50" value="' + esc(f.memo) + '">' +
      '<div class="btn-row"><button class="btn" data-act="add-topup">기록하기</button></div>';
  }

  function topupHistory() {
    var list = (S.data.topups || []).slice(0, 6);
    if (!list.length) return '';
    return '<h2 style="margin-top:20px">최근 충전 기록</h2><ul class="list">' + list.map(function (t) {
      return '<li><div class="who">' + esc(t.name) + '<div class="hint" style="margin:0">' + esc(TM.fmtDate(t.date)) + (t.memo ? ' · ' + esc(t.memo) : '') + '</div></div>' +
        '<div class="right"><span class="amt">' + (t.amount > 0 ? '+' : '') + won(t.amount) + '</span>' +
        (isFundKind(t.kind) ? '<span class="tag">후원금</span>' : '<button class="btn ghost sm" data-act="rm-topup" data-id="' + esc(t.id) + '" aria-label="기록 취소">취소</button>') + '</div></li>';
    }).join('') + '</ul>';
  }

  // 연락처가 등록된 사람의 휴대폰 번호(숫자만). 연락처는 관리자만 볼 수 있어서, 총무PIN으로 들어오면 없어요.
  function smsPhone(name) {
    var c = (S.contacts || []).filter(function (x) { return x.name === name && x.state === 'ok'; })[0];
    var raw = c && c.phone ? c.phone : (S.phones && S.phones[name]) || '';
    var n = raw ? String(raw).replace(/[^0-9+]/g, '') : '';
    return n.length >= 9 ? n : '';
  }

  // 등록된 이메일 주소 (관리자는 연락처 목록에서, 결제 담당·총무는 서버가 허락한 범위에서)
  function mailOf(name) {
    var c = (S.contacts || []).filter(function (x) { return x.name === name && x.state === 'ok'; })[0];
    var m = c && c.email ? c.email : (S.mails && S.mails[name]) || '';
    return /^[^\s@]+@[^\s@]+$/.test(m) ? String(m).trim() : '';
  }
  // 명단에서 이름을 누르면 나오는 연락 패널: 전화 · 문자 · 메일 (누르면 폰의 전화·문자·메일 앱이 열려요)
  function reachPanel() {
    var n = UI.reachName;
    if (!n || (S.data.members || []).indexOf(n) < 0) return '';
    var ph = smsPhone(n), ml = mailOf(n);
    var h = '<div class="reach" style="margin:8px 0 0"><div class="hint" style="margin:0 0 6px"><b>' + esc(n) + '</b>님께 연락하기' + (ph ? ' · ' + esc(ph.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3')) : '') + '</div>';
    if (ph || ml) {
      h += '<div class="btn-row">' + (ph ? '<a class="btn" href="sms:' + esc(ph) + '">문자 (추천)</a><a class="btn ghost" href="tel:' + esc(ph) + '">전화</a>' : '') + (ml ? '<a class="btn ghost" href="mailto:' + esc(ml) + '">메일</a>' : '') + '</div>';
    } else {
      h += '<p class="hint" style="margin:0">' + (S.reachScope === 'limited' ? '총무는 지금 처리 중인 식사 참석자와 충전이 필요한 분의 연락처만 볼 수 있어요.' : '등록된 연락처가 없어요. 아직 가입 전이거나 연락처를 넣지 않은 분이에요.') + '</p>';
    }
    return h + '</div>';
  }
  // 메일 버튼: kind는 어떤 문구를 채울지 (nudge 개인 충전 안내 · hs 충전 대기 식사 · late 총무 재촉 · block 마감 막힘)
  function mailBtn(name, kind, id, i) {
    if (!mailOf(name)) return '';
    return '<button class="btn ghost sm" data-act="mail" data-name="' + esc(name) + '" data-kind="' + kind + '"' + (id ? ' data-id="' + esc(id) + '"' : '') + (i !== undefined ? ' data-i="' + i + '"' : '') + '>메일</button>';
  }

  function balanceCard() {
    var d = S.data, rows = balanceRows(), st = d.settings || {};
    if (!rows.length) return '';
    var total = rows.reduce(function (sum, r) { return sum + r.b.balance; }, 0);
    var low = lowNames();
    var h = '<div class="card"><h2>모임통장 잔액 <span class="count">장부 합계 ' + won(total) + '</span></h2><ul class="list">' +
      rows.map(function (r) {
        var isLow = r.active && TM.lowFor(r.b, st);
        var fresh = r.active && TM.isNew(r.b);
        var left = TM.mealsLeft(TM.proj(r.b), st);
        var badge = isLow ? '<span class="badge bad">' + (TM.proj(r.b) < 0 ? '마이너스' + (r.b.negDays ? ' ' + r.b.negDays + '일째' : '') : '충전 필요') + (left !== null ? ' · ' + left + '회분' : '') + '</span>' : '';
        var acts = badge + (fresh ? '<span class="tag">아직 시작 안 함</span>' : '') +
          (isLow && smsPhone(r.name) ? '<button class="btn sm" data-act="nudge-sms" data-name="' + esc(r.name) + '">문자로 보내기</button><button class="btn ghost sm" data-act="call" data-name="' + esc(r.name) + '">전화</button>' : '') +
          (isLow ? mailBtn(r.name, 'nudge') : '') +
          (isLow ? '<button class="btn ghost sm" data-act="nudge" data-name="' + esc(r.name) + '">' + (smsPhone(r.name) ? '카톡 등으로' : '독촉 보내기') + '</button>' : '') +
          (canTopup() ? '<button class="btn ghost sm" data-act="fill-topup" data-name="' + esc(r.name) + '">충전</button>' : '') +
          (r.b.pending ? '<span class="hint" style="margin-left:auto">대기 ' + won(r.b.pending) + '</span>' : '');
        // 두 줄: 윗줄은 이름과 잔액, 아랫줄은 상태와 버튼 (좁은 화면에서도 이름이 잘리지 않게)
        return '<li style="display:block"><div class="stat-line" style="align-items:center"><div class="who">' + esc(r.name) + (r.active ? '' : '<span class="tag">명단 제외</span>') + '</div>' +
          '<span class="amt"' + (r.b.balance < 0 ? ' style="color:var(--bad)"' : '') + '>' + won(r.b.balance) + '</span></div>' +
          (acts ? '<div class="row-act">' + acts + '</div>' : '') + '</li>';
      }).join('') + '</ul>' +
      '<p class="hint">확정된 식사만 차감해요. 경고는 확정 대기분까지 뺀 예상 잔액 기준이에요(한 번 식사 금액 ' + (st.typical ? won(st.typical) : '아직 없음') + ' × 2 이하). 장부 합계가 실제 모임통장 잔액과 맞는지 가끔 비교해 보세요.</p>';
    if (low.length) h += '<div class="btn-row"><button class="btn ghost" data-act="copy-low">충전 안내 문구 복사 (' + low.length + '명)</button></div>';
    if (!canTopup()) return h + '<p class="hint">충전 기록은 관리자나 결제 담당이 해요. 충전이 필요한 사람이 있으면 알려 주세요.</p></div>';
    return h + topupForm() + (isAdmin() ? topupHistory() : '') + '</div>';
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
    return '[' + (S.data.group || '막사정산') + '] 모임통장 충전이 필요해요\n' + lines.join('\n') + '\n\n' +
      won(st.topup || 100000) + '씩 충전해 주세요.' + (st.note ? '\n' + st.note : '');
  }

  // ───────── 후원 ─────────
  // 결제 담당·관리자: 회원이 기록한 후원의 입금을 확인해요. 확인된 후원금은 그 뒤에 마감하는 식사부터 자동으로 먼저 쓰여요.
  function isFundKind(k) { return k === '후원' || k === '기금'; }
  function fundGrantOf(m, name) {
    var g = 0;
    (S.data.topups || []).forEach(function (t) { if (isFundKind(t.kind) && t.mealId === m.id && (!name || t.name === name)) g += t.amount; });
    return g;
  }
  // 이 식사에 쓸 수 있는 후원금(이미 이 식사에 들어간 것 포함)과 사람별 몫
  function fundCoverFor(m, pay, names) {
    // 이 식사를 시작하기 전에 입금 확인이 끝난 후원만 쓸 수 있어요. 다른 식사가 이미 쓴 금액은 뺍니다. (서버와 같은 계산)
    var start = Date.parse(m.createdAt || ''), eligible = 0, others = 0;
    (S.data.donations || []).forEach(function (x) { var at = Date.parse(x.confirmedAt || ''); if (x.status === 'confirmed' && isFinite(at) && isFinite(start) && at <= start) eligible += x.amount; });
    (S.data.topups || []).forEach(function (t) { if (isFundKind(t.kind) && t.mealId !== m.id) others += t.amount; });
    var avail = Math.max(0, eligible - others);
    var cover = Math.max(0, Math.min(avail, pay));
    return { cover: cover, amounts: cover > 0 ? TM.computeShares(cover, names).amounts : {} };
  }
  function fundLine(m) {
    return m.fundUse > 0 ? '<p class="hint" style="margin:0 0 6px">후원금 <b>' + won(m.fundUse) + '</b>이 먼저 쓰여서, 참석자 잔액에서는 그만큼 덜 빠져요.</p>' : '';
  }

  function donationCard() {
    if (!canTopup()) return '';
    var d = S.data, dons = d.donations || [], fund = d.fund || { donated: 0, used: 0, balance: 0 };
    var pend = (d.topupReqs || []).map(function (x) { return { id: x.id, type: '충전', name: x.name, date: x.date, amount: x.amount, reason: '' }; })
      .concat(dons.filter(function (x) { return x.status === 'pending'; }).map(function (x) { return { id: x.id, type: '후원', name: x.name, date: x.date, amount: x.amount, reason: x.reason || '' }; }));
    var done = dons.filter(function (x) { return x.status === 'confirmed'; });
    if (!pend.length && !done.length) return '';
    var h = '<div class="card" id="c-pay"><h2>입금 확인 <span class="count">' + (pend.length ? pend.length + '건 대기' : '후원금 ' + won(fund.balance)) + '</span></h2>';
    if (pend.length) {
      h += '<p class="hint" style="margin:0 0 8px">회원이 송금했다고 기록한 건이에요. 토스에서 입금된 것을 확인하고 눌러 주세요. 금액이 다르면 고쳐서 확인하세요. 충전은 잔액에 바로 기록되고, 후원은 그 뒤에 시작하는 식사부터 자동으로 먼저 쓰여요.</p><ul class="list">' + pend.map(function (x) {
        var when = ''; try { var dt = new Date(x.recordedAt); if (isFinite(dt)) when = (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + ('0' + dt.getHours()).slice(-2) + ':' + ('0' + dt.getMinutes()).slice(-2); } catch (e) { when = ''; }
        return '<li style="display:block" data-pid="' + esc(x.id) + '" data-name="' + esc(x.name) + '" data-amt="' + esc(String(x.amount)) + '">' +
          '<div class="sbs"><div class="sbs-col"><div class="sbs-h">회원 신청</div>' +
          '<div><b>' + esc(x.name) + '</b> <span class="tag">' + esc(x.type) + '</span></div>' +
          '<div class="amt-big">' + won(x.amount) + '</div>' +
          '<div class="hint" style="margin:0;font-weight:400">' + esc(when || TM.fmtDate(x.date)) + ' 신청' + (x.reason ? '<br>' + esc(x.reason) : '') + '</div></div>' +
          '<div class="sbs-col"><div class="sbs-h">토스에서 확인한 것</div>' +
          '<label class="field" for="don-dep-' + esc(x.id) + '" style="margin-top:0">입금자 이름</label><input type="text" id="don-dep-' + esc(x.id) + '" value="' + esc(x.name) + '" maxlength="20">' +
          '<label class="field" for="don-amt-' + esc(x.id) + '">입금된 금액 (원)</label><input type="tel" inputmode="numeric" id="don-amt-' + esc(x.id) + '" value="' + esc(String(x.amount)) + '"></div></div>' +
          '<div class="hint" id="don-diff-' + esc(x.id) + '" style="margin:6px 0 0">오른쪽을 토스 내역과 맞춰 보세요. 신청과 같게 채워 두었어요.</div>' +
          '<div class="row-act"><button class="btn sm" data-act="don-ok" data-id="' + esc(x.id) + '">입금 확인</button>' +
          '<button class="btn ghost sm" data-act="don-no" data-id="' + esc(x.id) + '">거절</button></div></li>';
      }).join('') + '</ul>';
    } else {
      h += '<p class="hint" style="margin:0">확인할 입금이 없어요. 확인된 후원 ' + won(fund.donated) + ' · 식사에 쓴 금액 ' + won(fund.used) + '. 남은 후원금은 그 뒤에 시작하는 식사부터 자동으로 먼저 쓰여요.</p>';
    }
    if (isAdmin() && done.length) {
      h += '<details class="opt" style="margin-top:12px"><summary>확인된 후원 내역 (' + done.length + '건)</summary><ul class="list">' + done.slice(0, 30).map(function (x) {
        return '<li><div class="who">' + esc(x.name) + '<div class="hint" style="margin:0;font-weight:400">' + esc(TM.fmtDate(x.date)) + (x.reason ? ' · ' + esc(x.reason) : '') + '</div></div>' +
          '<div class="right"><span class="amt">' + won(x.amount) + '</span><button class="btn ghost sm" data-act="don-rm" data-id="' + esc(x.id) + '">취소</button></div></li>';
      }).join('') + '</ul></details>';
    }
    return h + '</div>';
  }

  // 회원이 신청한 이메일·휴대폰 번호 승인 대기
  function contactRequestsCard() {
    var list = pendingContacts();
    if (!list.length) return '';
    return '<div class="card" id="c-contact"><h2>연락처 승인 대기 <span class="count">' + list.length + '명</span></h2>' +
      '<p class="hint" style="margin:0 0 8px">번호가 맞는지 폰 연락처에서 이름을 검색해 확인한 뒤 승인하세요. 모르는 번호면 단톡방이나 개인톡으로 물어보세요.</p><ul class="list">' +
      list.map(function (c) {
        return '<li><div class="who">' + esc(c.name) + '<div class="hint" style="margin:0;font-weight:400">' + esc(c.reqPhone) + ' · ' + esc(c.reqEmail) + '</div></div>' +
          '<div class="right"><button class="btn sm" data-act="approve-contact" data-name="' + esc(c.name) + '">승인</button>' +
          '<button class="btn ghost sm" data-act="reject-contact" data-name="' + esc(c.name) + '">거절</button></div></li>';
      }).join('') + '</ul>' +
      (list.length > 1 ? '<div class="btn-row"><button class="btn ghost" data-act="approve-all">모두 승인 (' + list.length + '명)</button></div>' : '') + '</div>';
  }

  // 마감이 막혔을 때 그 자리에서 보내는 문구 (식사 자리에서 바로 넣어 달라고 부탁해요)
  // 이번 식사만 채우는 최소 금액(만 원 단위 올림)과, 앞으로도 먹을 수 있게 하는 권장 금액
  // 이 식사가 '충전 대기'로 이미 예상 잔액에서 빠져 있으면, 다시 점검할 때는 그만큼 되돌려 놓고 계산해요
  function balForMeal(m) {
    var bal = JSON.parse(JSON.stringify(S.data.balances || {}));
    if (m && m.hold) m.checkins.forEach(function (c) {
      var b = bal[c.name]; if (!b || !c.amount) return;
      b.projected = (b.projected !== undefined ? b.projected : b.balance) + c.amount;
      b.pending = Math.max(0, (b.pending || 0) - c.amount);
    });
    return bal;
  }
  function blockAmounts(x) {
    var st = S.data.settings || {}, need = Math.max(-x.after, 0);
    var min = Math.ceil(need / 10000) * 10000;
    var rec = Math.max(Number(st.topup) || 100000, min);
    var left = TM.mealsLeft ? TM.mealsLeft(x.after + rec, st) : null;
    return { need: need, min: min, rec: rec, left: left };
  }
  function blockMessage(x) {
    var st = S.data.settings || {}, a = blockAmounts(x);
    return '[' + (S.data.group || '막사정산') + '] ' + x.name + '님, 지금 식사 정산을 마감하려는데 모임통장 잔액이 부족해서 마감이 안 돼요. ' +
      '이번 식사만 채우려면 최소 ' + won(a.min) + ', ' + won(a.rec) + '을 보내 주시면 앞으로도 편해요' + (a.left !== null ? ' (이번 식사 빼고 약 ' + a.left + '회분)' : '') + '. 지금 모임통장으로 보내 주시고, 앱 홈의 \'충전하기\'에서 \'송금했어요\'를 눌러 주세요.' + (st.note ? '\n' + st.note : '');
  }
  // 총무가 관리자에게 보내는 입금 확인 부탁
  function askAdminMessage(items) {
    return '[' + (S.data.group || '막사정산') + '] 결제 담당·관리자님, 식사 자리에서 아래 분께 모임통장에 입금을 부탁했어요. 토스에서 입금을 확인하시고 앱의 \'입금 확인\'에서 눌러 주세요. 확인되면 바로 마감할게요.\n' +
      items.map(function (x) { return '- ' + x.name + ' (최소 ' + won(blockAmounts(x).min) + ' 이상)'; }).join('\n');
  }

  // 마감이 막힌 사람들을 같은 화면 안에 보여 주고, 그 자리에서 바로 독촉할 수 있게 해요
  function showBlock(items, reasonText) {
    UI.block = items;
    var box = document.getElementById('block-box');
    if (!box) return;
    box.innerHTML = '<div class="banner bad" style="margin-top:12px"><b>아직 마감할 수 없어요. 잔액이 부족한 분이 있어요.</b><br>' +
      '총무님, 지금 같이 계신 분께 <b>바로 넣어 달라고 말씀해 주세요.</b> 그분이 송금하고 앱 홈의 <b>"충전하기"</b>에서 기록하면, ' + (canTopup() ? '아래 "입금 확인"에서 확인한 뒤' : '결제 담당이나 관리자가 입금을 확인한 뒤') + ' 이 식사로 돌아와 마감할 수 있어요.</div>' +
      '<ul class="list">' + items.map(function (x, i) {
        var ph = smsPhone(x.name);
        return '<li style="display:block"><div class="stat-line" style="align-items:center"><div class="who">' + esc(x.name) +
          '<div class="hint" style="margin:0;font-weight:400">예상 잔액 ' + won(x.proj) + ' · 이번 ' + won(x.amount) + ' → 최소 ' + won(blockAmounts(x).min) + ' 필요 · 권장 ' + won(blockAmounts(x).rec) + '</div></div>' +
          '<div class="right">' + (ph ? '<button class="btn sm" data-act="block-sms" data-i="' + i + '">문자</button><button class="btn ghost sm" data-act="call" data-name="' + esc(x.name) + '">전화</button>' : '') + mailBtn(x.name, 'block', '', i) +
          '<button class="btn sm" data-act="block-nudge" data-i="' + i + '">지금 넣어달라고 보내기</button></div></div></li>';
      }).join('') + '</ul>' +
      (items.length > 1 ? '<div class="btn-row"><button class="btn ghost" data-act="block-nudge-all">모두에게 한 번에 보내기</button></div>' : '') +
      '<div class="btn-row"><button class="btn" data-act="block-hold">금액만 저장하고 나중에 마감</button></div>' +
      '<p class="hint" style="margin:6px 0 0">다른 곳(커피 등)으로 먼저 가시면 떠나기 전에 꼭 눌러 두세요. 이 몫이 다음 식사 점검에 들어가요. 커피는 남은 분 중 패가 가장 많은 분(같으면 어린 분)이 새 식사로 이어서 기록하고, 충전이 기록되면 각자 마감해요.</p>' +
      (canTopup() ? '' : '<div class="btn-row"><button class="btn ghost" data-act="block-ask-admin">결제 담당·관리자에게 입금 확인 부탁하기</button></div>');
    if (box.scrollIntoView) box.scrollIntoView({ block: 'center' });
  }

  function shareOrCopy(txt, label) {
    if (navigator.share) {
      navigator.share({ text: txt }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        TM.copy(txt).then(function () { TM.toast(label + ' 문구를 복사했어요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
      });
    } else {
      TM.copy(txt).then(function () { TM.toast(label + ' 문구를 복사했어요. 카톡에 붙여넣으세요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
    }
  }

  // 충전이 필요한 한 사람에게 보낼 개인 문구
  function nudgeMessage(name) {
    var st = S.data.settings || {}, b = (S.data.balances || {})[name], p = TM.proj(b);
    return '[' + (S.data.group || '막사정산') + '] ' + name + '님, 모임통장 ' + (p < 0 ? '잔액이 마이너스(' + won(p) + ')예요.' : '예상 잔액이 ' + won(p) + '이에요.') +
      ' 다음 식사 전에 ' + won(st.topup || 100000) + '을 충전해 주세요. 보내신 뒤 앱 홈의 \'충전하기\'에서 \'송금했어요\'를 눌러 주세요.' + (st.note ? '\n' + st.note : '');
  }

  // ───────── 홈 ─────────
  // 오늘 할 일 한 줄 (결제 담당·관리자): 입금 확인, 늦어진 식사, 연락처 승인
  function todoStrip() {
    if (!canTopup()) return '';
    var d = S.data, me0 = myMember();
    var pay = (d.topupReqs || []).length + (d.donations || []).filter(function (x) { return x.status === 'pending'; }).length;
    var late = isAdmin() ? lateMeals().filter(function (m) { return !me0 || m.organizer !== me0; }).length : 0;
    var con = isAdmin() ? pendingContacts().length : 0;
    var parts = [];
    if (pay) parts.push('<a href="#" data-act="goto" data-target="c-pay" class="todo">입금 확인 ' + pay + '건</a>');
    if (late) parts.push('<a href="#" data-act="goto" data-target="c-late" class="todo">마감이 늦어진 식사 ' + late + '건</a>');
    if (con) parts.push('<a href="#" data-act="goto" data-target="c-contact" class="todo">연락처 승인 ' + con + '명</a>');
    if (!parts.length) return '';
    return '<div class="banner warn" style="margin:0 0 10px"><b>오늘 할 일</b> · ' + parts.join(' · ') + '</div>';
  }

  // 내가 맡은 마감 전 식사 (있을 때만): 충전 대기면 누구 때문인지와 독촉 버튼까지 바로 아래에
  function mineCard(list) {
    if (!list.length) return '';
    return '<div class="card"><h2>내가 맡은 마감 전 식사 <span class="count">' + list.length + '</span></h2><ul class="list">' + list.map(function (m) {
      var d = daysSince(m.date);
      var sub = [m.place, m.status === 'open' ? (m.hold ? '충전 대기 ' + won(m.total) : '기록 중') : m.status === 'closed' ? '확인 대기 · ' + m.count + '명' : '이의 접수'].filter(Boolean).join(' · ') + (d ? ' · ' + d + '일째' : '');
      return '<li style="display:block"><div class="stat-line" style="align-items:center;cursor:pointer" data-act="open-meal" data-id="' + esc(m.id) + '"><div class="who">' + esc(TM.fmtDate(m.date)) +
        '<div class="hint" style="margin:0">' + esc(sub) + '</div></div>' + TM.statusBadge(m.status) + '</div>' + heldBox(m) + '</li>';
    }).join('') + '</ul><p class="hint">눌러서 열면 참석자와 금액을 고치고 마감할 수 있어요. 확인 요청이 나간 식사는 "다시 열기"로 고쳐요.</p></div>';
  }

  // 모임통장 잔액·충전 기록은 평소 접어 둬요 (관리자·결제 담당)
  function foldedBalance() {
    var inner = balanceCard();
    if (!inner) return '';
    var total = balanceRows().reduce(function (sum, r) { return sum + r.b.balance; }, 0);
    return '<details class="opt fold" id="bal-box"' + (UI.balOpen ? ' open' : '') + '><summary>모임통장 잔액 · 충전 기록 <span class="count">장부 합계 ' + won(total) + '</span></summary>' + inner + '</details>';
  }

  // ───────── 공지 (관리자·결제 담당) ─────────
  // 앱 홈 맨 위에 한 건만 보여요. 카드를 맡길 때처럼 단톡방에서 흘러가면 곤란한 운영 정보를 남기는 곳이에요.
  var NTC_DAYS = [[1, '1일'], [3, '3일'], [7, '7일'], [0, '계속']];
  function ntcCard() {
    if (!canTopup()) return '';
    var d = S.data, n = d.notice, f = UI.ntc;
    var h = '<details class="opt fold" id="ntc-box"' + (UI.ntcOpen || n ? ' open' : '') + '><summary>공지 · 카드 맡김' + (n ? ' <span class="count">보이는 중</span>' : '') + '</summary><div class="card">';
    if (n) {
      h += '<div class="banner ok" style="margin:0 0 8px"><b>' + (n.kind === '카드' ? '💳 ' : '📣 ') + esc(n.text) + '</b><div class="hint" style="margin:4px 0 0">' + esc(TM.fmtDate(String(n.postedAt).slice(0, 10))) + (n.by ? ' · ' + esc(n.by) : '') + ' · ' + (n.expiresAt ? esc(TM.fmtDate(String(n.expiresAt).slice(0, 10))) + '까지' : '내릴 때까지') + '</div></div>' +
        '<div class="btn-row" style="margin:0 0 10px"><button class="btn ghost sm" data-act="ntc-share">단톡방에도 알리기</button><button class="btn ghost sm" data-act="ntc-clear">' + (n.kind === '카드' ? '카드를 돌려받았어요 (내리기)' : '공지 내리기') + '</button></div>';
    }
    h += '<label class="field" for="ntc-text">공지 내용 (200자까지)</label><textarea id="ntc-text" rows="3" maxlength="200" placeholder="예) 이번 주 일요일은 야외코트에서 모입니다">' + esc(f.text) + '</textarea>' +
      '<label class="field">보이는 기간</label><div class="btn-row" style="margin:0 0 6px">' + NTC_DAYS.map(function (x) {
        return '<button class="btn sm ' + (f.days === x[0] ? '' : 'ghost') + '" data-act="ntc-days" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="btn-row"><button class="btn" data-act="ntc-post">공지 올리기</button></div>' +
      '<p class="hint" style="margin:8px 0 0">앱을 여는 모든 회원의 홈 맨 위에 보여요. 새로 올리면 이전 공지는 내려가요. 장부 주소를 아는 사람은 누구나 볼 수 있으니 카드 번호·비밀번호·계좌 같은 정보는 쓰지 마세요.</p>' +
      '<h2 style="margin-top:16px">카드 맡김</h2><p class="hint" style="margin:0 0 6px">모임카드를 다른 분께 건넸다면 그 분을 기록해 두세요. 돌려받을 때까지 계속 보여요.</p>' +
      '<select id="ntc-holder"><option value="">맡은 분 선택</option>' + d.members.map(function (m) { return '<option value="' + esc(m) + '"' + (f.holder === m ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') + '</select>' +
      '<div class="btn-row"><button class="btn ball" data-act="ntc-card">카드를 맡겼어요 (공지로 올리기)</button></div></div></details>';
    return h;
  }

  function viewHome() {
    var d = S.data, nm = UI.newMeal, h = TM.backTop(TM.pageUrl('index.html'), '홈');
    // 식사를 시작하는 사람이 곧 총무예요. 이 폰에 가입된 내 이름이 있으면 그 이름으로 고정하고, 없으면 먼저 이름을 골라야 해요.
    var me = myMember();
    h += '<p class="hint" style="margin:0 0 8px">' + (isAdmin() ? '관리자로 들어왔어요 · 충전·환급, 명단, 연락처 승인도 할 수 있어요.' : isPayer() ? '결제 담당으로 들어왔어요 · 입금을 확인해 충전을 기록할 수 있어요. 환급과 명단 관리는 관리자가 해요.' : '총무로 들어왔어요 · 충전·환급과 명단 관리는 관리자나 결제 담당이 해요.') + '</p>';
    h += ntcCard();
    h += todoStrip();
    var all = unfinished();
    var mineUn = me ? all.filter(function (m) { return m.organizer === me; }) : [];
    h += mineCard(mineUn);
    var newOpen = !!UI.newOpen;
    h += '<div class="card"><details id="new-box"' + (newOpen ? ' open' : '') + '><summary class="new-bar">➕ 새 식사 기록하기 <span class="car">' + (newOpen ? '▴' : '▾') + '</span></summary><div style="margin-top:8px">' +
      (me
        ? '<p class="hint" style="margin:0 0 8px">총무: <b>' + esc(me) + '</b> (나) · 시작하면 총무로 기록되고, 마감까지 책임져요.</p>'
        : '<label class="field" for="nm-org">내 이름 (식사를 시작하는 사람이 총무예요)</label><select id="nm-org"><option value="">이름 선택</option>' +
          d.members.map(function (n) { return '<option value="' + esc(n) + '"' + (n === nm.organizer ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>') +
      '<label class="field" for="nm-place">장소 <span class="hint" style="margin:0;font-weight:400">(마감 전에 꼭 정해 주세요)</span></label><input type="text" id="nm-place" maxlength="40" placeholder="예) 야탑 칼국수" value="' + esc(nm.place) + '">' + placeChips('pick-newplace', nm.place) +
      '<details class="opt" style="margin-top:8px"><summary>날짜·메모 바꾸기</summary>' +
      '<label class="field" for="nm-date">날짜</label><input type="date" id="nm-date" value="' + esc(nm.date) + '">' +
      '<label class="field" for="nm-memo">메모 (선택)</label><input type="text" id="nm-memo" maxlength="100" placeholder="예) 시월 정기모임" value="' + esc(nm.memo) + '"></details>' +
      '<div class="btn-row"><button class="btn ball" data-act="create">식사 기록 시작</button></div></div></details></div>';

    h += donationCard();
    h += lateCard();
    h += emptyCard();
    h += contactRequestsCard();
    h += payerDueCard();
    if (canTopup()) { h += riskBanner(); h += foldedBalance(); }
    // 이름을 아직 고르지 않았다면 내 식사를 찾을 수 없으니, 진행 중인 식사 목록을 그대로 보여 줘요
    if (!me && all.length) h += '<div class="card"><h2>진행 중인 식사 <span class="count">' + all.length + '</span></h2><ul class="list">' + all.map(mealRow).join('') + '</ul></div>';

    var recent = d.meals.filter(function (m) { return isFinal(m); }).slice(0, 8);
    if (recent.length) {
      var rc = '<ul class="list">' + recent.map(mealRow).join('') + '</ul><p class="hint">눌러서 열면 다시 열기·삭제를 할 수 있어요.</p>';
      h += '<details class="opt fold"><summary>최근 식사 (고치기)</summary>' + rc + '</details>';
    }

    if (isAdmin()) h += auditCard();
    if (isAdmin()) h += cardsCard();
    // 관리자만: 다른 분이 맡은 진행 중인 식사 (총무에게는 보이지 않아요)
    var others = all.filter(function (m) { return mineUn.indexOf(m) < 0; });
    if (isAdmin() && others.length && me) h += '<details class="opt fold"><summary>다른 분이 맡은 진행 중인 식사 ' + others.length + '건</summary><ul class="list">' + others.map(mealRow).join('') + '</ul></details>';

    {
    var mailOn = d.hasEmail || {};
    var notReg = S.contacts ? S.contacts.filter(function (c) { return c.state !== 'ok'; }).map(function (c) { return c.name; }) : [];
    h += '<details class="opt fold" id="roster-box"' + ((UI.rosterOpen || (isAdmin() && !d.members.length)) ? ' open' : '') + '><summary>명단 · 연락처 ' + d.members.length + '명</summary>';
    h += '<div class="card"><h2>명단 <span class="count">' + d.members.length + '명</span></h2>' +
      (S.contacts ? '<p class="hint" style="margin:0 0 8px">연락처 등록 ' + (S.contacts.length - notReg.length) + '/' + S.contacts.length + '명' +
        (notReg.length ? ' · 아직: ' + notReg.map(esc).join(', ') : ' ✓') + '</p>' : '') +
      (d.members.length
        ? '<div class="chips">' + d.members.map(function (n) {
            var cph = smsPhone(n);
            return '<span class="chip' + (UI.reachName === n ? ' on' : '') + '"><button data-act="reach" data-name="' + esc(n) + '" aria-label="' + esc(n) + ' 연락하기" aria-expanded="' + (UI.reachName === n) + '">' + esc(n) + '</button>' +
              (cph ? '<a href="sms:' + esc(cph) + '" title="문자 보내기" aria-label="' + esc(n) + ' 문자 보내기">💬</a><a href="tel:' + esc(cph) + '" title="전화 걸기" aria-label="' + esc(n) + ' 전화 걸기">📞</a>' : '') +
              (isAdmin() && mailOn[n] ? '<button data-act="test-mail" data-name="' + esc(n) + '" title="알림 메일 테스트" aria-label="' + esc(n) + ' 알림 메일 테스트">✉</button>' : '') +
              (isAdmin() ? '<button data-act="rm-member" data-name="' + esc(n) + '" aria-label="' + esc(n) + ' 빼기">✕</button>' : '') + '</span>';
          }).join('') + '</div>' + reachPanel()
        : '<p class="hint" style="margin:0 0 8px">아직 명단이 비어 있어요. 모임 사람들 이름을 추가해주세요.</p>') +
      ((d.invited || []).length ? '<details class="meal" style="margin:0 0 10px"><summary><div class="t">초대 중 (아직 참여 전)</div><div class="s">' + d.invited.length + '명</div></summary><div class="chips" style="margin-top:8px">' + d.invited.map(function (n) { return '<span class="chip">' + esc(n) + '</span>'; }).join('') + '</div><p class="hint" style="margin:6px 0 0">본인이 앱에서 참여를 누르면 위 명단으로 올라와요.</p></details>' : '') +
      (isAdmin() ? '<label class="field" for="am">이름</label><input type="text" id="am" maxlength="20" placeholder="새 이름" value="' + esc(UI.addMember) + '">' +
      '<label class="field" for="am-email">이메일 (선택 · 충전 알림 메일용)</label><input type="text" id="am-email" inputmode="email" autocomplete="off" placeholder="name@example.com" value="' + esc(UI.addEmail) + '">' +
      '<label class="field" for="am-phone">휴대폰 (선택)</label><input type="tel" id="am-phone" inputmode="tel" autocomplete="off" placeholder="010-1234-5678" value="' + esc(UI.addPhone) + '">' +
      '<div class="btn-row"><button class="btn ghost" data-act="add-member">추가</button></div>' +
      '<details class="meal" style="margin-top:12px"><summary><div class="t">여러 명 한 번에 추가</div><div class="s">카톡 명단 붙여 넣기</div></summary>' +
      '<p class="hint" style="margin:8px 0">한 줄에 한 명씩 붙여 넣으세요. 1. 2. 같은 번호나 빈 줄, 이미 있는 이름은 알아서 처리돼요.</p>' +
      '<textarea id="am-bulk" placeholder="홍길동&#10;김철수&#10;이영희">' + esc(UI.addBulk) + '</textarea>' +
      '<label class="check" style="display:flex;align-items:flex-start;gap:8px;margin:8px 0 0;font-size:14px"><input type="checkbox" id="am-invite"' + (UI.addInvite ? ' checked' : '') + ' style="width:auto;margin:3px 0 0"> <span>초대 명단으로 추가 <small class="hint" style="display:block;margin:0">본인이 앱에서 "점심 모임에 참여할게요"를 눌러야 장부와 목록에 나타나요. 끄면 바로 회원이 돼요.</small></span></label>' +
      '<div class="btn-row"><button class="btn" data-act="add-members">한 번에 추가</button></div></details>' +
      contactManage() +
      '<p class="hint">이메일을 넣어 두면 잔액이 기준 이하가 될 때 그 사람에게 충전 안내 메일이 가요. 이미 있는 이름에 이메일을 넣으려면 같은 이름으로 다시 추가하세요. ✉ 표시를 누르면 테스트 메일을 보내요. 명단에서 빼도 지난 기록은 그대로 남아요.</p>' : '<p class="hint" style="margin:8px 0 0">명단 추가·수정과 연락처 관리는 관리자가 해요. 명단에 없는 사람이 있으면 관리자에게 알려 주세요.</p>') + '</div>';

    h += '</details>';
    }
    h += '<p class="footer-links" style="margin:14px 0 0"><a href="#" data-act="logout">로그아웃</a> <span class="hint" style="margin:0">· 이 폰에서 총무 입장을 끝내요</span></p>';
    return h + TM.backBottom(TM.pageUrl('index.html'), '홈');
  }

  // ───────── 식사 패널 ─────────
  // 지난 식사에서 쓴 장소를 자주 간 순서로 (취소된 식사 제외, 최대 6곳)
  function recentPlaces() {
    var cnt = {}, last = {};
    ((S.data && S.data.meals) || []).forEach(function (m) {
      var pl = String(m.place || '').trim();
      if (!pl || m.status === 'cancelled') return;
      cnt[pl] = (cnt[pl] || 0) + 1;
      var k = (m.date || '') + '|' + (m.createdAt || '');
      if (!last[pl] || k > last[pl]) last[pl] = k;
    });
    return Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a] || (last[b] < last[a] ? -1 : last[b] > last[a] ? 1 : 0); }).slice(0, 6);
  }
  function placeChips(act, cur) {
    var list = recentPlaces();
    if (!list.length) return '';
    return '<div class="chips" style="margin:6px 0 0">' + list.map(function (pl) {
      return '<button type="button" class="chip' + (pl === cur ? ' on' : '') + '" data-act="' + act + '" data-v="' + esc(pl) + '">' + esc(pl) + '</button>';
    }).join('') + '</div>';
  }
  function placeCard(m) {
    var cur = UI.placeEdit && UI.placeEdit.id === m.id ? UI.placeEdit.value : (m.place || '');
    return '<div class="card"><h2>장소 <span class="count" id="place-now">' + (m.place ? esc(m.place) : '미정') + '</span></h2>' +
      '<details class="opt"' + ((UI.placeEdit && UI.placeEdit.id === m.id) || (!m.place && m.status === 'open') ? ' open' : '') + '><summary>장소 ' + (m.place ? '바꾸기' : '정하기') + '</summary>' +
      '<label class="field" for="pl-edit">장소</label><input type="text" id="pl-edit" maxlength="40" placeholder="예) 야탑 칼국수" value="' + esc(cur) + '">' +
      placeChips('pick-place', cur) +
      '<div class="btn-row"><button class="btn sm" data-act="save-place">장소 저장</button></div></details></div>';
  }

  function backLink() { return '<!--bl-->'; } // 위쪽 [← 이전] [🏠 홈]은 배너로 올라갔어요
  function bottomBar() {
    return '<div class="view-head nav-bar nav-bottom"><button type="button" class="btn ghost sm" data-act="home">← 목록</button><a class="btn ghost sm" href="' + esc(TM.pageUrl('index.html')) + '">🏠 홈</a></div>';
  }

  // 영수증 사진에서 읽은 금액 제안. 틀릴 수 있어서 자동으로 채우지 않고, 누르면 총액 칸에 넣어요.
  function scanBox() {
    var sc = UI.scan;
    if (!sc) return '';
    if (sc.state === 'busy') return '<p class="hint" style="margin:6px 0 0">영수증에서 금액을 읽는 중… (기다리지 않고 바로 입력해도 돼요)</p>';
    var list = sc.list || [];
    if (sc.state === 'fail') return '<p class="hint" style="margin:6px 0 0">영수증 금액을 읽지 못했어요. 금액을 직접 입력해 주세요. (사진은 그대로 저장돼요)</p>';
    if (!list.length) return sc.state === 'done' ? '<p class="hint" style="margin:6px 0 0">영수증에서 금액을 읽지 못했어요. 금액을 직접 입력해 주세요. (글씨가 선명하고 영수증 전체가 보이게 찍으면 잘 읽혀요)</p>' : '';
    var cur = Number(UI.total) || 0;
    if (cur && list.indexOf(cur) >= 0) return '<p class="hint" style="margin:6px 0 0">✓ 영수증에서 읽은 금액과 같아요.</p>';
    var btns = list.map(function (v) { return '<button type="button" class="btn ghost sm" data-act="use-scan" data-v="' + v + '">' + won(v) + ' 사용</button>'; }).join(' ');
    return '<div style="margin:6px 0 0"><div class="hint" style="margin:0 0 4px">' + (cur ? '영수증에서는 ' + list.map(won).join(' 또는 ') + '으로 읽혔어요. 입력한 금액이 맞는지 확인해 주세요.' : '영수증에서 읽은 금액이에요. 틀릴 수 있으니 영수증과 꼭 맞춰 보세요.') + '</div>' + btns + '</div>';
  }
  function refreshScan() {
    var box = document.getElementById('scan-box');
    if (box) box.innerHTML = scanBox();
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
      '<p class="hint" style="margin:0 0 8px">앱이 계산한 모임통장 예상 잔액은 <b>' + won(r.expected) + '</b>이에요. (충전 ' + won(r.topSum) + (r.donSum ? ' + 후원 ' + won(r.donSum) : '') + ' − 모임카드로 결제한 금액 ' + won(r.cardOut) + ', 아직 돌려주지 않은 대납과 진행 중인 식사는 제외)</p>' +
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
    var ck = attNames(m);
    var bal = UI.treatFrom === 'balance';
    var others = bal ? [] : who.filter(function (n) { return ck.indexOf(n) < 0; });
    var inList = ck.indexOf(UI.treater) >= 0 || others.indexOf(UI.treater) >= 0;
    var other = !bal && (UI.treaterOther || (UI.treater && !inList));
    var opt = function (n) { return '<option value="' + esc(n) + '"' + (!other && n === UI.treater ? ' selected' : '') + '>' + esc(n) + '</option>'; };
    return '<label class="field" for="treater-sel">쏜 사람</label><select id="treater-sel"><option value="">이름 고르기</option>' +
      (ck.length ? '<optgroup label="함께 드신 분">' + ck.map(opt).join('') + '</optgroup>' : '') +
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

  // 함께 드신 분: 총무가 영수증을 올릴 때 한 번에 고르고, 마감할 때 서버에 같이 보내요.
  // QR로 먼저 체크인한 사람은 처음 보일 때 한 번만 자동으로 체크돼요. (그 뒤에 총무가 뺄 수 있어요)
  function attSync(m) {
    if (!m || m.status !== 'open') return;
    m.checkins.forEach(function (c) {
      if (!UI.attSeen[c.name]) { UI.attSeen[c.name] = true; UI.att[c.name] = true; }
    });
  }
  function attNames(m) {
    if (!m) return [];
    attSync(m);
    var all = S.data.members.slice();
    m.checkins.forEach(function (c) { if (all.indexOf(c.name) < 0) all.push(c.name); });
    return all.filter(function (n) { return UI.att[n]; });
  }
  function prevAttendees(m) {
    var prev = S.data.meals.filter(function (x) { return x.id !== m.id && (x.status === 'confirmed' || x.status === 'closed') && x.checkins.length; })
      .sort(function (a, b) { var ka = a.date + '|' + a.createdAt, kb = b.date + '|' + b.createdAt; return ka < kb ? 1 : ka > kb ? -1 : 0; })[0];
    return prev ? prev.checkins.map(function (c) { return c.name; }) : [];
  }
  function attBox(m) {
    var cnt = attNames(m).length;
    var prevN = prevAttendees(m).filter(function (n) { return S.data.members.indexOf(n) >= 0; });
    return '<div class="card"><h2>함께 드신 분 <span class="count" id="att-count">' + cnt + '명</span></h2>' +
      '<p class="hint" style="margin:0 0 8px">오늘 식사 자리에 있던 분만 체크하세요. 체크한 분끼리 똑같이 나눠요. 마감하면 본인 폰에서 금액을 보고, 이의가 있으면 알릴 수 있어요.</p>' +
      '<div class="btn-row" style="margin:0 0 8px">' + (prevN.length ? '<button class="btn ghost sm" data-act="att-prev">지난 식사 (' + prevN.length + '명)</button>' : '') +
      '<button class="btn ghost sm" data-act="att-all">모두 선택</button><button class="btn ghost sm" data-act="att-none">선택 해제</button></div>' +
      '<div class="chk-grid">' + S.data.members.map(function (n) {
        return '<label class="chk"><input type="checkbox" data-att="' + esc(n) + '"' + (UI.att[n] ? ' checked' : '') + '> ' + esc(n) + '</label>';
      }).join('') + '</div></div>';
  }
  function updateAttCount() {
    var m = active(), el = document.getElementById('att-count');
    if (m && el) el.textContent = attNames(m).length + '명';
  }

  function viewOpen(m) {
    var h = backLink();

    var orgNames = attNames(m); if (m.organizer && orgNames.indexOf(m.organizer) < 0) orgNames = orgNames.concat([m.organizer]);
    var orgSel = '<label class="field" for="org-sel">' + (m.organizer ? '새 총무' : '총무 선택') + '</label><select id="org-sel">' + (m.organizer ? '' : '<option value="">총무 선택</option>') +
      orgNames.map(function (n) { return '<option value="' + esc(n) + '"' + (n === m.organizer ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>';
    h += '<div class="card"><h2>총무 <span class="count">' + (m.organizer ? esc(m.organizer) : '미정') + '</span></h2>' +
      '<p class="hint" style="margin:0">이 식사를 마감할 때까지 책임져요.' +
      (m.hold ? '<br><b>⏸ 충전 대기 중</b> · 금액은 저장돼 있어요. 충전이 기록되면 다시 마감해 주세요.' : '') + '</p>' +
      (m.organizer ? '<details class="opt" style="margin-top:8px"><summary>총무 바꾸기</summary>' + orgSel + '</details>' : orgSel) +
      '</div>';
    h += attBox(m);

    var req = !!(S.data.settings || {}).receiptRequired;
    var who = S.data.members.slice();
    h += '<div class="card"><h2>영수증과 금액</h2>' +
      '<label class="field" for="receipt-file">영수증 사진 ' + (req ? '(필수)' : '(선택)') + '</label>' +
      '<input type="file" id="receipt-file" class="file-pick" accept="image/*">' +
      '<p class="hint" id="receipt-status" style="margin:6px 0 0">' + receiptStatus(m) + '</p>' +
      '<label class="field" for="total" style="margin-top:12px">영수증 총액 (원)</label>' +
      '<input type="tel" id="total" inputmode="numeric" placeholder="예) 112000" value="' + esc(UI.total) + '">' +
      '<div id="scan-box">' + scanBox() + '</div>' +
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
      '<div id="block-box"></div>' +
      '<div class="btn-row" style="margin-top:14px"><button class="btn" id="close-onsite-btn" data-act="close" data-onsite="1" disabled>현장 확인</button><button class="btn" id="close-btn" data-act="close" data-onsite="0" disabled>나중에 확인</button></div>' +
      '<p class="hint" id="close-hint" style="margin:6px 0 0"><b>현장 확인</b>: 여기 계신 분들이 영수증과 금액을 함께 봤다면 누르세요. 확인 요청 없이 바로 확정돼요. <b>나중에 확인</b>: 참석자에게 확인 요청이 가고, 이의가 없으면 대기시간이 지난 뒤 잔액에서 차감돼요. 둘 다 홈의 최근 식사에서 다시 열어 고칠 수 있어요.</p>' +
      '<div class="btn-row" style="margin-top:14px"><button class="btn danger" data-act="cancel">이 식사 취소</button></div>' +
      '<p class="hint" style="margin:6px 0 0">잘못 시작했거나 시험 삼아 열어 본 식사라면 취소하세요. 장부에 남지 않고 목록으로 돌아가요.</p></div>';
    return h;
  }

  function viewClosed(m) {
    var h = backLink();
    h += '<div class="card"><h2>확정 대기 중 <span class="count">총 ' + won(m.total) + ' · ' + m.count + '명</span></h2>' +
      approvalSummary(m) + amountInfo(m) + fundLine(m) +
      '<p class="hint" style="margin:0 0 6px">인당 ' + TM.mealPerText(m) + ' · 응답이 없으면 <b id="cd" data-t="' +
      esc(m.autoConfirmAt) + '">' + esc(TM.timeLeft(m.autoConfirmAt)) + '</b> 뒤 자동 확정</p>' + approvalList(m) +
      (waitingNames(m).length ? '<div class="btn-row"><button class="btn" data-act="copy-waiting">아직 안 한 분께 문구 보내기</button></div>' : '') +
      '<div class="btn-row"><button class="btn ghost" data-act="copy-msg">단톡방에 문구 보내기</button></div>' +
      '<div class="btn-row"><button class="btn ghost" data-act="reopen">고치기 (다시 열기)</button></div>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel">이 식사 삭제</button></div></div>';
    return h;
  }

  function viewDisputed(m) {
    var h = backLink();
    h += '<div class="banner bad"><b>이의가 접수됐어요.</b> 내용을 확인하고 금액이나 참석자를 고친 뒤 다시 마감하세요.</div>';
    h += '<div class="card"><h2>이의 현황 <span class="count">총 ' + won(m.total) + ' · ' + m.count + '명</span></h2>' + amountInfo(m) + approvalList(m) +
      '<div class="btn-row"><button class="btn" data-act="reopen">고치기 (다시 열기)</button></div>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel">이 식사 삭제</button></div></div>';
    return h;
  }

  function viewConfirmed(m) {
    var h = backLink();
    if (m.treatAll) {
      h += '<div class="banner ok"><b>🎉 ' + esc(m.treater) + '님이 쐈어요.</b> 모임통장에서는 차감하지 않았어요.</div>';
      h += '<div class="card"><h2>' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') + '</h2>' +
        '<p class="hint" style="margin:0 0 6px">영수증 ' + won(m.total) + ' · ' + m.count + '명 참석</p>' + amountInfo({ hasReceipt: m.hasReceipt }) +
        '<div class="chips">' + m.checkins.map(function (c) { return '<span class="chip">' + esc(c.name) + '</span>'; }).join('') + '</div>' +
        '<div class="btn-row"><button class="btn" data-act="home">확인했어요 (목록으로)</button></div>' +
        '<details class="opt" style="margin-top:10px"><summary>고치기 · 삭제</summary>' +
        '<div class="btn-row"><button class="btn ghost" data-act="reopen">고치기 (다시 열기)</button></div>' +
        '<div class="btn-row"><button class="btn danger" data-act="cancel">기록 삭제</button></div></details></div>';
      return h;
    }
    var how = m.confirmedBy === 'auto' ? '이의 없이 기한이 지나 자동 확정' : m.confirmedBy === 'onsite' ? '현장에서 함께 확인해 확정' : '전원 확인으로 확정';
    h += '<div class="banner ok"><b>✓ 확정됐어요.</b> ' + how + '</div>';
    h += '<div class="card"><h2>' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') + '</h2>' +
      amountInfo(m) + fundLine(m) + '<p class="hint" style="margin:0 0 6px">총 ' + won(m.total) + ' · ' + m.count + '명 · 인당 ' + TM.mealPerText(m) + ' · 각자 잔액에서 차감됐어요</p>' + approvalList(m) +
      '<div class="btn-row"><button class="btn" data-act="home">확인했어요 (목록으로)</button></div>' +
      '<details class="opt" style="margin-top:10px"><summary>고치기 · 삭제</summary>' +
      '<div class="btn-row"><button class="btn ghost" data-act="reopen">고치기 (다시 열기)</button></div>' +
      '<div class="btn-row"><button class="btn danger" data-act="cancel">기록 삭제</button></div></details></div>';
    return h;
  }

  function viewMeal() {
    var m = active();
    if (!m) { S.mode = 'home'; return viewHome(); }
    var vh = m.status === 'open' ? viewOpen(m) : m.status === 'closed' ? viewClosed(m) : m.status === 'disputed' ? viewDisputed(m) : m.status === 'confirmed' ? viewConfirmed(m) : null;
    if (vh !== null) { var bi = vh.indexOf('<!--bl-->'); return (bi < 0 ? vh : vh.slice(0, bi + 9) + placeCard(m) + vh.slice(bi + 9)) + bottomBar(); }
    S.mode = 'home';
    return viewHome();
  }

  // ───────── 그리기 ─────────
  function render() {
    S.dirty = false;
    var ae = document.activeElement;
    var keepId = ae && app.contains(ae) ? ae.id : '';
    var keepPos = keepId && ae.selectionStart !== undefined ? ae.selectionStart : null;

    if (!S.pin) {
      document.getElementById('sub').textContent = '';
      app.innerHTML = viewLogin();
      return;
    }
    if (S.data) document.getElementById('group').textContent = S.data.group || '막사정산';

    var m = active();
    document.getElementById('title').textContent = S.mode === 'meal' && m ? TM.fmtDate(m.date).replace(/\s*\(.\)$/, '') + ' 식사' : '총무 페이지';
    document.getElementById('sub').textContent = S.mode === 'meal' && m ? [m.place, m.memo].filter(Boolean).join(' · ') : '함께 드신 분과 영수증을 한 번에 기록해요';
    app.innerHTML = S.mode === 'meal' ? viewMeal() : viewHome();
    if (S.mode === 'meal') TM.setBanner(null, null, 'home'); // 식사 화면: [← 이전(목록)] [🏠 홈]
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
    updatePreview0();
    var b1 = document.getElementById('close-btn'), b2 = document.getElementById('close-onsite-btn');
    if (b1 && b2) b2.disabled = b1.disabled;
  }
  function updatePreview0() {
    var pv = document.getElementById('preview');
    var btn = document.getElementById('close-btn');
    var m = active();
    if (!pv || !btn || !m || m.status !== 'open') return;
    var names = attNames(m);
    var total = parseInt(UI.total || '0', 10);
    var treat = parseInt(UI.treat || '0', 10) || 0;
    var treater = (UI.treater || '').trim();
    var req = !!(S.data && S.data.settings && S.data.settings.receiptRequired);
    var st = document.getElementById('receipt-status');
    if (st) st.innerHTML = receiptStatus(m);
    var fromBal = UI.treatFrom === 'balance' && treat > 0;
    var th = document.getElementById('treat-hint');
    if (th) th.textContent = UI.treatFrom === 'balance'
      ? '쏜 사람은 함께 드신 분 중에서 골라야 해요. 쏜 금액과 자기 몫이 그 분 잔액에서 차감되고, 그 분이 확인하면 확정돼요.'
      : '쏜 사람이 본인 카드로 따로 낸 금액이에요. 총액에서 빼고 나머지만 참석자들이 나눠요. 전액이면 아무도 차감되지 않고 바로 확정돼요.';
    var isTreatAll = total > 0 && treat >= total && !fromBal;
    btn.textContent = isTreatAll ? '쏨으로 기록 (차감 없음)' : '나중에 확인';
    var ob = document.getElementById('close-onsite-btn');
    if (ob) ob.style.display = isTreatAll ? 'none' : '';
    var chh = document.getElementById('close-hint');
    if (chh) chh.style.display = isTreatAll ? 'none' : '';
    if (!names.length) { pv.textContent = '함께 드신 분을 골라주세요.'; btn.disabled = true; return; }
    if (!(total > 0)) { pv.textContent = '총액을 입력하면 인당 금액이 계산돼요.'; btn.disabled = true; return; }
    if (treat > total) { pv.textContent = '쏜 금액이 영수증 총액보다 커요.'; btn.disabled = true; return; }
    if (treat > 0 && !treater) { pv.textContent = '쏜 사람 이름을 적어주세요.'; btn.disabled = true; return; }
    if (req && !UI.receipt && !m.hasReceipt) { pv.textContent = '영수증 사진을 올려주세요.'; btn.disabled = true; return; }
    var pay = total - treat;
    if (fromBal && names.indexOf(treater) < 0) { pv.textContent = '잔액으로 쏘는 사람은 함께 드신 분 중에서 골라야 해요. 이름을 확인해주세요.'; btn.disabled = true; return; }
    if (!(pay === 0 && !fromBal) && UI.card === PAID && !UI.payer) { pv.textContent = '먼저 낸 사람을 골라주세요.'; btn.disabled = true; return; }
    if (!(pay === 0 && !fromBal) && cardRequired() && !payChosen()) { pv.textContent = '결제한 카드를 골라주세요.'; btn.disabled = true; return; }
    if (pay === 0 && !fromBal) {
      pv.innerHTML = esc(treater) + '님이 전액 쐈어요. 아무도 차감되지 않고 바로 확정돼요.';
      btn.disabled = false;
      return;
    }
    var r = TM.computeShares(pay, names);
    var pcv = fundCoverFor(m, pay, names), pr = pcv.cover > 0 ? TM.computeShares(pay - pcv.cover, names) : r;
    var fundNote = pcv.cover > 0 ? '<div class="hint" style="margin:4px 0 0">후원금 <b>' + won(pcv.cover) + '</b>을 먼저 써요. 원래 인당 ' + TM.perPersonText(r) + (pay - pcv.cover === 0 ? ' → 후원금으로 모두 충당돼요.' : '') + '</div>' : '';
    if (fromBal) {
      pv.innerHTML = esc(treater) + '님이 ' + won(treat) + ' 쏨 (잔액에서 차감)' + (pay > 0 ? ' → 나눌 금액 ' + won(pay) + ' · 인당 <b>' + TM.perPersonText(pr) + '</b>' : '') + fundNote +
        '<div class="hint" style="margin:4px 0 0">' + esc(treater) + '님은 쏜 금액 + 자기 몫 <b>' + won(r.amounts[treater] + treat) + '</b>이 차감돼요.</div>';
      btn.disabled = false;
      return;
    }
    pv.innerHTML = (treat > 0 ? esc(treater) + '님이 ' + won(treat) + ' 쏨 → 나눌 금액 ' + won(pay) + '<br>' : '') + names.length + '명 · 인당 <b>' + TM.perPersonText(pr) + '</b>' + fundNote +
      (pr.remainder > 0 ? '<div class="hint" style="margin:4px 0 0">나눠떨어지지 않는 ' + pr.remainder + '원은 먼저 체크인한 ' + pr.remainder + '명이 1원씩 더 내요.</div>' : '');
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
    if (on && btn && btn.isConnected) { btn.setAttribute('data-label', btn.textContent); btn.disabled = true; btn.classList.add('busy-btn'); btn.textContent = label || '처리 중…'; }
    if (!on) { UI.busyBtn = null; if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('busy-btn'); if (btn.hasAttribute('data-label')) btn.textContent = btn.getAttribute('data-label'); } }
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
    S.pin = ''; S.role = ''; S.data = null; S.contacts = null; S.phones = null; S.mails = null; S.phonesKey = undefined; S.reachScope = ''; S.sig = ''; S.mode = 'home'; S.activeId = '';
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
    if (S.mode === 'meal') {
      var pm = active();
      var blank = pm && pm.status === 'open' && !(pm.checkins || []).length && !attNames(pm).length && !UI.total && !UI.receipt && !pm.hasReceipt && !Number(pm.total);
      S.mode = 'home'; render(); window.scrollTo(0, 0);
      if (blank) { S.activeId = ''; TM.store.del('active'); run(pinPost('cancelMeal', { mealId: pm.id }), ''); }
    }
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
    if (UI.busy) { TM.toast('처리 중이에요. 잠시만 기다려 주세요.'); return; }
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
          S.role = v.role || 'admin'; TM.store.set('orgRole', S.role); // 예전 서버는 역할을 안 알려줘요(PIN 하나였으니 관리자로 취급)
          TM.store.set('pin', pin);
          return load({ force: true, ledger: pre }).then(startPolling);
        }).catch(function (err) {
          S.pin = ''; S.role = ''; TM.store.del('pin');
          TM.toast(err.message, true);
        }).finally(function () { setBusy(false); });
        break;
      }
      case 'logout': leave(); break;
      case 'home': {
        var hm = S.mode === 'meal' ? active() : null;
        // 방금 시작해서 아무것도 입력하지 않은 식사는 나갈 때 저절로 취소해요 (빈 식사가 목록에 남지 않게)
        if (hm && hm.status === 'open' && !(hm.checkins || []).length && !attNames(hm).length && !UI.total && !UI.receipt && !hm.hasReceipt && !Number(hm.total)) {
          run(pinPost('cancelMeal', { mealId: hm.id }), '').then(function () { S.mode = 'home'; S.activeId = ''; TM.store.del('active'); render(); popMealState(); });
          break;
        }
        S.mode = 'home'; render(); popMealState(); break;
      }
      case 'open-meal': openMeal(b.getAttribute('data-id')); break;

      case 'create': {
        var who = myMember() || UI.newMeal.organizer;
        if (!who) { TM.toast('내 이름을 먼저 골라 주세요. 식사를 시작하는 사람이 총무예요.', true); return; }
        UI.newMeal.organizer = who;
        // 속도: 서버가 돌려준 새 식사로 바로 화면을 열고, 최신 장부는 뒤에서 받아 맞춰요.
        setBusy(true, '시작하는 중…');
        pinPost('createMeal', UI.newMeal).then(function (res) {
          if (!res || !res.meal) throw new Error('식사를 시작하지 못했어요. 다시 눌러 주세요.');
          if (!S.data.meals.some(function (x) { return x.id === res.meal.id; })) S.data.meals.unshift(res.meal);
          UI.newMeal.place = ''; UI.newMeal.memo = ''; UI.newMeal.organizer = ''; UI.newMeal.orgTouched = false; UI.newOpen = false;
          TM.toast('식사를 시작했어요.');
          openMeal(res.meal.id);
          load({ contacts: false }).catch(function () {});
        }).catch(function (err) { TM.toast(err.message, true); }).finally(function () { setBusy(false); });
        break;
      }

      case 'copy-waiting':
        shareOrCopy(waitingText(m), '문구를 복사했어요. 단톡방에 붙여 넣으세요.');
        break;
      case 'ask-approve': {
        var an = b.getAttribute('data-name');
        shareOrCopy(personText(m, an), an + '님께 보낼 문구를 복사했어요. 카톡에 붙여넣으세요.');
        break;
      }
      case 'ask-sms': {
        var asn = b.getAttribute('data-name'), asp = smsPhone(asn);
        if (!asp) { TM.toast('등록된 휴대폰 번호가 없어요.', true); return; }
        window.location.href = 'sms:' + asp + (/iPhone|iPad|iPod/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(personText(m, asn));
        break;
      }
      case 'copy-msg':
        shareOrCopy(shareText(m), '단톡방 문구를 복사했어요.');
        break;

      case 'att-prev': case 'att-all': case 'att-none': {
        var pickN = a === 'att-all' ? S.data.members.slice() : a === 'att-prev' ? prevAttendees(m).filter(function (n) { return S.data.members.indexOf(n) >= 0; }) : [];
        attSync(m);
        UI.att = {}; pickN.forEach(function (n) { UI.att[n] = true; });
        render();
        break;
      }

      case 'treat-all': {
        UI.treat = UI.total;
        var tr0 = document.getElementById('treat');
        if (tr0) tr0.value = UI.treat;
        updatePreview();
        break;
      }

      case 'pick-newplace': UI.newMeal.place = b.getAttribute('data-v') || ''; render(); break;
      case 'pick-place': {
        var pm = active(); if (!pm) break;
        UI.placeEdit = { id: pm.id, value: b.getAttribute('data-v') || '' };
        var pe = document.getElementById('pl-edit'); if (pe) pe.value = UI.placeEdit.value;
        break;
      }
      case 'save-place': {
        var sm = active(); if (!sm) break;
        var pv = UI.placeEdit && UI.placeEdit.id === sm.id ? UI.placeEdit.value : (document.getElementById('pl-edit') || {}).value;
        var pe2 = document.getElementById('pl-edit'); if (pe2) pv = pe2.value;
        UI.placeEdit = null;
        run(pinPost('setPlace', { mealId: sm.id, place: String(pv || '').trim() }), '장소를 고쳤어요.');
        break;
      }
      case 'use-scan': {
        var uv = String(Number(b.getAttribute('data-v')) || '');
        if (!uv) break;
        UI.total = uv;
        var ti = document.getElementById('total');
        if (ti) ti.value = uv;
        refreshScan(); updatePreview();
        break;
      }
      case 'show-receipt':
        TM.showReceipt(m.id);
        break;

      case 'close': {
        var total = parseInt(UI.total || '0', 10);
        if (!(total > 0)) return;
        if (!String(m.place || '').trim()) { UI.placeEdit = UI.placeEdit && UI.placeEdit.id === m.id ? UI.placeEdit : { id: m.id, value: '' }; render(); TM.toast('장소를 먼저 정해 주세요. 위의 \'장소\' 카드에서 저장하면 돼요.', true); var plc0 = document.getElementById('pl-edit'); if (plc0) { try { plc0.scrollIntoView({ block: 'center' }); plc0.focus(); } catch (e) { /* 스크롤 실패는 무시 */ } } return; }
        var treat = parseInt(UI.treat || '0', 10) || 0;
        var treater = (UI.treater || '').trim();
        if (treat < 0 || treat > total) return;
        if (treat > 0 && !treater) { TM.toast('쏜 사람 이름을 적어주세요.', true); return; }
        if (treat === 0) treater = '';
        var reqR = !!((S.data.settings || {}).receiptRequired);
        if (reqR && !UI.receipt && !m.hasReceipt) { TM.toast('영수증 사진을 올려주세요.', true); return; }
        var pay = total - treat;
        var names = attNames(m);
        if (!names.length) { TM.toast('함께 드신 분을 골라주세요.', true); return; }
        var fromBal = UI.treatFrom === 'balance' && treat > 0;
        if (fromBal && names.indexOf(treater) < 0) { TM.toast('잔액으로 쏘는 사람은 함께 드신 분 중에서 골라야 해요.', true); return; }
        var usesCard = !(pay === 0 && !fromBal);
        var payerName = usesCard && UI.card === PAID ? UI.payer : '';
        var cardName = usesCard && UI.card !== PAID ? UI.card : '';
        if (usesCard && UI.card === PAID && !payerName) { TM.toast('먼저 낸 사람을 골라주세요.', true); return; }
        if (usesCard && cardRequired() && !cardName && !payerName) { TM.toast('결제한 카드를 골라주세요.', true); return; }
        var r = TM.computeShares(pay, names);
        if (!r) return;
        if (fromBal) r.amounts[treater] += treat; // 쏜 사람은 자기 몫 + 쏜 금액
        var bal = balForMeal(m);
        var st0 = S.data.settings || {};
        // 남은 후원금이 있으면 먼저 쓰고, 그만큼 참석자 몫에서 덜어내요. (다시 마감하는 식사는 예전에 들어간 후원금을 빼고 계산)
        var cv = fundCoverFor(m, pay, names), netAmts = {};
        names.forEach(function (nm) { netAmts[nm] = r.amounts[nm] - (cv.amounts[nm] || 0); var g0 = fundGrantOf(m, nm); if (g0 && bal[nm]) { bal[nm].projected = TM.proj(bal[nm]) - g0; } });
        var rn = cv.cover > 0 ? TM.computeShares(pay - cv.cover, names) : r;
        var sf = TM.shortfalls(netAmts, bal, st0);
        var short = sf.hard.concat(sf.soft);
        var reasonText = function (x) {
          return '· ' + x.name + ' (예상 잔액 ' + won(x.proj) + ', 이번 ' + won(x.amount) + (x.reason === 'limit' ? ' → 마이너스 한도 ' + won(st0.negLimit || 0) + ' 초과' : x.reason === 'overdue' ? ' → 마이너스 ' + x.negDays + '일째, 충전 기한 지남' : '') + ')';
        };
        var msg = fromBal
          ? '영수증 ' + won(total) + ' 중 ' + treater + '님이 ' + won(treat) + ' 쏨 (잔액에서 차감)\n' + treater + '님은 쏜 금액 + 자기 몫 ' + won(r.amounts[treater]) + '이 차감돼요.\n\n마감하고 확인 요청을 보낼까요?'
          : pay === 0
          ? '영수증 ' + won(total) + ' 전액을 ' + treater + '님이 쐈어요.\n아무도 차감되지 않고 바로 확정돼요. 기록할까요?'
          : (treat > 0 ? '영수증 ' + won(total) + ' 중 ' + treater + '님이 ' + won(treat) + ' 쏨\n나눌 금액 ' + won(pay) : '총 ' + won(total)) +
            ' · ' + names.length + '명\n' + (cv.cover > 0 ? '후원금 ' + won(cv.cover) + '을 먼저 써요\n' : '') + '인당 ' + TM.perPersonText(rn) + '\n\n마감하고 확인 요청을 보낼까요?';
        var holding = sf.hard.length > 0 && UI.holdNext;
        if (sf.hard.length && !holding) {
          showBlock(sf.hard, reasonText);
          TM.toast('잔액이 부족한 분이 있어서 마감할 수 없어요. 바로 넣어 달라고 말씀해 주세요.', true);
          return;
        }
        var bb = document.getElementById('block-box'); if (bb) bb.innerHTML = '';
        if (holding) msg = '충전 대기로 금액만 저장할게요.\n' + sf.hard.map(reasonText).join('\n') + '\n\n확인 요청은 보내지 않고, 이 몫은 예상 잔액에 미리 반영돼요. 충전이 기록되면 다시 열어 마감해 주세요.';
        if (sf.soft.length) {
          msg = (TM.negMode(st0) === 'grace'
            ? '이 식사로 마이너스가 되는 사람이 있어요. (한 번 식사 금액 ' + won(st0.negLimit || 0) + ' 이내라 마감은 가능해요)\n'
            : '⚠ 이 식사로 잔액이 마이너스가 되는 사람이 있어요:\n') + sf.soft.map(reasonText).join('\n') +
            (TM.negMode(st0) === 'grace'
              ? '\n\n마이너스가 된 지 ' + (st0.graceDays || 7) + '일 안에 충전하지 않으면 그 분이 낀 식사는 마감할 수 없어요.\n\n마감할까요?'
              : '\n\n마이너스는 다른 회원의 충전금을 쓰는 거예요. 먼저 충전을 받아 기록한 뒤 마감하길 권해요.\n\n그래도 지금 마감할까요?');
        }
        if (!m.organizer) { TM.toast('총무가 정해지지 않았어요. 위에서 총무를 골라 주세요.', true); return; }
        if (names.indexOf(m.organizer) < 0) { TM.toast('총무 ' + m.organizer + '님이 함께 드신 분에 없어요. 총무를 넘기거나 함께 드신 분에 넣어 주세요.', true); return; }
        if (false && !confirm('총무로 기록된 ' + m.organizer + '님이 함께 드신 분에 없어요.\n총무는 식사하는 사람 중에서 정하는 게 규칙이에요. 그래도 마감할까요?')) return;
        var isOnsite = b.getAttribute('data-onsite') === '1' && !(pay === 0 && !fromBal) && !holding;
        if (isOnsite) msg = msg.replace(/마감하고 확인 요청을 보낼까요\?|마감할까요\?|그래도 지금 마감할까요\?/, '').replace(/\s+$/, '') + '\n\n지금 여기서 금액을 확인한 분: ' + names.join(', ') + '\n확인 요청 없이 바로 확정하고 잔액에서 차감할까요?';
        if (cardName) msg = '결제 카드: ' + cardName + '\n' + msg;
        if (payerName) msg = payerName + '님이 본인 카드로 먼저 냄 (대납) → 마감 뒤 모임통장에서 돌려줘야 해요\n' + msg;
        if (!confirm(msg)) return;
        var job = (UI.receipt
          ? pinPost('uploadReceipt', { mealId: m.id, image: UI.receipt }).then(function () { UI.receipt = null; })
          : Promise.resolve())
          .then(function () {
            return pinPost('closeMeal', { mealId: m.id, names: names, total: total, treat: treat, treater: treater, treatFrom: fromBal ? 'balance' : 'own', card: cardName, payer: payerName, force: sf.soft.length > 0, hold: holding, onsite: isOnsite });
          })
          .then(function (res) {
            if (res && res.needTopup && !res.held) throw new Error('잔액이 부족한 사람이 있어요: ' + res.needTopup.map(function (x) { return x.name; }).join(', ') + '. 충전을 먼저 기록해 주세요.');
            UI.treat = ''; UI.treater = ''; UI.treaterOther = false; UI.treatFrom = 'own'; UI.card = ''; UI.payer = '';
            return res;
          });
        run(job, holding ? '금액을 저장해 뒀어요. 충전이 기록되면 다시 마감해 주세요.' : pay === 0 && !fromBal ? '쏨으로 기록했어요.' : isOnsite ? '현장 확인으로 확정했어요.' : '확인 요청을 보냈어요. 아직 답 없는 분은 홈의 이 식사에서 문자로 알릴 수 있어요.').then(function (res) {
          // 마감이 끝나면 식사 화면을 닫고 홈(최근 식사)으로 돌아가요. 충전 대기·잔액 부족으로 막힌 경우는 그대로 둬요.
          var mm = (S.data && S.data.meals || []).filter(function (x) { return x.id === m.id; })[0];
          if (mm && (mm.status === 'confirmed' || mm.status === 'closed')) { S.mode = 'home'; S.activeId = ''; TM.store.del('active'); render(); popMealState(); }
        });
        break;
      }

      case 'reopen':
        var doneN = m.checkins.filter(function (c) { return c.approval === 'approved' || c.approval === 'auto'; }).length;
        if (!confirm(m.status === 'confirmed'
          ? '확정된 기록을 다시 열면 참석자 ' + m.checkins.length + '명이 모두 다시 확인해야 해요. 다시 열까요?'
          : '다시 열면 이미 확인한 ' + doneN + '명의 확인도 모두 지워져서, 참석자 ' + m.checkins.length + '명이 다시 확인해야 해요. 다시 열까요?')) return;
        run(pinPost('reopenMeal', { mealId: m.id }), '다시 열었어요.');
        break;
      case 'cancel':
        if (!confirm(m.status === 'open' ? '이 식사 기록을 취소할까요? 입력한 내용은 사라지고 장부에도 남지 않아요.' : '이 식사를 삭제할까요? 장부에서 완전히 빠지고 되돌릴 수 없어요.')) return;
        run(pinPost('cancelMeal', { mealId: m.id }), m.status === 'open' ? '취소했어요.' : '삭제했어요.').then(function () {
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
        setBusy(true, '추가하는 중…');
        pinPost('addMembers', { names: bulk, invited: !!UI.addInvite }).then(function (res) {
          UI.addBulk = '';
          TM.toast(res.added.length + (UI.addInvite ? '명을 초대 명단에 올렸어요.' : '명을 추가했어요.') + (res.existed.length ? ' (이미 있는 ' + res.existed.length + '명은 건너뛰었어요)' : ''));
          return load({ force: true });
        }).catch(function (err) { TM.toast(err.message, true); }).finally(function () { setBusy(false); });
        break;
      }
      case 'cancel-empty': {
        var en = emptyMeals().length;
        if (!en) return;
        if (!confirm('참석자와 금액이 없는 기록 중 식사 ' + en + '건을 모두 삭제할까요? 장부에서도 빠져요.')) return;
        run(pinPost('cancelEmptyMeals', {}), '').then(function () { TM.toast('정리했어요.'); });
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
      case 'goto': {
        var gt = document.getElementById(b.getAttribute('data-target'));
        if (gt && gt.scrollIntoView) gt.scrollIntoView({ block: 'start' });
        break;
      }
      case 'fill-topup':
        UI.balOpen = true;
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
        run(pinPost('addTopup', { name: who, amount: f.kind === 'out' && isAdmin() ? -amt : amt, date: f.date, memo: f.memo, reqId: UI.topupReq, by: isPayer() ? (TM.store.get('name') || '') : '' }),
          who + '님 ' + (f.kind === 'out' && isAdmin() ? '환급' : '충전') + '을 기록했어요.', { label: '기록 중…' }).then(function (res) {
          if (res) { UI.topupReq = null; UI.topup.amount = null; UI.topup.memo = ''; UI.topup.name = ''; render(); }
        });
        break;
      }
      case 'don-ok':
        var dinp = document.getElementById('don-amt-' + b.getAttribute('data-id')), damt = dinp ? parseInt(dinp.value.replace(/[^\d]/g, '') || '0', 10) : 0;
        if (dinp && !(damt >= 1000)) { TM.toast('입금된 금액을 1,000원 이상으로 입력해 주세요.', true); return; }
        var ddep = document.getElementById('don-dep-' + b.getAttribute('data-id'));
        run(pinPost('confirmDonation', { id: b.getAttribute('data-id'), amount: damt || undefined, depositor: ddep ? ddep.value : '', by: isPayer() ? (TM.store.get('name') || '') : '' }), '입금을 확인했어요.', { label: '확인 중…' });
        break;
      case 'don-no':
        if (!confirm('입금이 확인되지 않은 신청으로 보고 거절할까요?')) return;
        run(pinPost('rejectDonation', { id: b.getAttribute('data-id'), by: isPayer() ? (TM.store.get('name') || '') : '' }), '신청을 거절했어요.');
        break;
      case 'don-rm':
        if (!confirm('이 후원 기록을 취소할까요? 후원금에서도 빠져요.')) return;
        run(pinPost('removeDonation', { id: b.getAttribute('data-id') }), '후원 기록을 취소했어요.');
        break;
      case 'ntc-days': UI.ntc.days = Number(b.getAttribute('data-v')); UI.ntcOpen = true; render(); break;
      case 'ntc-post': {
        var nt = (UI.ntc.text || '').trim();
        if (!nt) { TM.toast('공지 내용을 적어 주세요.', true); return; }
        run(pinPost('setNotice', { text: nt, days: UI.ntc.days, kind: '공지', by: isPayer() ? (TM.store.get('name') || '') : '' }).then(function (r) { UI.ntc.text = ''; return r; }), '공지를 올렸어요.');
        break;
      }
      case 'ntc-card': {
        var hn = UI.ntc.holder;
        if (!hn) { TM.toast('카드를 맡은 분을 골라 주세요.', true); return; }
        if (!confirm('모임카드를 ' + hn + '님께 맡긴 것으로 공지할까요? 돌려받을 때까지 홈 맨 위에 보여요.')) return;
        run(pinPost('setNotice', { text: '모임카드를 ' + hn + '님께 맡겼어요 (' + TM.fmtDate(TM.todayYmd()) + ')', kind: '카드', holder: hn, by: isPayer() ? (TM.store.get('name') || '') : '' }).then(function (r) { UI.ntc.holder = ''; return r; }), '카드 맡김을 공지했어요.');
        break;
      }
      case 'ntc-clear':
        if (!confirm(S.data.notice && S.data.notice.kind === '카드' ? '카드를 돌려받았나요? 공지를 내립니다.' : '이 공지를 내릴까요?')) return;
        run(pinPost('clearNotice', {}), '공지를 내렸어요.');
        break;
      case 'ntc-share':
        if (S.data.notice) shareOrCopy(S.data.notice.text, '공지 문구를 복사했어요. 단톡방에 붙여 넣으세요.');
        break;
      case 'rm-topup':
        if (!confirm('이 충전 기록을 취소할까요?')) return;
        run(pinPost('removeTopup', { id: b.getAttribute('data-id') }), '기록을 취소했어요.');
        break;
      case 'block-nudge': { var bx = (UI.block || [])[Number(b.getAttribute('data-i'))]; if (bx) shareOrCopy(blockMessage(bx), bx.name + '님께 보낼'); break; }
      case 'block-sms': {
        var by = (UI.block || [])[Number(b.getAttribute('data-i'))], bph = by && smsPhone(by.name);
        if (!bph) { TM.toast('등록된 휴대폰 번호가 없어요.', true); return; }
        window.location.href = 'sms:' + bph + (/iPhone|iPad|iPod/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(blockMessage(by));
        break;
      }
      case 'call': {
        var cp = smsPhone(b.getAttribute('data-name'));
        if (!cp) { TM.toast('등록된 휴대폰 번호가 없어요.', true); return; }
        window.location.href = 'tel:' + cp;
        break;
      }
      case 'mail': {
        var mn = b.getAttribute('data-name'), mk = b.getAttribute('data-kind'), mto = mailOf(mn), mbody = '', msub = '[' + (S.data.group || '막사정산') + '] ';
        if (!mto) { TM.toast('등록된 이메일이 없어요.', true); return; }
        if (mk === 'nudge') { mbody = nudgeMessage(mn); msub += '모임통장 충전 부탁드려요'; }
        else if (mk === 'ask') {
          var aml = S.data.meals.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
          if (!aml) break;
          mbody = personText(aml, mn); msub += '식사 정산 확인 부탁드려요';
        }
        else if (mk === 'hs' || mk === 'late') {
          var mmeal = S.data.meals.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
          if (!mmeal) break;
          if (mk === 'late') { mbody = lateMessage(mmeal); msub += '식사 마감 부탁드려요'; }
          else { var mh = heldShort(mmeal)[Number(b.getAttribute('data-i'))]; if (!mh) break; mbody = blockMessage(mh); msub += '충전 부탁드려요'; }
        } else if (mk === 'block') {
          var mbx = (UI.block || [])[Number(b.getAttribute('data-i'))];
          if (!mbx) break;
          mbody = blockMessage(mbx); msub += '충전 부탁드려요';
        }
        window.location.href = 'mailto:' + mto + '?subject=' + encodeURIComponent(msub) + (mbody ? '&body=' + encodeURIComponent(mbody) : '');
        break;
      }
      case 'reach':
        UI.reachName = UI.reachName === b.getAttribute('data-name') ? '' : b.getAttribute('data-name');
        UI.rosterOpen = true;
        render();
        break;
      case 'hs-nudge': case 'hs-sms': case 'hs-nudge-all': {
        var hm = S.data.meals.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
        if (!hm) break;
        var hl = heldShort(hm);
        if (a === 'hs-nudge-all') {
          var stN = S.data.settings || {};
          shareOrCopy('[' + (S.data.group || '막사정산') + '] ' + TM.fmtDate(hm.date) + (hm.place ? ' ' + hm.place : '') + ' 식사 정산을 마감하려는데 잔액이 부족해요. 아래 분들은 모임통장으로 보내 주시고, 앱 홈의 \'충전하기\'에서 \'송금했어요\'를 눌러 주세요.\n' +
            hl.map(function (x) { var q = blockAmounts(x); return '- ' + x.name + ' 최소 ' + won(q.min) + ' (권장 ' + won(q.rec) + ')'; }).join('\n') + (stN.note ? '\n' + stN.note : ''), '전체');
          break;
        }
        var hx = hl[Number(b.getAttribute('data-i'))];
        if (!hx) break;
        if (a === 'hs-sms') {
          var hp = smsPhone(hx.name);
          if (!hp) { TM.toast('등록된 휴대폰 번호가 없어요.', true); return; }
          window.location.href = 'sms:' + hp + (/iPhone|iPad|iPod/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(blockMessage(hx));
        } else shareOrCopy(blockMessage(hx), hx.name + '님께 보낼');
        break;
      }
      case 'late-nudge': case 'late-sms': {
        var lm = S.data.meals.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
        if (!lm) break;
        if (a === 'late-sms') {
          var lp = lm.organizer ? smsPhone(lm.organizer) : '';
          if (!lp) { TM.toast('등록된 휴대폰 번호가 없어요.', true); return; }
          window.location.href = 'sms:' + lp + (/iPhone|iPad|iPod/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(lateMessage(lm));
        } else shareOrCopy(lateMessage(lm), '재촉');
        break;
      }
      case 'block-hold':
        UI.holdNext = true;
        var cb = document.getElementById('close-btn');
        if (cb) cb.click();
        UI.holdNext = false;
        break;
      case 'block-ask-admin':
        if (UI.block && UI.block.length) shareOrCopy(askAdminMessage(UI.block), '관리자에게 보낼');
        break;
      case 'block-nudge-all': {
        var all = UI.block || [];
        if (!all.length) break;
        var st1 = S.data.settings || {};
        shareOrCopy('[' + (S.data.group || '막사정산') + '] 지금 식사 정산을 마감하려는데 잔액이 부족해서 마감이 안 돼요. 아래 분들은 지금 모임통장으로 보내 주시고 알려 주세요.\n' +
          all.map(function (x) { var a = blockAmounts(x); return '- ' + x.name + ' 최소 ' + won(a.min) + ' (권장 ' + won(a.rec) + ')'; }).join('\n') + (st1.note ? '\n' + st1.note : ''), '전체');
        break;
      }
      case 'nudge-sms': {
        var sn = b.getAttribute('data-name'), ph = smsPhone(sn);
        if (!ph) { TM.toast('등록된 휴대폰 번호가 없어요.', true); return; }
        var sep = /iPhone|iPad|iPod/.test(navigator.userAgent) ? '&' : '?'; // 아이폰은 &body=, 안드로이드는 ?body=
        window.location.href = 'sms:' + ph + sep + 'body=' + encodeURIComponent(nudgeMessage(sn));
        break;
      }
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
        setBusy(true, '보내는 중…');
        pinPost('sendTestMail', { name: tn2 }).then(function (res) {
          TM.toast(res.to + ' 로 테스트 메일을 보냈어요.');
        }).catch(function (err) { TM.toast(err.message, true); }).finally(function () { setBusy(false); });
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

  // 입금 확인: 토스에서 본 내용이 신청과 다르면 바로 알려 줘요
  function refreshDonDiff(e) {
    var id = (e.target.id || '').replace(/^don-(amt|dep)-/, '');
    if (!id || id === e.target.id) return;
    var li = e.target.closest('li'), out = document.getElementById('don-diff-' + id);
    if (!li || !out) return;
    var reqName = li.getAttribute('data-name'), reqAmt = Number(li.getAttribute('data-amt'));
    var a = document.getElementById('don-amt-' + id), n = document.getElementById('don-dep-' + id);
    var amt = parseInt((a.value || '').replace(/[^\d]/g, '') || '0', 10), dep = (n.value || '').trim();
    var diffs = [];
    if (amt !== reqAmt) diffs.push('금액 ' + won(reqAmt) + ' → ' + won(amt));
    if (dep && dep !== reqName) diffs.push('입금자 ' + reqName + ' → ' + dep);
    out.className = 'banner ' + (diffs.length ? 'warn' : '') + ' hint';
    out.style.margin = '6px 0 0';
    out.textContent = diffs.length ? '신청과 달라요: ' + diffs.join(' · ') + ' (이대로 확인하면 기록에 남아요)' : '오른쪽을 토스 내역과 맞춰 보세요. 신청과 같게 채워 두었어요.';
  }
  app.addEventListener('input', refreshDonDiff);
  app.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'total') {
      var digits = t.value.replace(/[^\d]/g, '');
      if (digits !== t.value) t.value = digits;
      UI.total = digits;
      refreshScan();
      updatePreview();
    } else if (t.id === 'audit-toss') { var dgT = t.value.replace(/[^\d-]/g, ''); UI.audit = UI.audit || {}; UI.audit.toss = dgT; var nT = dgT.replace(/^-?/, ''); t.value = (dgT.charAt(0) === '-' ? '-' : '') + nT.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    } else if (t.id === 'audit-memo') { UI.audit = UI.audit || {}; UI.audit.memo = t.value;
    } else if (t.id === 'nm-place') UI.newMeal.place = t.value;
    else if (t.id === 'pl-edit') { var am = active(); if (am) UI.placeEdit = { id: am.id, value: t.value }; }
    else if (t.id === 'nm-memo') UI.newMeal.memo = t.value;
    else if (t.id === 'ntc-text') UI.ntc.text = t.value;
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
    if (t.getAttribute && t.getAttribute('data-att')) {
      var am = active(); if (am) attSync(am);
      UI.att[t.getAttribute('data-att')] = !!t.checked; updateAttCount(); updatePreview();
    }
    if (t.id === 'am-invite') UI.addInvite = !!t.checked;
    if (t.id === 'ntc-holder') UI.ntc.holder = t.value;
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
      var rfile = t.files[0];
      TM.compressImage(rfile).then(function (url) {
        UI.receipt = url;
        UI.scan = { state: 'busy', list: [] };
        updatePreview(); refreshScan();
        // 인식은 뒤에서 따로 돌려요. 저장용 사진은 가볍게, 글자 읽기용은 더 크고 선명하게 따로 만들어 보내요.
        TM.compressImage(rfile, 2400, 0.85).catch(function () { return url; }).then(function (big) {
          return TM.post('scanReceipt', { pin: S.pin, image: big });
        }).then(function (r) {
          if (UI.receipt !== url) return; // 그 사이 다른 사진을 골랐으면 버려요
          UI.scan = r && r.error ? { state: 'fail', list: [] } : { state: 'done', list: (r && r.candidates) || [] };
          refreshScan();
        }).catch(function () { if (UI.receipt === url) { UI.scan = { state: 'fail', list: [] }; refreshScan(); } });
      }).catch(function (err) { TM.toast(err.message, true); updatePreview(); });
    }
    else if (t.id === 'tp-name') UI.topup.name = t.value;
    else if (t.id === 'tp-kind') { UI.topup.kind = t.value; UI.topup.amount = null; render(); }
    else if (t.id === 'tp-date') UI.topup.date = t.value || TM.todayYmd();
    else if (t.id === 'nm-date') UI.newMeal.date = t.value || TM.todayYmd();
    else if (t.id === 'nm-org') { UI.newMeal.organizer = t.value; UI.newMeal.orgTouched = true; }
    else if (t.id === 'org-sel') {
      var mm = active();
      if (!mm || !t.value) return;
      if (mm.organizer && t.value !== mm.organizer && !confirm('총무를 ' + mm.organizer + '님에서 ' + t.value + '님으로 넘길까요?\n이 식사의 마감 책임이 ' + t.value + '님께 넘어가요.')) { t.value = mm.organizer; return; }
      run(pinPost('setOrganizer', { mealId: mm.id, name: t.value }), '총무를 ' + t.value + '님으로 기록했어요.');
    }
  });

  app.addEventListener('toggle', function (e) { if (e.target && e.target.id === 'bal-box') UI.balOpen = e.target.open; if (e.target && e.target.id === 'roster-box') UI.rosterOpen = e.target.open; if (e.target && e.target.id === 'new-box') { UI.newOpen = e.target.open; var nc = e.target.querySelector('.car'); if (nc) nc.textContent = e.target.open ? '▴' : '▾'; } }, true);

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

  // 배너의 [← 이전]은 식사 화면 아래쪽 "← 목록"과 같은 처리(빈 식사는 자동 취소)
  document.getElementById('toplinks').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act="home"]');
    if (!b) return;
    e.preventDefault();
    var t = app.querySelector('[data-act="home"]');
    if (t) t.click();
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
    var pre = TM.get('ledger'); pre.catch(function () {});
    // 속도: 지난번 장부와 역할이 저장돼 있으면 먼저 그걸로 화면을 보여 주고, 새 장부는 뒤에서 받아 바꿔요.
    var cached = TM.ledgerCache.get(), role0 = TM.store.get('orgRole');
    if (cached && cached.meals && cached.members && role0) { S.role = role0; S.data = cached; render(); } else document.body.classList.add('working');
    TM.post('verify', { pin: S.pin }).then(function (v) { S.role = v.role || 'admin'; TM.store.set('orgRole', S.role); }).then(function () { return load({ force: true, ledger: pre, lazy: true }); }).then(startPolling).then(function () { document.body.classList.remove('working'); }).catch(function (err) {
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

/* 참석자 화면: 내 금액 확인 → 확인/이의 (QR로 체크인도 가능) */
(function () {
  'use strict';

  var esc = TM.esc, won = TM.won;
  var app = document.getElementById('app');
  var mealId = new URLSearchParams(location.search).get('m') || '';

  var S = { meal: null, members: [], group: '', balances: {}, settings: {}, me: TM.store.get('name'), sig: '' };
  var UI = { pick: '', disputeOpen: false, reason: '', busy: false };

  function final(m) { return m && (m.status === 'confirmed' || m.status === 'cancelled'); }

  function myCk(m) {
    for (var i = 0; i < m.checkins.length; i++) if (m.checkins[i].name === S.me) return m.checkins[i];
    return null;
  }

  // ───────── 불러오기 ─────────
  function load() {
    return TM.get('meal', { id: mealId }).then(function (d) {
      S.members = d.members || [];
      S.group = d.group || '';
      S.balances = d.balances || {};
      S.settings = d.settings || {};
      setMeal(d.meal);
    });
  }

  function setMeal(meal, forceRender) {
    var sig = JSON.stringify(meal) + '|' + JSON.stringify(S.balances[S.me] || null);
    var changed = sig !== S.sig;
    S.sig = sig;
    S.meal = meal;
    if (changed || forceRender) render();
  }

  // ───────── 화면 조각 ─────────
  function listHtml(m) {
    var rows = m.checkins.map(function (c) {
      var isMe = c.name === S.me;
      var badge = c.approval ? TM.approvalBadge(c.approval) : '';
      var reason = c.approval === 'disputed' && c.reason ? '<div class="reason">“' + esc(c.reason) + '”</div>' : '';
      return '<li class="' + (isMe ? 'me' : '') + '"><div class="who">' + esc(c.name) + (isMe ? ' (나)' : '') + (c.by === '총무' ? ' <span class="proxy">총무가 체크인</span>' : '') + reason + '</div>' +
        '<div class="right"><span class="amt">' + won(c.amount) + '</span>' + badge + '</div></li>';
    }).join('');
    return '<ul class="list">' + rows + '</ul>';
  }

  function summaryCard(m) {
    return '<div class="card"><h2>이번 식사 <span class="count">총 ' + won(m.total) + ' · ' + m.count + '명</span></h2>' +
      (m.organizer ? '<p class="hint" style="margin:0 0 6px">총무 ' + esc(m.organizer) + '</p>' : '') +
      (TM.treatLine(m) ? '<p class="hint" style="margin:0 0 6px">' + TM.treatLine(m) + '</p>' : '') +
      '<p class="hint" style="margin:0 0 6px">' + (m.pay > 0 ? '인당 ' + TM.mealPerText(m) : '나눌 금액 없음') + (m.hasReceipt ? ' · <a href="#" data-act="show-receipt">영수증 보기</a>' : '') + '</p>' + (m.fundUse > 0 ? '<p class="hint" style="margin:0 0 6px">후원금 ' + won(m.fundUse) + '이 먼저 쓰여서, 내 잔액에서는 그만큼 덜 빠져요.</p>' : '') + listHtml(m) + '</div>';
  }

  function identifyCard(m) {
    var opts = m.checkins.map(function (c) { return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>'; }).join('');
    return '<div class="card"><h2>누구세요?</h2><p class="hint" style="margin:0 0 10px">이 식사에 체크인한 분 중에서 내 이름을 골라주세요.</p>' +
      '<select id="who"><option value="">내 이름 선택</option>' + opts + '</select>' +
      '<div class="btn-row"><button class="btn" data-act="iam">확인</button></div></div>';
  }

  function notMeLink() {
    if (S.me && TM.store.get('locked') === S.me) return '<p class="hint" style="text-align:center">이름이 잘못 선택됐다면 관리자에게 말해주세요.</p>';
    return '<p class="footer-links"><a href="#" data-act="notme">내 이름이 아닌가요?</a></p>';
  }

  function myAmountCard(m, mine) {
    var note = m.status === 'confirmed' ? '모임통장 잔액에서 차감됐어요.' : '확정되면 모임통장 잔액에서 차감돼요.';
    if (m.treatFrom === 'balance' && m.treater === mine.name) note += ' (내 몫 + 내가 쏜 ' + won(m.treat) + ' 포함)';
    if (mine.by === '총무') note += ' 오늘 식사에 함께하지 않았다면 아래에서 이의를 남겨 주세요.';
    return '<div class="card"><div class="amount-box"><div class="label">내가 낼 금액</div>' +
      '<div class="big">' + Number(mine.amount).toLocaleString('ko-KR') + '<small>원</small></div>' +
      '<div class="note">' + note + '</div></div></div>';
  }

  // 내 모임통장 잔액 (확정된 식사까지 반영). 아직 확정 전이면 확정 뒤 예상 잔액도 보여줘요.
  function balanceCard(m, mine) {
    var b = S.balances[S.me];
    if (!b) return '';
    var st = S.settings || {};
    var pending = (m.status === 'closed' || m.status === 'disputed') && mine && mine.amount ? Number(mine.amount) : 0;
    var after = TM.proj(b) - (m.status === 'disputed' ? pending : 0); // 서버 예상 잔액에는 승인 대기분이 이미 들어 있음
    var left = TM.mealsLeft(after, st);
    var h = '<div class="card"><div class="stat-line"><div class="who" style="font-weight:700">모임통장 내 잔액</div>' +
      '<div class="amt" style="font-weight:800' + (b.balance < 0 ? ';color:var(--bad)' : '') + '">' + won(b.balance) + '</div></div>';
    if (pending) h += '<p class="hint" style="margin:4px 0 0">확정되면 ' + won(after) + '이 돼요.</p>';
    if (TM.isLow(after, st)) {
      h += '<div class="banner bad" style="margin:10px 0 0">' + (after < 0 ? '⚠ 잔액이 마이너스가 돼요. 지금 ' : (pending ? '이번 식사 뒤에는 ' : '') + '잔액이 얼마 안 남았어요' + (left !== null ? ' (식사 약 ' + left + '번 분)' : '') + '. ') + '<b>' +
        won(st.topup || 100000) + '</b>을 모임통장에 충전해 주세요.' + (st.note ? '<br>' + esc(st.note) : '') + '</div>';
    }
    return h + '</div>';
  }

  // ───────── 상태별 화면 ─────────
  function viewOpen(m) {
    var mine = myCk(m);
    var h = '';
    if (mine) {
      h += '<div class="card center"><div class="banner ok"><b>✓ ' + esc(S.me) + '님, 체크인 완료!</b></div>' +
        (mine.by === '총무' ? '<p class="hint" style="margin:0 0 6px">총무가 대신 체크인해 줬어요. 오늘 식사에 참석하지 않았다면 총무에게 말해 주세요.</p>' : '') +
        '<p class="hint">총무가 금액을 확정하면 이 화면에 내 금액이 나타나요.<br>이 창을 닫았다가 QR이나 링크로 다시 들어와도 돼요.</p></div>';
    } else {
      var avail = S.members.filter(function (n) {
        return !m.checkins.some(function (c) { return c.name === n; });
      });
      if (!avail.length) {
        h += '<div class="card"><p class="hint" style="margin:0">체크인할 수 있는 이름이 없어요. 이름이 없다면 총무에게 명단 추가를 부탁해주세요.</p></div>';
      } else {
        var sel = UI.pick || S.me;
        var opts = avail.map(function (n) {
          return '<option value="' + esc(n) + '"' + (n === sel ? ' selected' : '') + '>' + esc(n) + '</option>';
        }).join('');
        h += '<div class="card"><h2>오늘 식사 참석 체크인</h2>' +
          '<label class="field" for="pick">내 이름</label>' +
          '<select id="pick"><option value="">이름을 골라주세요</option>' + opts + '</select>' +
          '<div class="btn-row"><button class="btn ball" data-act="checkin">참석 체크인</button></div>' +
          '<p class="hint">식사에 함께한 사람만 체크인해 주세요. 체크인한 사람끼리 나눠 내요.</p></div>';
      }
    }
    if (S.me) h += balanceCard(m, null);
    h += '<div class="card"><h2>체크인한 사람 <span class="count">' + m.checkins.length + '명</span></h2>';
    h += m.checkins.length
      ? '<div class="chips">' + m.checkins.map(function (c) {
          return '<span class="chip' + (c.name === S.me ? ' me' : '') + '">' + esc(c.name) + '</span>';
        }).join('') + '</div>'
      : '<p class="hint" style="margin:0">아직 아무도 체크인하지 않았어요.</p>';
    return h + '</div>';
  }

  function viewClosed(m) {
    var mine = myCk(m);
    if (!mine) return identifyCard(m) + summaryCard(m);
    var h = myAmountCard(m, mine) + summaryCard(m) + balanceCard(m, mine);

    if (mine.approval === 'approved') {
      h += '<div class="banner ok"><b>✓ 확인했어요.</b> 이의가 없으면 그대로 확정돼요.</div>' +
        '<p class="footer-links" style="margin-top:-4px"><a href="#" data-act="dispute-open">금액에 문제가 있나요? 이의 남기기</a></p>';
    } else {
      h += '<div class="card"><h2>내 몫을 확인해 주세요</h2><p class="hint" style="margin:0 0 12px">맞으면 따로 하실 일은 없어요. 이의가 없으면 자동으로 확정돼요. 확인했다는 표시를 남기려면 \'확인했어요\'를 눌러 주세요. 함께하지 않았거나 금액이 다르면 \'이의 있어요\'를 눌러 주세요.</p>' +
        '<div class="btn-row" style="margin-top:0"><button class="btn" data-act="approve">확인했어요</button>' +
        '<button class="btn ghost" data-act="dispute-open">이의 있어요</button></div></div>';
    }

    if (UI.disputeOpen) {
      h += '<div class="card"><h2>이의 내용</h2>' +
        '<textarea id="reason" maxlength="200" placeholder="예) 저는 중간에 먼저 갔어요 / 금액이 달라요">' + esc(UI.reason) + '</textarea>' +
        '<div class="btn-row"><button class="btn ghost" data-act="dispute-cancel">취소</button>' +
        '<button class="btn danger" data-act="dispute-send">이의 보내기</button></div>' +
        '<p class="hint">이의가 접수되면 총무가 확인하고 금액을 고쳐서 다시 확인을 요청해요.</p></div>';
    }

    h += '<p class="hint center" style="margin:-4px 0 14px">응답이 없어도 <b id="cd" data-t="' + esc(m.autoConfirmAt) + '">' +
      esc(TM.timeLeft(m.autoConfirmAt)) + '</b> 뒤에 자동 확정돼요.</p>';
    return h + notMeLink();
  }

  function viewDisputed(m) {
    var mine = myCk(m);
    var h = '<div class="banner bad"><b>이의가 접수됐어요.</b> 총무가 확인해서 금액을 고치면 다시 확인 요청이 와요.</div>';
    if (mine && mine.approval === 'disputed') {
      h += '<div class="card"><h2>내가 남긴 이의</h2><p style="margin:0">“' + esc(mine.reason) + '”</p></div>';
    }
    return h + summaryCard(m) + (mine ? notMeLink() : '');
  }

  function viewConfirmed(m) {
    var mine = myCk(m);
    if (m.treatAll) {
      var th = '<div class="banner ok"><b>🎉 ' + esc(m.treater) + '님이 쐈어요!</b> 모임통장에서는 차감되지 않아요.</div>';
      if (mine) th += balanceCard(m, mine);
      th += '<div class="card"><h2>이번 식사 <span class="count">' + m.count + '명</span></h2>' + (m.hasReceipt ? '<p class="hint" style="margin:0 0 6px"><a href="#" data-act="show-receipt">영수증 보기</a></p>' : '') + '<div class="chips">' +
        m.checkins.map(function (c) { return '<span class="chip' + (c.name === S.me ? ' me' : '') + '">' + esc(c.name) + '</span>'; }).join('') + '</div></div>';
      return th;
    }
    var how = m.confirmedBy === 'auto' ? '응답 기한이 지나 자동으로 확정됐어요.' : m.confirmedBy === 'onsite' ? '현장에서 함께 확인해 확정됐어요. 금액이 이상하면 총무에게 말해 주세요.' : '모두 확인해서 확정됐어요.';
    var h = '<div class="banner ok"><b>✓ 확정됐어요.</b> ' + how + '</div>';
    if (mine) h += myAmountCard(m, mine) + balanceCard(m, mine);
    else h += identifyCard(m);
    h += summaryCard(m);
    return h + (mine ? notMeLink() : '');
  }

  function render() {
    var m = S.meal;
    if (!m) return;
    document.getElementById('group').textContent = S.group || '막사정산';
    document.getElementById('title').textContent = TM.fmtDate(m.date) + ' 식사';
    document.getElementById('sub').textContent = [m.place, m.memo].filter(Boolean).join(' · ');
    document.title = TM.fmtDate(m.date) + ' 식사';

    var h;
    switch (m.status) {
      case 'open': h = viewOpen(m); break;
      case 'closed': h = viewClosed(m); break;
      case 'disputed': h = viewDisputed(m); break;
      case 'confirmed': h = viewConfirmed(m); break;
      default: h = '<div class="card"><div class="empty">취소된 식사예요.</div></div>';
    }
    var standalone = false;
    try { standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; } catch (e) { standalone = false; }
    var appHint = standalone ? '' : '<p class="hint" id="app-hint" style="margin:0 0 8px;text-align:center">📱 홈 화면에 설치한 \'막사정산\' 앱이 있다면, 앱을 열어서 보면 이름과 잔액이 바로 나와 더 편해요.</p>';
    app.innerHTML = TM.backTop(TM.pageUrl('index.html'), '홈') + appHint + h + navLinks();
  }

  // 어느 상태에서든 이 화면에서 나갈 수 있게, 맨 아래에 항상 보여요.
  function navLinks() {
    return '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a><a href="' + esc(TM.pageUrl('ledger.html')) + '">식사 장부</a><a href="' + esc(TM.pageUrl('stats.html')) + '">통계</a></p>';
  }

  function showError(err) {
    app.innerHTML = '<div class="card center"><div class="banner bad">' + esc(err.message) + '</div>' +
      '<button class="btn ghost" id="retry">다시 시도</button></div>' +
      '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a></p>';
    document.getElementById('retry').onclick = function () { start(); };
  }

  // ───────── 동작 ─────────
  function act(promise, okMsg) {
    UI.busy = true;
    document.body.classList.add('working');
    var btn = UI.btn, label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '처리 중…'; }
    UI.btn = null;
    return promise.then(function (res) {
      if (okMsg) TM.toast(okMsg);
      if (res.balances) S.balances = res.balances;
      setMeal(res.meal, true);
    }).catch(function (err) {
      TM.toast(err.message, true);
    }).finally(function () {
      UI.busy = false; document.body.classList.remove('working');
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; }
    });
  }

  app.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    e.preventDefault();
    if (UI.busy) return;
    var a = b.getAttribute('data-act');
    if (b.tagName === 'BUTTON') UI.btn = b;

    if (a === 'show-receipt') { TM.showReceipt(mealId); return; }

    if (a === 'checkin') {
      var sel = document.getElementById('pick');
      var name = sel ? sel.value : '';
      if (!name) { TM.toast('내 이름을 골라주세요.', true); return; }
      act(TM.post('checkin', { mealId: mealId, name: name }), '체크인 완료!').then(function () {
        if (S.meal && myNameIn(S.meal, name)) { S.me = name; TM.store.set('name', name); render(); }
      });
    } else if (a === 'approve') {
      act(TM.post('respond', { mealId: mealId, name: S.me, decision: 'approve' }), '확인했어요.');
    } else if (a === 'dispute-open') {
      UI.disputeOpen = true; render();
    } else if (a === 'dispute-cancel') {
      UI.disputeOpen = false; UI.reason = ''; render();
    } else if (a === 'dispute-send') {
      var reason = (UI.reason || '').trim();
      if (!reason) { TM.toast('이의 내용을 한 줄 적어주세요.', true); return; }
      act(TM.post('respond', { mealId: mealId, name: S.me, decision: 'dispute', reason: reason }), '이의를 보냈어요.').then(function () {
        UI.disputeOpen = false; UI.reason = ''; render();
      });
    } else if (a === 'iam') {
      var who = document.getElementById('who');
      if (!who || !who.value) { TM.toast('내 이름을 골라주세요.', true); return; }
      S.me = who.value; TM.store.set('name', S.me); render();
    } else if (a === 'notme') {
      if (TM.store.get('locked') === S.me) return; // 연락처 등록이 끝난 이름은 이 폰에서 바꿀 수 없어요
      S.me = ''; TM.store.del('name'); UI.pick = ''; render();
    }
  });

  function myNameIn(m, name) {
    return m.checkins.some(function (c) { return c.name === name; });
  }

  app.addEventListener('change', function (e) {
    if (e.target.id === 'pick') UI.pick = e.target.value;
  });
  app.addEventListener('input', function (e) {
    if (e.target.id === 'reason') UI.reason = e.target.value;
  });

  // 자동 확정까지 남은 시간 표시를 1분마다 갱신
  setInterval(function () {
    var el = document.getElementById('cd');
    if (el) el.textContent = TM.timeLeft(el.getAttribute('data-t'));
  }, 30000);

  function start() {
    app.innerHTML = '<div class="loading"><div class="spinner"></div>불러오는 중…</div>';
    if (!mealId) {
      app.innerHTML = '<div class="card center"><div class="banner warn">식사 QR을 통해 들어와 주세요.</div>' +
        '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a><a href="' + esc(TM.pageUrl('ledger.html')) + '">장부 보기</a></p></div>';
      return;
    }
    load().then(function () {
      TM.poll(function () { return final(S.meal) ? Promise.resolve() : load(); }, 5000);
    }).catch(showError);
  }

  start();
})();

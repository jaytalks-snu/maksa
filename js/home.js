/* 앱 홈의 "내 현황" 카드: 내 잔액과 충전이 필요한지 한눈에 보여줍니다. (이름은 이 폰에 기억된 것을 써요) */
(function (root) {
  'use strict';
  var TM = root.TM;
  var el = document.getElementById('mine');
  if (!el) return;
  var esc = TM.esc, won = TM.won;
  var S = { data: null, err: '', busy: false, email: '', phone: '', editing: false, sending: false, hist: false, histAll: false, histOpen: {}, histPeriod: 'all' };

  function pickCard(d) {
    var names = (d.members || []).slice().sort();
    if (!names.length) return '';
    return '<div class="card"><h2>내 현황</h2><p class="hint" style="margin:0 0 10px">내 이름을 고르면 내 잔액과 충전이 필요한지 바로 보여요. 이 폰에만 저장돼요.</p>' +
      '<select id="mine-pick"><option value="">이름 선택</option>' +
      names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('') + '</select>' +
      '<div class="btn-row"><button class="btn" data-act="pick">이 이름이 나예요</button></div></div>';
  }

  // 이메일·휴대폰 번호 등록 신청. 승인 전에는 저장되지 않고, 이미 등록된 사람은 바꿀 수 없어요.
  function isLocked(d, me) { return !!(me && d && d.contact && d.contact[me] === 'ok'); }

  function contactCard(d, me) {
    if (!d.contact) return ''; // 서버가 아직 새 버전이 아니면 이 기능은 숨겨요
    var st = d.contact[me] || '';
    if (st === 'ok') return '<div class="card"><p class="hint" style="margin:0">✓ 연락처(이메일·휴대폰)가 등록되어 있어요. 바꾸려면 관리자에게 말해주세요.</p></div>';
    if (st === 'pending' && !S.editing) {
      return '<div class="card"><h2>연락처 등록</h2><div class="banner ok" style="margin:0">신청했어요. 관리자가 확인해 승인하면 등록돼요.</div>' +
        '<p class="footer-links" style="margin:10px 0 0"><a href="#" data-act="recontact">다시 입력하기</a></p></div>';
    }
    return '<div class="card"><h2>연락처 등록</h2>' +
      '<p class="hint" style="margin:0 0 8px">이메일은 충전 안내 메일에, 휴대폰은 급할 때 전화 연락에만 쓰여요. 관리자만 볼 수 있어요. ' + (((d.settings || {}).contactAuto) ? '한 번 등록하면 직접 바꿀 수 없으니 정확히 입력해주세요.' : '관리자가 확인해 승인하면 등록돼요.') + '</p>' +
      '<label class="field" for="mine-email">이메일</label><input type="text" id="mine-email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="' + esc(S.email) + '">' +
      '<label class="field" for="mine-phone">휴대폰 번호</label><input type="tel" id="mine-phone" inputmode="tel" autocomplete="tel" placeholder="010-1234-5678" value="' + esc(S.phone) + '">' +
      '<div class="btn-row"><button class="btn" data-act="req-contact">등록 신청</button></div></div>';
  }


  // ───────── 내 거래내역: 내 충전과 내가 참석한 식사만 시간순으로, 그때그때의 잔액과 함께 보여줘요 ─────────
  function ts(str, fallbackDate) {
    var t = Date.parse(str || '');
    if (!isFinite(t)) t = Date.parse((fallbackDate || '1970-01-01') + 'T00:00:00+09:00');
    return isFinite(t) ? t : 0;
  }

  function buildHistory(d, me) {
    var ev = [];
    (d.topups || []).forEach(function (t) {
      if (t.name !== me) return;
      ev.push({ kind: 'topup', at: ts('', t.date), ord: 0, date: t.date, amt: Number(t.amount) || 0, memo: t.memo || '' });
    });
    var waiting = [];
    (d.meals || []).forEach(function (m) {
      var c = (m.checkins || []).filter(function (x) { return x.name === me && x.amount !== null && x.amount !== undefined; })[0];
      if (!c) return;
      if (m.status === 'confirmed') {
        ev.push({ kind: 'meal', at: ts(m.confirmedAt || m.closedAt, m.date), ord: 1, date: m.date, amt: -(Number(c.amount) || 0),
          place: m.place || '', total: m.total, count: m.count, treat: m.treat, id: m.id, m: m });
      } else if (m.status === 'closed' || m.status === 'disputed') {
        waiting.push({ date: m.date, place: m.place || '', amt: Number(c.amount) || 0, id: m.id });
      }
    });
    ev.sort(function (a, b) { return a.at - b.at || a.ord - b.ord; });
    var bal = 0, min = 0, topup = 0, used = 0;
    ev.forEach(function (e) {
      bal += e.amt; e.bal = bal;
      if (bal < min) min = bal;
      if (e.kind === 'topup') topup += e.amt; else used += -e.amt;
    });
    return { rows: ev.slice().reverse(), waiting: waiting, topup: topup, used: used, bal: bal, min: min };
  }


  // 쏜 사람 표시: 내 몫이 왜 줄었는지/내가 쐈는지 알려줘요
  function treatTag(m, me) {
    if (!(Number(m.treat) > 0)) return '';
    if (m.treatFrom === 'balance') return '🎁 모임통장 잔액으로 ' + won(m.treat) + ' 쏨 (참석자 몫에 포함)';
    if (m.treater === me) return '🎁 내가 ' + won(m.treat) + ' 쐈어요 (본인 카드로 낸 금액, 내 잔액에서는 빠지지 않아요)';
    if (m.treater) return '🎁 ' + esc(m.treater) + '님이 ' + won(m.treat) + ' 쏴서 내 몫이 줄었어요';
    return '🎁 ' + won(m.treat) + ' 쏨';
  }

  // 식사를 눌렀을 때: 같이 낸 사람과 각자 몫, 영수증
  function mealDetail(m, me) {
    var cks = (m.checkins || []).filter(function (c) { return c.amount !== null && c.amount !== undefined; });
    var sum = cks.reduce(function (t, c) { return t + (Number(c.amount) || 0); }, 0);
    var h = '<div style="margin:8px 0 2px;padding:8px 10px;border-radius:10px;background:var(--bg-soft,rgba(128,128,128,.08))">' +
      '<div class="hint" style="margin:0 0 6px">같이 낸 사람 ' + cks.length + '명 · 나눈 금액 ' + won(sum) + (m.treat > 0 ? ' (총 ' + won(m.total) + ' 중 ' + won(m.treat) + ' 쏨)' : '') + '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:4px 12px">' +
      cks.map(function (c) { return '<span' + (c.name === me ? ' style="font-weight:700"' : '') + '>' + esc(c.name) + ' ' + won(c.amount) + '</span>'; }).join('') + '</div>';
    if (m.hasReceipt) h += '<div class="btn-row" style="margin-top:8px"><button class="btn ghost sm" data-act="hist-receipt" data-id="' + esc(m.id) + '">영수증 보기</button></div>';
    return h + '</div>';
  }

  // 기간별 요약: 내 것만 보여요 (이번 달 / 올해 / 전체)
  function periodBox(rows, d) {
    var now = String(d.serverNow || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    var key = S.histPeriod === 'month' ? now.slice(0, 7) : S.histPeriod === 'year' ? now.slice(0, 4) : '';
    var sel = rows.filter(function (e) { return !key || String(e.date || '').indexOf(key) === 0; });
    var meals = sel.filter(function (e) { return e.kind === 'meal'; });
    var used = meals.reduce(function (t, e) { return t - e.amt; }, 0);
    var top = sel.filter(function (e) { return e.kind === 'topup'; }).reduce(function (t, e) { return t + e.amt; }, 0);
    var btn = function (k, label) { return '<button class="btn ' + (S.histPeriod === k ? '' : 'ghost ') + 'sm" data-act="hist-period" data-p="' + k + '">' + label + '</button>'; };
    return '<div style="margin:0 0 10px"><div class="btn-row" style="margin:0 0 6px">' + btn('month', '이번 달') + btn('year', '올해') + btn('all', '전체') + '</div>' +
      '<p class="hint" style="margin:0">참석 ' + meals.length + '번 · 식사비 ' + won(used) + (meals.length ? ' (한 번에 평균 ' + won(Math.round(used / meals.length)) + ')' : '') + ' · 충전 ' + won(top) + '</p></div>';
  }

  function histCard(d, me) {
    var b = (d.balances || {})[me] || { balance: 0 };
    var h = '<div class="card"><h2>내 거래내역</h2>';
    if (!S.hist) {
      return h + '<p class="hint" style="margin:0 0 8px">내 충전과, 내가 참석해서 내 몫이 차감된 식사만 보여요. 다른 사람의 식사 때문에 내 잔액이 줄지 않았는지 직접 확인해 보세요.</p>' +
        '<div class="btn-row"><button class="btn ghost" data-act="hist-open">내 거래내역 보기</button></div></div>';
    }
    var H = buildHistory(d, me);
    var okSum = H.topup - H.used === Number(b.balance || 0);
    h += '<div class="banner ' + (okSum ? 'ok' : 'warn') + '" style="margin:0 0 8px">' +
      '충전 합계 ' + won(H.topup) + ' − 식사 합계 ' + won(H.used) + ' = <b>' + won(H.topup - H.used) + '</b>' +
      (okSum ? ' (내 잔액과 같아요 ✓)' : ' · 내 잔액 ' + won(b.balance) + '과 달라요. 관리자에게 알려주세요.') + '</div>';
    h += '<p class="hint" style="margin:0 0 8px">' + (H.min < 0
      ? '마이너스였던 적이 있어요 (가장 낮았을 때 ' + won(H.min) + ').'
      : '한 번도 마이너스가 된 적이 없어요. 내 충전금은 내가 참석한 식사에만 쓰였어요.') + '</p>';
    if (H.waiting.length) {
      h += '<p class="hint" style="margin:0 0 6px">승인·확정을 기다리는 식사 ' + H.waiting.map(function (w) {
        return esc(TM.fmtDate(w.date)) + (w.place ? ' ' + esc(w.place) : '') + ' ' + won(w.amt);
      }).join(', ') + ' (확정되면 아래에 들어가요)</p>';
    }
    if (!H.rows.length) return h + '<p class="hint" style="margin:0">아직 기록이 없어요.</p>' + histClose() + '</div>';
    h += periodBox(H.rows, d);
    var rows = S.histAll ? H.rows : H.rows.slice(0, 30);
    h += '<ul class="list">' + rows.map(function (e) {
      var title, sub, open = false, tag = '', extra = '';
      if (e.kind === 'topup') {
        title = e.amt >= 0 ? '충전' : '환급';
        sub = esc(TM.fmtDate(e.date)) + (e.memo ? ' · ' + esc(e.memo) : '');
      } else {
        var m = e.m;
        open = !!S.histOpen[e.id];
        title = '식사' + (e.place ? ' · ' + esc(e.place) : '') + ' <span class="hint" style="margin:0;font-weight:400">' + (open ? '▲' : '▼ 자세히') + '</span>';
        sub = esc(TM.fmtDate(e.date)) + ' · 총 ' + won(e.total) + ' · ' + e.count + '명';
        tag = treatTag(m, me);
        if (open) extra = mealDetail(m, me);
      }
      var li = '<li style="display:block"' + (e.kind === 'meal' ? ' data-act="hist-meal" data-id="' + esc(e.id) + '" role="button" tabindex="0"' : '') + '>' +
        '<div class="stat-line" style="align-items:flex-start"><div class="who">' + title + '<div class="hint" style="margin:0;font-weight:400">' + sub + '</div></div>' +
        '<div class="right"><span class="amt" style="' + (e.amt < 0 ? '' : 'color:var(--ok)') + '">' + (e.amt >= 0 ? '+' : '−') + won(Math.abs(e.amt)) + '</span>' +
        '<div class="hint" style="margin:0;text-align:right">잔액 ' + won(e.bal) + '</div></div></div>' + (tag ? '<div class="hint" style="margin:4px 0 0">' + tag + '</div>' : '') + extra + '</li>';
      return li;
    }).join('') + '</ul>';
    if (H.rows.length > 30 && !S.histAll) h += '<div class="btn-row"><button class="btn ghost" data-act="hist-all">전체 보기 (' + H.rows.length + '건)</button></div>';
    return h + histClose() + '</div>';
  }
  function histClose() { return '<p class="footer-links" style="margin:10px 0 0"><a href="#" data-act="hist-close">접기</a></p>'; }

  function meCard(d, me) {
    var st = d.settings || {};
    var b = (d.balances || {})[me] || { balance: 0, projected: 0, pending: 0 };
    var proj = TM.proj(b);
    var low = TM.isLow(proj, st);
    var left = TM.mealsLeft(proj, st);
    // 내가 승인해야 하는 식사가 있으면 가장 먼저 알려줘요. (총무가 대신 체크인한 경우에도 여기서 바로 승인하러 갈 수 있어요)
    var todo = (d.meals || []).filter(function (m) {
      return m.status === 'closed' && (m.checkins || []).some(function (c) { return c.name === me && c.approval === 'pending'; });
    });
    var h = '';
    if (todo.length) {
      h += '<div class="card"><div class="banner warn" style="margin:0"><b>승인할 식사가 ' + todo.length + '건 있어요</b><ul class="list" style="margin:8px 0 0">' +
        todo.map(function (m) {
          var c = m.checkins.filter(function (x) { return x.name === me; })[0];
          return '<li><div class="who">' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') +
            '<div class="hint" style="margin:0;font-weight:400">내가 낼 금액 ' + won(c.amount) + (c.by === '총무' ? ' · 총무가 대신 체크인' : '') + '</div></div>' +
            '<div class="right"><a class="btn sm" style="text-decoration:none" href="' + esc(TM.pageUrl('checkin.html', 'm=' + encodeURIComponent(m.id))) + '">확인하고 승인</a></div></li>';
        }).join('') + '</ul></div></div>';
    }
    h += '<div class="card"><h2>내 현황 <span class="count">' + esc(me) + '</span></h2>';
    h += '<div class="stat-line"><div class="who" style="font-weight:700">모임통장 내 잔액</div>' +
      '<div class="right"><span class="amt"' + (b.balance < 0 ? ' style="color:var(--bad)"' : '') + '>' + won(b.balance) + '</span></div></div>';
    if (b.pending) {
      h += '<div class="stat-line"><span class="meta">승인 대기 ' + won(b.pending) + ' → 확정되면 예상 잔액 ' + won(proj) + '</span></div>';
    }
    if (low) {
      h += '<div class="banner bad" style="margin:10px 0 0">' + (proj < 0 ? '⚠ 잔액이 마이너스예요. ' : '잔액이 얼마 안 남았어요' + (left !== null ? ' (식사 약 ' + left + '번 분)' : '') + '. ') +
        '<b>' + won(st.topup || 50000) + '</b>을 모임통장에 충전해 주세요.' + (st.note ? '<br>' + esc(st.note) : '') + '</div>';
      var neg = TM.negText(b, st);
      if (neg) h += '<p class="hint" style="margin:6px 0 0">마이너스 ' + esc(neg) + '</p>';
    } else {
      h += '<div class="banner ok" style="margin:10px 0 0">충전은 아직 필요 없어요' + (left !== null ? ' (식사 약 ' + left + '번 분)' : '') + '.</div>';
    }
    // 내가 먼저 낸(대납) 식사가 아직 정산 전이면 알려줘요
    var due = (d.meals || []).filter(function (m) { return m.payer === me && !m.payerDone && (m.status === 'closed' || m.status === 'confirmed' || m.status === 'disputed'); });
    if (due.length) {
      h += '<div class="banner ok" style="margin:10px 0 0">내가 본인 카드로 먼저 낸 식사 ' + due.length + '건, 모임통장에서 <b>' + won(due.reduce(function (t, m) { return t + m.payerAmt; }, 0)) + '</b>을 돌려받을 예정이에요.</div>';
    }
    // 연락처 등록이 끝난 이름은 이 폰에서 다른 이름으로 바꿀 수 없어요. (이름을 잘못 골랐다면 관리자에게)
    if (isLocked(d, me)) {
      TM.store.set('locked', me);
      h += '<p class="hint" style="margin:10px 0 0">이름이 잘못 선택됐다면 관리자에게 말해주세요.</p></div>';
    } else {
      if (TM.store.get('locked') === me) TM.store.del('locked');
      h += '<p class="footer-links" style="margin:10px 0 0"><a href="#" data-act="notme">내 이름이 아닌가요?</a></p></div>';
    }
    return h;
  }

  function render() {
    var d = S.data;
    if (!d) {
      el.innerHTML = S.err
        ? '<div class="card"><h2>내 현황</h2><p class="hint" style="margin:0">' + esc(S.err) + '</p></div>'
        : '<div class="card"><h2>내 현황</h2><div class="loading" style="padding:8px 0"><div class="spinner"></div>불러오는 중…</div></div>';
      return;
    }
    var me = TM.store.get('name');
    if (!me || (d.members || []).indexOf(me) < 0) { el.innerHTML = pickCard(d); return; }
    el.innerHTML = meCard(d, me) + histCard(d, me) + contactCard(d, me);
  }

  function load() {
    if (S.busy) return Promise.resolve();
    S.busy = true;
    var p;
    try { p = TM.get('ledger'); } catch (e) { p = Promise.reject(e); }
    return p.then(function (d) { S.data = d; S.err = ''; })
      .catch(function (e) { if (!S.data) S.err = e.message || '불러오지 못했어요.'; })
      .then(function () {
        S.busy = false;
        var ae = document.activeElement;
        if (ae && el.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return; // 입력 중이면 화면을 새로 그리지 않아요
        render();
      });
  }

  el.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    e.preventDefault();
    var act = b.getAttribute('data-act');
    if (act === 'pick') {
      var v = (document.getElementById('mine-pick') || {}).value;
      if (!v) { TM.toast('이름을 골라주세요.', true); return; }
      if (!confirm(v + '님이 맞나요?')) return; // 다른 사람 이름을 잘못 누르는 실수를 막아요
      TM.store.set('name', v);
      render();
    } else if (act === 'hist-open') { S.hist = true; render();
    } else if (act === 'hist-close') { S.hist = false; S.histAll = false; render();
    } else if (act === 'hist-all') { S.histAll = true; render();
    } else if (act === 'hist-meal') { var hid = b.getAttribute('data-id'); S.histOpen[hid] = !S.histOpen[hid]; render();
    } else if (act === 'hist-period') { S.histPeriod = b.getAttribute('data-p'); render();
    } else if (act === 'hist-receipt') { e.stopPropagation(); TM.showReceipt(b.getAttribute('data-id'));
    } else if (act === 'notme') {
      var cur = TM.store.get('name');
      if (S.data && isLocked(S.data, cur)) return; // 등록된 이름은 이 폰에서 바꿀 수 없어요
      TM.store.del('name'); TM.store.del('locked'); S.hist = false; S.histAll = false; S.histOpen = {};
      S.email = ''; S.phone = ''; S.editing = false;
      render();
    } else if (act === 'recontact') {
      S.editing = true;
      render();
    } else if (act === 'req-contact') {
      var me = TM.store.get('name');
      if (!me || S.sending) return;
      S.sending = true;
      TM.post('requestContact', { name: me, email: S.email, phone: S.phone }).then(function (r) {
        var done = r && r.contact === 'ok';
        TM.toast(done ? '등록했어요.' : '신청했어요. 관리자가 승인하면 등록돼요.');
        S.editing = false; S.email = ''; S.phone = '';
        S.data.contact = S.data.contact || {};
        S.data.contact[me] = done ? 'ok' : 'pending';
        render();
      }).catch(function (err) { TM.toast(err.message, true); }).finally(function () { S.sending = false; });
    }
  });

  el.addEventListener('input', function (e) {
    if (e.target.id === 'mine-email') S.email = e.target.value;
    else if (e.target.id === 'mine-phone') S.phone = e.target.value;
  });

  render();
  load();
  TM.poll(load, 60000);
})(typeof window !== 'undefined' ? window : globalThis);

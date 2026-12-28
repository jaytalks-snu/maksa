/* 앱 홈의 "내 현황" 카드: 내 잔액과 충전이 필요한지 한눈에 보여줍니다. (이름은 이 폰에 기억된 것을 써요) */
(function (root) {
  'use strict';
  var TM = root.TM;
  var el = document.getElementById('mine');
  if (!el) return;
  var esc = TM.esc, won = TM.won;
  var S = { gateName: '', gateNew: false, gateNewName: '', data: null, err: '', busy: false, email: '', phone: '', editing: false, sending: false, hist: false, histAll: false, histOpen: {}, histPeriod: 'all', donAmt: '', donThanks: '', donReason: '', donKind: '', donScore: '', donOpen: false, donReq: null, tpAmt: null, tpOpen: false, orgOpen: false, tpReq: null };

  // 처음 열었을 때(이 폰에 이름이 없을 때) 보이는 가입 화면: 이름을 고르고 연락처를 등록하면 앱이 열려요.
  // 이미 가입된 이름은 연락처를 바꾸지 않고 "이 이름이 나예요"로 이어서 쓸 수 있어요. (새 폰·홈 화면 앱·카톡 브라우저에서 다시 열 때)
  function gateCard(d) {
    var names = (d.members || []).slice().sort();
    var invited = (d.invited || []).slice().sort();
    var sel = S.gateName && (names.indexOf(S.gateName) >= 0 || invited.indexOf(S.gateName) >= 0) ? S.gateName : '';
    var opt = function (n) { return '<option value="' + esc(n) + '"' + (n === sel ? ' selected' : '') + '>' + esc(n) + '</option>'; };
    var h = '<div class="card"><h2>처음 오셨나요?</h2><p class="hint" style="margin:0 0 10px">이름을 고르고 가입하면 내 잔액과 식사 내역을 볼 수 있어요. 한 번 가입하면 이 폰에서는 다음부터 바로 열려요.</p>' +
      '<label class="field" for="gate-name">내 이름</label><select id="gate-name"><option value="">이름 선택</option>' +
      (invited.length
        ? (names.length ? '<optgroup label="참여 중">' + names.map(opt).join('') + '</optgroup>' : '') + '<optgroup label="아직 참여 전">' + invited.map(opt).join('') + '</optgroup>'
        : names.map(opt).join('')) + '</select>' +
      '<p class="footer-links" style="margin:8px 0 0"><a href="#" data-act="gate-new">내 이름이 목록에 없어요</a></p>';
    if (S.gateNew) {
      return h + '<div style="margin-top:10px"><label class="field" for="gate-newname">내 이름 (실명)</label><input type="text" id="gate-newname" maxlength="20" placeholder="예) 홍길동" value="' + esc(S.gateNewName) + '">' +
        '<div class="btn-row"><button class="btn ball" data-act="gate-participate">점심 모임에 참여할게요</button></div>' +
        '<p class="hint" style="margin:6px 0 0">아주 가끔 나오셔도 괜찮아요. 충전은 식사에 함께하실 때 하시면 됩니다.</p></div></div>';
    }
    if (!sel) return h + '</div>';
    if (invited.indexOf(sel) >= 0) {
      return h + '<div style="margin-top:10px"><div class="btn-row"><button class="btn ball" data-act="gate-participate">점심 모임에 참여할게요</button></div>' +
        '<p class="hint" style="margin:6px 0 0">아주 가끔 나오셔도 괜찮아요. 충전은 식사에 함께하실 때 하시면 됩니다. 내 이름이 아니라면 누르지 말고 위에서 다시 골라 주세요.</p></div></div>';
    }
    var cs = d.contact ? (d.contact[sel] || '') : null; // null: 서버가 아직 연락처 기능이 없는 옛 버전
    if (cs === '') {
      var auto = (d.settings || {}).contactAuto;
      h += '<p class="hint" style="margin:12px 0 8px">이메일은 충전 안내와 식사 요약 메일에, 휴대폰은 급할 때 전화 연락에만 쓰여요. 관리자만 볼 수 있어요. ' +
        (auto ? '가입하면 바로 등록돼요.' : '관리자가 확인해 승인하면 등록돼요.') + ' 한 번 등록하면 직접 바꿀 수 없어요.</p>' +
        '<label class="field" for="mine-email">이메일</label><input type="text" id="mine-email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="' + esc(S.email) + '">' +
        '<label class="field" for="mine-phone">휴대폰 번호</label><input type="tel" id="mine-phone" inputmode="tel" autocomplete="tel" placeholder="010-1234-5678" value="' + esc(S.phone) + '">' +
        '<div class="btn-row"><button class="btn ball" data-act="gate-join">가입하고 시작하기</button></div>' +
        '<p class="hint" style="margin:8px 0 0">관리자가 급할 때 문자나 전화로 연락할 수 있도록 이메일과 휴대폰 번호는 꼭 필요해요.</p>';
    } else {
      h += '<div class="banner ' + (cs === 'ok' ? 'ok' : 'warn') + '" style="margin:12px 0 0">' +
        (cs === 'pending' ? '가입 신청이 승인을 기다리고 있어요. ' : cs === 'ok' ? '이미 가입된 이름이에요. ' : '') +
        '이 폰에서 이어서 쓰려면 아래를 눌러 주세요. 내 이름이 아니라면 누르지 말고 관리자에게 말해주세요.</div>' +
        '<div class="btn-row"><button class="btn ball" data-act="gate-enter">이 이름이 나예요</button></div>';
    }
    return h + '</div>';
  }

  // 이메일·휴대폰 번호 등록 신청. 승인 전에는 저장되지 않고, 이미 등록된 사람은 바꿀 수 없어요.
  function isLocked(d, me) { return !!(me && d && d.contact && d.contact[me] === 'ok'); }

  function contactCard(d, me) {
    if (!d.contact) return ''; // 서버가 아직 새 버전이 아니면 이 기능은 숨겨요
    var st = d.contact[me] || '';
    if (st === 'ok') return ''; // 등록된 사람에게는 보이지 않아요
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
      ev.push({ kind: 'topup', fund: t.kind === '후원', at: ts('', t.date), ord: 0, date: t.date, amt: Number(t.amount) || 0, memo: t.memo || '' });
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
    var bal = 0, min = 0, topup = 0, used = 0, fundIn = 0;
    ev.forEach(function (e) {
      bal += e.amt; e.bal = bal;
      if (bal < min) min = bal;
      if (e.kind === 'topup') { topup += e.amt; if (e.fund) fundIn += e.amt; } else used += -e.amt;
    });
    return { rows: ev.slice().reverse(), waiting: waiting, topup: topup, fundIn: fundIn, used: used, bal: bal, min: min };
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

  // 쏜 금액·후원금 덕분에 내 몫이 얼마나 줄었는지(식사마다 (쏜 금액 + 후원금 사용) ÷ 같이 낸 사람 수), 그리고 내가 베푼 금액
  function benefitOf(mealRows, d, key, inKey, fundTop) {
    var r = { treat: 0, fund: 0, gaveTreat: 0, gaveDon: 0 }, me = TM.store.get('name');
    mealRows.forEach(function (e) {
      var m = e.m || {}, n = (m.checkins || []).filter(function (c) { return c.amount !== null && c.amount !== undefined; }).length;
      if (!n) return;
      r.treat += (Number(m.treat) || 0) / n;
    });
    r.treat = Math.round(r.treat); r.fund = Math.round(Number(fundTop) || 0); // 후원금 덕분에 아낀 금액은 서버가 내 잔액에 넣은 후원금 입금액 그대로예요
    (d.meals || []).forEach(function (m) { if (m.status === 'confirmed' && m.treater === me && inKey(m.date)) r.gaveTreat += Number(m.treat) || 0; });
    (d.donations || []).forEach(function (x) { if (x.status === 'confirmed' && x.name === me && inKey(x.date)) r.gaveDon += Number(x.amount) || 0; });
    return r;
  }

  // 기간별 요약: 내 것만 보여요 (이번 달 / 올해 / 전체)
  function periodBox(rows, d) {
    var now = String(d.serverNow || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    var key = S.histPeriod === 'month' ? now.slice(0, 7) : S.histPeriod === 'year' ? now.slice(0, 4) : '';
    var sel = rows.filter(function (e) { return !key || String(e.date || '').indexOf(key) === 0; });
    var meals = sel.filter(function (e) { return e.kind === 'meal'; });
    var used = meals.reduce(function (t, e) { return t - e.amt; }, 0);
    var top = sel.filter(function (e) { return e.kind === 'topup' && !e.fund; }).reduce(function (t, e) { return t + e.amt; }, 0);
    var fundTop = sel.filter(function (e) { return e.kind === 'topup' && e.fund; }).reduce(function (t, e) { return t + e.amt; }, 0);
    var btn = function (k, label) { return '<button class="btn ' + (S.histPeriod === k ? '' : 'ghost ') + 'sm" data-act="hist-period" data-p="' + k + '">' + label + '</button>'; };
    var inKey = function (dt) { return !key || String(dt || '').indexOf(key) === 0; };
    var bn = benefitOf(meals, d, key, inKey, fundTop);
    var extra = '';
    if (bn.treat + bn.fund >= 1) {
      extra += '<p class="hint" style="margin:6px 0 0">🎁 받은 혜택 약 <b>' + won(bn.treat + bn.fund) + '</b> (' + [bn.treat >= 1 ? '쏜 덕분에 ' + won(bn.treat) : '', bn.fund >= 1 ? '후원금 덕분에 ' + won(bn.fund) : ''].filter(Boolean).join(' · ') + ')</p>';
    }
    if (bn.gaveTreat + bn.gaveDon > 0) {
      extra += '<p class="hint" style="margin:6px 0 0">🙏 내가 베푼 금액 <b>' + won(bn.gaveTreat + bn.gaveDon) + '</b> (' + [bn.gaveTreat ? '쏜 ' + won(bn.gaveTreat) : '', bn.gaveDon ? '후원 ' + won(bn.gaveDon) : ''].filter(Boolean).join(' · ') + ') · 고마워요!</p>';
    } else if (bn.treat + bn.fund >= 1) {
      extra += '<p class="hint" style="margin:6px 0 0"><a href="#" data-act="go" data-v="donate">고마운 마음은 후원하기에서 전할 수 있어요 ›</a></p>';
    }
    return '<div style="margin:0 0 10px"><div class="btn-row" style="margin:0 0 6px">' + btn('month', '이번 달') + btn('year', '올해') + btn('all', '전체') + '</div>' +
      '<p class="hint" style="margin:0">참석 ' + meals.length + '번 · 식사비 ' + won(used) + (meals.length ? ' (한 번에 평균 ' + won(Math.round(used / meals.length)) + ')' : '') + ' · 충전 ' + won(top) + (fundTop > 0 ? ' · 후원금 입금 ' + won(fundTop) : '') + '</p>' + extra + '</div>';
  }

  function histCard(d, me) {
    var b = (d.balances || {})[me] || { balance: 0 };
    var h = '<div class="hist-sep"><h3 class="sub-h">내 거래내역</h3>';
    if (!S.hist) {
      return h + '<p class="hint" style="margin:0 0 8px">내 충전과, 내가 참석해서 내 몫이 차감된 식사만 보여요. 다른 사람의 식사 때문에 내 잔액이 줄지 않았는지 직접 확인해 보세요.</p>' +
        '<div class="btn-row"><button class="btn ghost" data-act="hist-open">내 거래내역 보기</button></div></div>';
    }
    var H = buildHistory(d, me);
    var okSum = H.topup - H.used === Number(b.balance || 0);
    h += '<div class="banner ' + (okSum ? 'ok' : 'warn') + '" style="margin:0 0 8px">' +
      '충전 합계 ' + won(H.topup) + (H.fundIn > 0 ? '(후원금 ' + won(H.fundIn) + ' 포함)' : '') + ' − 식사 합계 ' + won(H.used) +
      (okSum ? ' · 내 잔액과 같아요 ✓' : ' = <b>' + won(H.topup - H.used) + '</b> · 내 잔액 ' + won(b.balance) + '과 달라요. 관리자에게 알려주세요.') + '</div>';
    h += '<p class="hint" style="margin:0 0 8px">' + (H.min < 0
      ? '마이너스였던 적이 있어요 (가장 낮았을 때 ' + won(H.min) + ').'
      : '한 번도 마이너스가 된 적이 없어요. 내 충전금은 내가 참석한 식사에만 쓰였어요.') + '</p>';
    if (H.waiting.length) {
      h += '<p class="hint" style="margin:0 0 6px">확정을 기다리는 식사 ' + H.waiting.map(function (w) {
        return esc(TM.fmtDate(w.date)) + (w.place ? ' ' + esc(w.place) : '') + ' ' + won(w.amt);
      }).join(', ') + ' (확정되면 아래에 들어가요)</p>';
    }
    if (!H.rows.length) return h + '<p class="hint" style="margin:0">아직 기록이 없어요.</p>' + histClose() + '</div>';
    h += periodBox(H.rows, d);
    var rows = S.histAll ? H.rows : H.rows.slice(0, 30);
    h += '<ul class="list">' + rows.map(function (e) {
      var title, sub, open = false, tag = '', extra = '';
      if (e.kind === 'topup') {
        title = e.fund ? '후원금 입금' : e.amt >= 0 ? '충전' : '환급';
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
  function histClose() { return ''; }

  // ───────── 공지 ─────────
  // 관리자·결제 담당이 올린 공지 한 건을 앱 홈 맨 위에 보여요. 표시 기간이 지나거나 내리면 서버가 알아서 빼요.
  function noticeCard(d) {
    var n = d.notice;
    if (!n || !n.text) return '';
    return '<div class="card notice"><div class="tx"><span class="ic" aria-hidden="true">' + (n.kind === '카드' ? '💳' : '📣') + '</span><b>' + esc(n.text) + '</b></div>' +
      '<div class="meta">' + esc(TM.fmtDate(String(n.postedAt).slice(0, 10))) + (n.by ? ' · ' + esc(n.by) : '') + '</div></div>';
  }

  // ───────── 훈훈한 소식 ─────────
  // 최근 2주 안에 누가 쐈거나 후원한 일을 한 줄씩 알려요(최대 3줄, 금액은 보여 주지 않아요). 소식마다 ×로 닫으면 이 폰에서는 다시 안 보여요.
  function newsHidden() { try { var a = JSON.parse(TM.store.get('newsHide') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function newsItems(d) {
    var t = new Date(); t.setDate(t.getDate() - 14);
    var p2 = function (x) { return String(x).padStart(2, '0'); };
    var cut = t.getFullYear() + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate());
    var hid = newsHidden(), out = [];
    (d.meals || []).forEach(function (m) {
      if (m.status !== 'confirmed' || !m.treater || !(m.treat > 0 || m.treatAll) || String(m.date) < cut) return;
      out.push({ id: 'm:' + m.id, date: String(m.date), at: String(m.confirmedAt || ''), icon: '🎉',
        text: esc(m.treater) + '님이 ' + esc(TM.fmtDate(m.date)) + (m.place ? ' ' + esc(m.place) : '') + ' 식사' + (m.treatAll ? '를' : '비 일부를') + ' 쐈어요' });
    });
    (d.donations || []).forEach(function (x) {
      if (x.status !== 'confirmed' || String(x.date) < cut) return;
      out.push({ id: 'd:' + x.id, date: String(x.date), at: String(x.confirmedAt || ''), icon: '💚',
        text: esc(x.name) + '님이 후원해 주셨어요' + (TM.donTail(x) ? ' · ' + esc(TM.donTail(x)) : '') });
    });
    return out.filter(function (i) { return hid.indexOf(i.id) < 0; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.at < b.at ? 1 : a.at > b.at ? -1 : 0; })
      .slice(0, 3);
  }
  function newsCard(d) {
    var list = newsItems(d);
    if (!list.length) return '';
    return '<div class="card news-card"><h2>훈훈한 소식</h2><ul class="list">' + list.map(function (i) {
      return '<li><span class="ic" aria-hidden="true">' + i.icon + '</span><span class="tx">' + i.text + '</span><button class="x" data-act="news-x" data-id="' + esc(i.id) + '" aria-label="이 소식 닫기">×</button></li>';
    }).join('') + '</ul></div>';
  }

  // 내가 확인해야 하는 식사가 있으면 가장 먼저 알려줘요. (홈과 개인정산 맨 위)
  function todoList(d, me) {
    return (d.meals || []).filter(function (m) {
      return m.status === 'closed' && (m.checkins || []).some(function (c) { return c.name === me && c.approval === 'pending'; });
    });
  }
  function todoBox(d, me) {
    var todo = todoList(d, me);
    if (!todo.length) return '';
    return '<div class="card"><div class="banner warn" style="margin:0"><b>확인할 식사가 ' + todo.length + '건 있어요</b> <span style="font-weight:400">(이의가 없으면 자동 확정)</span><ul class="list" style="margin:8px 0 0">' +
      todo.map(function (m) {
        var c = m.checkins.filter(function (x) { return x.name === me; })[0];
        return '<li><div class="who">' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') +
          '<div class="hint" style="margin:0;font-weight:400">내가 낼 금액 ' + won(c.amount) + (c.by === '총무' ? ' · 총무가 대신 체크인' : '') + '</div></div>' +
          '<div class="right"><a class="btn sm" style="text-decoration:none" href="' + esc(TM.pageUrl('checkin.html', 'm=' + encodeURIComponent(m.id))) + '">확인하기</a></div></li>';
      }).join('') + '</ul></div></div>';
  }
  function meCard(d, me, inner) {
    var st = d.settings || {};
    var b = (d.balances || {})[me] || { balance: 0, projected: 0, pending: 0 };
    var proj = TM.proj(b);
    var low = TM.lowFor(b, st);
    var left = TM.mealsLeft(proj, st);
    var h = todoBox(d, me);
    h += '<div class="card">';
    if (b.pending) {
      h += '<div class="stat-line" style="margin-top:0"><span class="meta">확정 대기 ' + won(b.pending) + ' → 확정되면 예상 잔액 ' + won(proj) + '</span></div>';
    }
    if (TM.isNew(b)) {
      h += '<p class="hint" style="margin:10px 0 0">아직 충전과 식사 기록이 없어요. 식사에 함께하실 때 아래에서 충전해 주세요.<br>식사가 끝나면 이 화면 맨 위에 \'확인할 식사\'가 떠요. 내 몫이 맞으면 따로 할 일이 없고, 이상하면 이의를 남기면 돼요.</p>';
    }
    if (low && (b.balance < 0 || proj < 0)) {
      h += '<div class="banner bad" style="margin:10px 0 0">' + (proj < 0 ? '⚠ 잔액이 마이너스예요. ' : '잔액이 얼마 안 남았어요' + (left !== null ? ' (식사 약 ' + left + '번 분)' : '') + '. ') +
        '<b>' + won(st.topup || 100000) + '</b>을 모임통장에 충전해 주세요.' + (st.note ? '<br>' + esc(st.note) : '') + '</div>';
      var neg = TM.negText(b, st);
      if (neg) h += '<p class="hint" style="margin:6px 0 0">마이너스 ' + esc(neg) + '</p>';
    }
    // 내가 먼저 낸(대납) 식사가 아직 정산 전이면 알려줘요
    var due = (d.meals || []).filter(function (m) { return m.payer === me && !m.payerDone && (m.status === 'closed' || m.status === 'confirmed' || m.status === 'disputed'); });
    if (due.length) {
      h += '<div class="banner ok" style="margin:10px 0 0">내가 본인 카드로 먼저 낸 식사 ' + due.length + '건, 모임통장에서 <b>' + won(due.reduce(function (t, m) { return t + m.payerAmt; }, 0)) + '</b>을 돌려받을 예정이에요.</div>';
    }
    return h + (inner || '') + '</div>';
  }
  // 내 현황 카드 맨 아래: 이름 바꾸기 안내
  function personalFooter(d, me) {
    var h = '';
    // 연락처 등록이 끝난 이름은 이 폰에서 다른 이름으로 바꿀 수 없어요. (이름을 잘못 골랐다면 관리자에게)
    if (isLocked(d, me)) {
      TM.store.set('locked', me); // 잠긴 사람에게는 이름 바꾸기 링크를 보이지 않아요
    } else {
      if (TM.store.get('locked') === me) TM.store.del('locked');
      h += '<p class="hint" style="margin:10px 0 0"><a href="#" data-act="notme">내 이름이 아닌가요?</a></p>';
    }
    return h;
  }

  // ───────── 송금 뒤 "확인해 주세요" 메시지: 결제 담당·관리자에게 바로 보내요 ─────────
  function askText(kind, who, amount, reason) {
    return '[' + (S.data && S.data.group || '막사정산') + '] ' + who + '님이 모임통장에 ' + won(amount) + '을 송금했어요. (' + kind + (reason ? ' · ' + reason : '') + ') 입금 확인 부탁드려요.\n총무 페이지 → 입금 확인에서 눌러 주시면 돼요 👉 ' + TM.pageUrl('organizer.html');
  }
  function pendingItems(d, me) {
    var a = (d.topupReqs || []).filter(function (x) { return x.name === me; }).map(function (x) { return { id: x.id, kind: '충전', amount: x.amount, reason: '' }; });
    var b = (d.donations || []).filter(function (x) { return x.name === me && x.status === 'pending'; }).map(function (x) { return { id: x.id, kind: '후원', amount: x.amount, reason: x.reason || '' }; });
    return a.concat(b);
  }
  // 입금 확인을 기다리는 내 신청과, 확인을 부탁하는 버튼들
  function pendingBox(d, me, kind) {
    var list = pendingItems(d, me).filter(function (x) { return x.kind === kind; });
    if (!list.length) return '';
    var contacts = (d.settings || {}).askContacts || [];
    return list.map(function (x) {
      return '<div class="banner ok" style="margin:0 0 8px"><b>' + esc(kind) + ' ' + won(x.amount) + '</b> · 입금 확인을 기다리고 있어요<br><small>결제 담당이 토스에서 확인하면 ' + (kind === '충전' ? '잔액에 반영돼요' : '후원 내역에 공개돼요') + '. 바로 알려 주면 더 빨라요.</small>' +
        '<div class="btn-row" style="margin:8px 0 0"><button class="btn sm" data-act="ask-share" data-id="' + esc(x.id) + '">송금했어요, 확인해 주세요 (카톡 등)</button>' +
        contacts.map(function (c, i) { return '<button class="btn ghost sm" data-act="ask-sms" data-id="' + esc(x.id) + '" data-i="' + i + '">문자 · ' + esc(c.name) + '</button>'; }).join('') + '</div></div>';
    }).join('');
  }

  // ───────── 충전하기: 모임통장으로 보낸 뒤 기록하면, 결제 담당이 입금을 확인해 충전을 기록해요 ─────────
  // ───────── 총무 입구: 내 현황 바로 아래. 평소엔 작은 버튼, 내가 맡은 마감 전 식사가 있으면 눈에 띄는 카드 ─────────
  function dayDiff(date) {
    var t = Date.parse((date || '') + 'T00:00:00+09:00');
    if (!isFinite(t)) return 0;
    return Math.max(0, Math.floor((Date.now() - t) / 86400000));
  }
  // 계좌 정보를 맨 위 큰 칸으로: 은행 · 계좌번호 · 예금주. 칸을 누르면 송금 방법이 펼쳐져요.
  function acctBox(st, kind) {
    var info = String(st.donateInfo || '').trim();
    if (!info) return '';
    var num = (info.match(/\d{2,6}-\d{2,6}-\d{2,8}(-\d+)?/) || [''])[0];
    if (!num) return '<div class="acct-box"><div class="acct-holder">' + esc(info).replace(/\n/g, '<br>') + '</div></div>';
    var holder = (info.split(/예금주\s*:?\s*/)[1] || '').split('\n')[0].trim();
    if ((holder.match(/\)/g) || []).length > (holder.match(/\(/g) || []).length) holder = holder.replace(/\)\s*$/, '');
    return '<details class="acct-det" id="acct-box"' + (S.acctOpen ? ' open' : '') + '><summary class="acct-bar">🏦 모임통장 계좌 보기 <span class="car">' + (S.acctOpen ? '▴' : '▾') + '</span></summary>' +
      '<div class="acct-box"><div class="acct-bank">' + esc(donBank(st)) + '</div><div class="acct-num">' + esc(num) + '</div>' + (holder ? '<div class="acct-holder">예금주 ' + esc(holder) + '</div>' : '') + '</div>' +
      '<div class="acct-more"><p class="hint" style="margin:0">' + SEND_HELP + (st.donateInfo ? '<br>' + esc(st.donateInfo).replace(/\n/g, '<br>') : '') + '</p></div></details>';
  }
  var SEND_HELP = '토스는 받는 계좌와 금액이 채워진 채로 열려요. 확인하고 직접 보내세요(안 채워지면 복사된 계좌를 붙여 넣으세요). 카카오페이는 계좌번호가 복사되고 앱으로 이동해요. 다른 은행 앱을 쓰시면 "계좌 복사"를 누르고 그 앱에서 붙여 넣으세요. 카카오페이에서 "연결할 수 없는 화면" 안내가 뜨면 확인을 누르고 송금 → 계좌송금에 붙여 넣으세요.';
  function sendButtons(kind) {
    var g = function (app, label, cls) { return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '" data-act="don-go" data-kind="' + kind + '" data-app="' + app + '">' + label + '</button>'; };
    return '<div class="hc-btns send-btns" style="margin-top:6px">' + g('toss', '토스', '') + g('kakao', '카카오페이', 'ghost') + g('copy', '계좌 복사', 'ghost') + '</div>' +
      '<p class="hint" style="margin:6px 0 0">토스는 바로 송금 화면으로 가요. 카카오페이는 계좌가 복사된 채 앱이 열려요. 다른 은행은 "계좌 복사" 후 그 앱에 붙여 넣으세요.</p>';
  }
  function topupCard(d, me) {
    var st = d.settings || {};
    var amt = S.tpAmt === null ? String(st.topup || 100000) : S.tpAmt;
    var b0 = (d.balances || {})[me] || { balance: 0, projected: 0, pending: 0 };
    var low = TM.lowFor(b0, st), fresh = TM.isNew(b0);
    return '<div class="card">' +
      '<p class="hint" style="margin:0 0 8px">' + (fresh ? '아직 충전이 없어요. ' : low ? '잔액이 얼마 안 남았어요. ' : '잔액은 충분해요. 미리 충전하고 싶을 때만 보내세요. ') + (fresh || low ? '한 번에 ' + won(st.topup || 100000) + ' 정도를 권해요.' : '') + '</p>' +
      pendingBox(d, me, '충전') + acctBox(st, '충전') +
      '<div id="tp-box"><label class="field" for="tp-amount">충전 금액 (원)</label><input type="tel" id="tp-amount" inputmode="numeric" value="' + esc(amt) + '">' +
      '<div class="btn-row" style="margin:6px 0 0"><button class="btn sm ghost" data-act="tp-add" data-v="100000">+10만 원</button><button class="btn sm ghost" data-act="tp-add" data-v="50000">+5만 원</button><button class="btn sm ghost" data-act="tp-clear">지우기</button></div>' +
      sendButtons('충전') +
      '<p class="hint" style="margin:6px 0 0">보내고 돌아오면 "네, 보냈어요" 한 번이면 충전 신청이 기록돼요.</p>' +
      '<p class="footer-links" style="margin:8px 0 0"><a href="#" data-act="topup-req">이미 보냈어요 · 확인 요청</a></p></div></div>';
  }

  // ───────── 후원: 모임통장으로 보낸 뒤 기록하면, 결제 담당이 입금을 확인한 뒤에 공개돼요 ─────────
  var DON_KINDS = [['win', '오늘 잘침'], ['partner', '파트너 최고'], ['thanks', '감사']];
  function donPack() {
    var head = S.donKind === 'win' ? '오늘 잘침' + (S.donScore.trim() ? ' (' + S.donScore.trim() + ')' : '') : S.donKind === 'partner' ? '내 파트너 최고' : S.donKind === 'thanks' ? '감사' : '';
    var txt = S.donReason.trim();
    return { reason: (head && txt ? head + ' · ' + txt : head || txt).slice(0, 100), thanks: S.donKind === 'partner' || S.donKind === 'thanks' ? S.donThanks : '' };
  }
  function donReset() { S.donAmt = ''; S.donReason = ''; S.donThanks = ''; S.donKind = ''; S.donScore = ''; }
  function donAccount(st) { var m = String(st.donateInfo || '').match(/\d{2,6}-\d{2,6}-\d{2,8}(-\d+)?/); return m ? m[0].replace(/-/g, '') : ''; }
  function donBank(st) { var m = String(st.donateInfo || '').match(/([가-힣A-Za-z]+)\s*\d{2,6}-\d{2,6}-\d{2,8}/); return m ? m[1] : '토스뱅크'; }
  function donDraft() { try { var j = JSON.parse(TM.store.get('donDraft') || 'null'); if (j && j.at && Date.now() - j.at < 6 * 3600 * 1000) return j; } catch (e) { /* 임시 기록이 깨졌으면 무시 */ } return null; }
  function setDraft(j) { if (j) TM.store.set('donDraft', JSON.stringify(j)); else TM.store.del('donDraft'); }
  function thanksText(x) { return esc(x.name) + '님'; }

  // 토스에 다녀온 뒤 한 번만 묻는 카드: 보냈다면 [네] 한 번으로 기록돼요
  function donPromptCard(d, me) {
    var j = donDraft();
    if (!j || !j.left) return '';
    return '<div class="card"><div class="banner ok" style="margin:0"><b>방금 ' + won(j.amount) + '을 ' + (j.kind === '충전' ? '충전' : '후원') + '으로 보내셨나요?</b>' +
      (TM.donTail(j) ? '<div class="hint" style="margin:4px 0 0">' + esc(TM.donTail(j)) + '</div>' : '') +
      '<div class="btn-row" style="margin:10px 0 0"><button class="btn" data-act="don-yes">네, 보냈어요</button><button class="btn ghost" data-act="don-no">아니요</button></div></div></div>';
  }

  // 최근 후원: 확인된 후원만, 모두에게 공개
  function recentDonCard(d) {
    var list = (d.donations || []).filter(function (x) { return x.status === 'confirmed'; }).slice(0, 5);
    if (!list.length) return '';
    return '<div class="card"><h2>최근 후원 <span class="count">고마워요</span></h2><ul class="list">' + list.map(function (x) {
      return '<li style="display:block"><div class="stat-line"><div class="who">' + thanksText(x) + '</div><div class="amt">' + won(x.amount) + '</div></div>' +
        '<div class="stat-line"><span class="meta">' + esc(TM.fmtDate(x.date)) + (TM.donTail(x) ? ' · ' + esc(TM.donTail(x)) : '') + '</span></div></li>';
    }).join('') + '</ul><p class="footer-links" style="margin:8px 0 0"><a href="' + esc(TM.pageUrl('stats.html')) + '">전체 후원 내역 보기</a></p></div>';
  }

  function donateCard(d, me) {
    var st = d.settings || {}, fund = d.fund || { donated: 0, balance: 0 };
    var pend = pendingItems(d, me).some(function (x) { return x.kind === '후원'; });
    var h = '<div id="don-box"><div class="card">' +
      '<p class="hint" style="margin:0 0 8px">기분 좋을 때 가볍게 보태 주세요. 입금이 확인된 뒤 시작하는 식사부터 먼저 쓰여요.' + (fund.donated > 0 ? ' 지금 남은 후원금 <b>' + won(fund.balance) + '</b>.' : '') + '</p>';
    h += pendingBox(d, me, '후원') + acctBox(st, '후원');
    h += '<label class="field" for="don-amount">후원 금액 (원)</label><input type="tel" id="don-amount" inputmode="numeric" placeholder="버튼을 누르면 올라가요" value="' + esc(S.donAmt) + '">' +
      '<div class="btn-row" style="margin:6px 0 0"><button class="btn sm ghost" data-act="don-add" data-v="10000">+1만 원</button><button class="btn sm ghost" data-act="don-add" data-v="5000">+5천 원</button><button class="btn sm ghost" data-act="don-clear">지우기</button></div>' +
      '<label class="field">이유 (선택)</label><div class="btn-row" style="margin:0 0 6px;flex-wrap:nowrap">' + DON_KINDS.map(function (k) {
        return '<button class="btn sm ' + (S.donKind === k[0] ? '' : 'ghost') + '" data-act="don-kind" data-v="' + k[0] + '">' + esc(k[1]) + '</button>';
      }).join('') + '</div>' +
      (S.donKind === 'win' ? '<input type="text" id="don-score" maxlength="30" placeholder="오늘 성적 (선택) 예: 5승 1패" value="' + esc(S.donScore) + '" style="margin:0 0 6px">' : '') +
      (S.donKind === 'partner' || S.donKind === 'thanks'
        ? '<select id="don-thanks" style="margin:0 0 6px" aria-label="' + (S.donKind === 'partner' ? '파트너 선택' : '누구에게 감사하나요') + '"><option value="">' + (S.donKind === 'partner' ? '파트너 선택' : '모두에게') + '</option>' +
          (d.members || []).filter(function (n) { return n !== me; }).map(function (n) { return '<option value="' + esc(n) + '"' + (S.donThanks === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select>'
        : '') +
      '<input type="text" id="don-reason" maxlength="60" placeholder="직접 쓰기 (선택)" value="' + esc(S.donReason) + '">' +
      '<p class="hint" style="margin:4px 0 0">이름을 고르는 것은 마음을 남기는 것이고, 그 분께 돈이 가지는 않아요.</p>' +
      sendButtons('후원') +
      '<p class="hint" style="margin:6px 0 0">보내고 돌아오면 "네, 보냈어요" 한 번이면 기록돼요.</p>' +
      '<p class="footer-links" style="margin:8px 0 0"><a href="#" data-act="donate">이미 보냈어요 · 기록만 하기</a></p></div></div>';
    return h + recentDonCard(d);
  }

  // 가입(이름 선택)을 마치기 전에는 아래 카드들(총무·장부·통계)을 감춰요. 화면에서만 가리는 것이라 주소를 직접 여는 것까지 막지는 않아요.
  var restEl = document.getElementById('rest');
  function setRest(show) { if (restEl) restEl.hidden = !show; }
  if (restEl && !TM.store.get('name')) restEl.hidden = true;

  // ───────── 홈 화면에 앱으로 설치하도록 안내 ─────────
  var instEl = document.getElementById('install');
  var Inst = { evt: null, guide: false };
  function inStandalone() {
    try { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; } catch (e) { return false; }
  }
  function instHidden() {
    var t = parseInt(TM.store.get('installHide') || '0', 10);
    return isFinite(t) && t > 0 && Date.now() - t < 3 * 86400000; // 닫으면 3일 동안 안 보여요
  }
  // 아이폰: 그림으로 보는 4단계 안내. 공유 버튼 위치는 브라우저마다 달라서(사파리는 아래, 크롬은 주소창 왼쪽 끝) 화살표로 가리켜요.
  // 공유 창에는 '홈 화면에 추가'가 바로 안 보이고 '더 보기(⌄)'를 눌러야 나오는 폰이 많아서 그 단계도 넣었어요.
  var SHARE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#1b2a24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M7 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1"/></svg>';
  var MORE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#1b2a24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7.5 10l4.5 4.5 4.5-4.5"/></svg>';
  var ADD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#1b2a24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>';
  var DOTS_SVG = '<svg viewBox="0 0 24 24" fill="#1b2a24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  function iosGuideHtml(ua) {
    var chrome = /CriOS/.test(ua);
    var steps = chrome ? [
      [SHARE_SVG, '<b>공유 버튼</b>(□에서 ↑)을 누르세요.<br>크롬은 주소창 왼쪽 끝에 있어요. 안 보이면 오른쪽 끝 ⋯ 메뉴 안에 있어요.'],
      [MORE_SVG, '나온 창에서 <b>더 보기</b>(⌄ 모양)를 누르세요.<br>이미 목록이 길게 펼쳐져 있으면 이 단계는 건너뛰세요.'],
      [ADD_SVG, '목록을 <b>아래로 내려서</b> <b>홈 화면에 추가</b>(□ 안에 +)를 찾아 누르세요.']
    ] : [
      [DOTS_SVG, '화면 아래 오른쪽의 <b>⋯</b> 버튼을 누르세요.<br>(⋯ 없이 아래 가운데에 공유 버튼(□에서 ↑)이 있는 폰은 그걸 누르고 3번으로 가세요.)'],
      [SHARE_SVG, '나온 메뉴 맨 위의 <b>공유</b>를 누르세요.'],
      [MORE_SVG, '공유 창 둘째 줄 끝의 <b>더 보기</b>(⌄ 모양)를 누르세요.<br>이미 목록이 길게 펼쳐져 있으면 건너뛰세요.'],
      [ADD_SVG, '목록을 <b>아래로 내려서</b> <b>홈 화면에 추가</b>(□ 안에 +)를 찾아 누르세요.']
    ];
    steps.push(['<b style="color:#0a84ff;font-size:15px">추가</b>', '오른쪽 위 <b>추가</b>를 누르면 끝이에요. 다음부터는 홈 화면의 아이콘을 누르세요.']);
    var rows = '';
    for (var i = 0; i < steps.length; i++) rows += '<div class="step"><span class="num">' + (i + 1) + '</span><span class="pic">' + steps[i][0] + '</span><span class="txt">' + steps[i][1] + '</span></div>';
    return '<div class="inst-guide" data-act="inst-guide-x" role="dialog" aria-label="홈 화면에 추가하는 방법"><div class="box"><h3>홈 화면에 추가하는 방법</h3>' + rows +
      '<div class="btn-row" style="margin:10px 0 0"><button class="btn" data-act="inst-guide-x">알겠어요</button></div></div></div>' +
      (chrome ? '<div class="inst-arrow upl" aria-hidden="true">↑</div>' : '<div class="inst-arrow down" aria-hidden="true">↓</div>');
  }
  function installHtml() {
    if (inStandalone() || instHidden()) return '';
    var ua = (window.navigator && window.navigator.userAgent) || '';
    var x = '<button class="btn ghost sm" data-act="inst-x" style="margin-left:auto">닫기</button>';
    if (/KAKAOTALK/i.test(ua)) {
      return '<div class="banner warn" style="margin:0 0 12px"><b>카카오톡 안에서 열렸어요.</b><br>여기서는 앱 설치가 안 되고, 저장되는 내 이름도 사파리·크롬과 따로예요. ' +
        '오른쪽 아래(또는 위)의 <b>⋯</b> 메뉴에서 <b>다른 브라우저로 열기</b>를 눌러 사파리나 크롬으로 열어 주세요.' +
        '<div class="btn-row" style="margin:8px 0 0"><button class="btn ghost sm" data-act="inst-copy">주소 복사</button>' + x + '</div></div>';
    }
    if (Inst.evt) {
      return '<div class="banner ok" style="margin:0 0 12px"><b>홈 화면에 앱으로 설치하면 아이콘 한 번으로 열려요.</b>' +
        '<div class="btn-row" style="margin:8px 0 0"><button class="btn sm" data-act="inst-go">앱으로 설치</button>' + x + '</div></div>';
    }
    if (/iPhone|iPad|iPod/.test(ua)) {
      return '<div class="banner ok" style="margin:0 0 12px"><b>홈 화면에 추가하면 앱처럼 열려요.</b><br>사파리·크롬 모두 같은 방법이에요. ' +
        '화면의 <b>공유 버튼</b>(□에서 ↑ 화살표, 사파리는 오른쪽 아래 ⋯ → 공유)을 누르고, 안 보이면 <b>더 보기</b>를 눌러 <b>홈 화면에 추가</b> → <b>추가</b>를 누르세요.' +
        '<div class="btn-row" style="margin:8px 0 0"><button class="btn sm" data-act="inst-guide">그림으로 보기</button>' + x + '</div></div>' + (Inst.guide ? iosGuideHtml(ua) : '');
    }
    return '';
  }
  function renderInstall() { if (instEl) instEl.innerHTML = installHtml(); }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); Inst.evt = e; renderInstall(); });
  window.addEventListener('appinstalled', function () { Inst.evt = null; renderInstall(); });
  if (instEl) instEl.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    e.preventDefault();
    var a = b.getAttribute('data-act');
    if (a === 'inst-x') { TM.store.set('installHide', String(Date.now())); Inst.guide = false; renderInstall(); }
    else if (a === 'inst-guide') { Inst.guide = true; renderInstall(); }
    else if (a === 'inst-guide-x') { Inst.guide = false; renderInstall(); }
    else if (a === 'inst-copy') { TM.copy(location.origin + location.pathname).then(function () { TM.toast('주소를 복사했어요. 사파리나 크롬에 붙여 넣으세요.'); }, function () { TM.toast('복사하지 못했어요.', true); }); }
    else if (a === 'inst-go' && Inst.evt) {
      var ev = Inst.evt; Inst.evt = null;
      try { ev.prompt(); } catch (err) { /* 설치 창을 못 띄우면 안내만 사라져요 */ }
      renderInstall();
    }
  });
  renderInstall();

  // ───────── 홈: 큰 카드 세 장 (개인정산 · 총무정산 · 장부 및 통계) ─────────
  function viewFromHash() { var h = String(location.hash || '').replace('#', ''); return /^(ledger|history|status|contact|topup|donate)$/.test(h) ? (h === 'history' ? 'status' : h) : 'home'; } // 예전 #personal 주소는 홈으로 보내요
  function pill(text, cls) { return '<span class="pill ' + (cls || '') + '">' + text + '</span>'; }
  function bigCard(tag, attrs, title, main, mainCls, lines, pills) {
    return '<' + tag + ' class="home-card" ' + attrs + '><span class="hc-row"><span class="hc-title">' + title + '</span><span class="hc-go" aria-hidden="true">›</span></span>' +
      '<span class="hc-main ' + (mainCls || '') + '">' + main + '</span>' +
      (lines || []).map(function (l) { return '<span class="hc-sub">' + l + '</span>'; }).join('') +
      ((pills || []).length ? '<span class="hc-pills">' + pills.join('') + '</span>' : '') + '</' + tag + '>';
  }
  function personalHomeCard(d, me) {
    var st = d.settings || {};
    var b = (d.balances || {})[me] || { balance: 0, projected: 0, pending: 0 };
    var low = TM.lowFor(b, st), proj = TM.proj(b), left = TM.mealsLeft(proj, st), fresh = TM.isNew(b);
    var H = buildHistory(d, me);
    var tpPend = pendingItems(d, me).filter(function (x) { return x.kind === '충전'; }).length;
    var dnPend = pendingItems(d, me).filter(function (x) { return x.kind === '후원'; }).length;
    var due = (d.meals || []).filter(function (m) { return m.payer === me && !m.payerDone && (m.status === 'closed' || m.status === 'confirmed' || m.status === 'disputed'); });
    var pills = [];
    if (H.waiting.length) pills.push(pill('확정 대기 식사 ' + H.waiting.length + '건', ''));
    if (due.length) pills.push(pill('돌려받을 대납 ' + due.length + '건', 'warn'));
    if (tpPend) pills.push(pill('충전 입금 확인 대기 ' + tpPend + '건', ''));
    if (dnPend) pills.push(pill('후원 입금 확인 대기 ' + dnPend + '건', ''));
    var line = low ? (proj < 0 ? '잔액이 마이너스예요. 충전해 주세요' : '잔액이 얼마 안 남았어요. 충전해 주세요') : fresh ? '충전해 주세요' : '충전은 아직 필요 없어요' + (left !== null ? ' (식사 약 ' + left + '번 분)' : '');
    var need = low || fresh;
    var go = function (v, label, cls) { return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '" data-act="go" data-v="' + v + '">' + label + '</button>'; };
    return '<div class="home-card static" id="personal-card"><span class="hc-row"><span class="hc-title">개인정산 <span class="count">' + esc(me) + '</span></span></span>' +
      '<span class="hc-main ' + (b.balance < 0 || low ? 'bad' : '') + '">' + won(b.balance) + '</span>' +
      '<span class="hc-sub">' + line + '</span>' +
      (pills.length ? '<span class="hc-pills">' + pills.join('') + '</span>' : '') +
      '<div class="hc-btns">' + go('topup', '충전하기', need ? 'red' : '') + go('donate', '후원하기', '') + go('status', '거래내역', '') + '</div></div>';
  }
  function orgHomeCard(d, me) {
    var meals = (d.meals || []).filter(function (m) { return m.status === 'open' || m.status === 'closed' || m.status === 'disputed'; });
    var mine = me ? meals.filter(function (m) { return m.organizer === me; }) : [];
    var role = TM.store.get('orgRole') || '';
    var canPay = role === 'admin' || role === 'payer';
    var pay = canPay ? (d.topupReqs || []).length + (d.donations || []).filter(function (x) { return x.status === 'pending'; }).length : 0;
    var late = mine.some(function (m) { return dayDiff(m.date) >= 3; });
    var latest = meals.slice().sort(function (x, y) { return String(y.date).localeCompare(String(x.date)); })[0];
    var main = meals.length ? '마감 전 식사 ' + meals.length + '건' : '마감 전 식사가 없어요';
    var lines = [];
    if (latest) lines.push('이번 식사 총무: <b>' + esc(latest.organizer || '미정') + '</b> · ' + esc(TM.fmtDate(latest.date)) + (latest.place ? ' ' + esc(latest.place) : ''));
    else lines.push('식사를 마치면 총무가 여기서 기록해요');
    var pills = [];
    if (mine.length) pills.push(pill('내가 맡은 식사 ' + mine.length + '건 마감 필요', late ? 'bad' : 'warn'));
    if (pay) pills.push(pill('입금 확인 ' + pay + '건', 'warn'));
    return bigCard('a', 'href="organizer.html"', '총무정산 <span class="count">총무·관리자용</span>', main, meals.length ? '' : 'muted', lines, pills);
  }
  function ledgerHomeCard(d) {
    var fin = (d.meals || []).filter(function (m) { return m.status === 'confirmed'; }).sort(function (x, y) { return String(y.date).localeCompare(String(x.date)); });
    var main = fin.length ? esc(TM.fmtDate(fin[0].date)) + (fin[0].place ? ' ' + esc(fin[0].place) : '') : '아직 기록이 없어요';
    var lines = [];
    if (fin.length) lines.push('최근 식사 ' + won(fin[0].total) + (fin[0].perPerson ? ' · 1인 ' + won(fin[0].perPerson) : ''));
    lines.push('식사 장부와 통계 순위를 볼 수 있어요');
    return bigCard('button', 'type="button" data-act="go" data-v="ledger"', '장부 및 통계', main, 'sm', lines, []);
  }
  function homeView(d, me) {
    return noticeCard(d) + todoBox(d, me) + donPromptCard(d, me) + personalHomeCard(d, me) + contactStrip(d, me) + orgHomeCard(d, me) + ledgerHomeCard(d) +
      '<p class="footer-links" style="margin:6px 0 0"><a href="qr.html" data-qr>앱 알려주기 (QR)</a></p>';
  }
  function navRow(to, toLabel, pos) {
    var cls = 'view-head nav-bar' + (pos === 'bottom' ? ' nav-bottom' : '');
    if (!to || to === 'home') return '<div class="' + cls + '"><button type="button" class="btn ghost sm" data-act="go" data-v="home">← 홈</button></div>';
    return '<div class="' + cls + '"><button type="button" class="btn ghost sm" data-act="go" data-v="' + to + '">← ' + toLabel + '</button><button type="button" class="btn ghost sm" data-act="go" data-v="home">🏠 홈</button></div>';
  }
  function backBar(title) { return '<h2 class="view-title">' + title + '</h2>'; } // 위쪽 돌아가기는 배너의 [🏠 홈]이 맡아요
  function bottomBar(to, toLabel) { return navRow(to, toLabel, 'bottom'); }
  function contactStrip(d, me) {
    if (!d.contact) return '';
    var st = d.contact[me] || '';
    if (st === 'ok') return '';
    return '<button type="button" class="home-strip" data-act="go" data-v="contact">' + (st === 'pending' ? '연락처 승인을 기다리고 있어요' : '연락처를 등록해 주세요') + ' <span aria-hidden="true">›</span></button>';
  }
  function statusView(d, me) {
    S.hist = true;
    return backBar('거래내역', 'home') + donPromptCard(d, me) + meCard(d, me, histCard(d, me)) + personalFooter(d, me) + bottomBar('home');
  }
  function contactView(d, me) { return backBar('연락처 등록', 'home') + (contactCard(d, me) || '<div class="card"><div class="banner ok" style="margin:0">등록을 마쳤어요. 고마워요!</div></div>') + bottomBar('home'); }
  function topupView(d, me) { S.tpOpen = true; return backBar('충전하기', 'home') + donPromptCard(d, me) + topupCard(d, me) + bottomBar('home'); }
  function donateView(d, me) { S.donOpen = true; return backBar('후원하기', 'home') + donPromptCard(d, me) + donateCard(d, me) + newsCard(d) + bottomBar('home'); }
  function ledgerView(d) {
    var fin = (d.meals || []).filter(function (m) { return m.status === 'confirmed'; }).sort(function (x, y) { return String(y.date).localeCompare(String(x.date)); });
    var ym = new Date().getFullYear() + '-' + ('0' + (new Date().getMonth() + 1)).slice(-2);
    var thisMonth = fin.filter(function (m) { return String(m.date).slice(0, 7) === ym; }).length;
    var recent = fin.slice(0, 3).map(function (m) { return '<li><div class="who">' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') + '</div><div class="right"><span class="amt">' + won(m.total) + '</span></div></li>'; }).join('');
    return backBar('장부 및 통계') +
      '<div class="card"><h2>식사 장부</h2><p class="hint" style="margin:0 0 8px">누가 얼마 썼는지, 지난 식사 내역을 볼 수 있어요.</p>' +
      (recent ? '<ul class="list" style="margin:0 0 10px">' + recent + '</ul>' : '<p class="hint" style="margin:0 0 10px">아직 확정된 식사가 없어요.</p>') +
      '<a class="btn ghost" style="display:block;text-align:center;text-decoration:none" href="ledger.html">식사 장부 보기</a></div>' +
      '<div class="card"><h2>통계</h2><p class="hint" style="margin:0 0 8px">누가 가장 자주 나왔는지, 누가 많이 쐈는지 순위를 볼 수 있어요.</p>' +
      '<p class="hint" style="margin:0 0 10px">확정된 식사 ' + fin.length + '번 · 이번 달 ' + thisMonth + '번</p>' +
      '<a class="btn ghost" style="display:block;text-align:center;text-decoration:none" href="stats.html">🏆 통계 보기</a></div>' + bottomBar('home');
  }

  function setBannerHome(show) {
    var box = document.getElementById('toplinks');
    if (box) box.innerHTML = show ? '<button type="button" class="tl-home" data-act="go" data-v="home">🏠 홈</button>' : '';
  }
  function render() {
    var d = S.data;
    if (!d) {
      setRest(!!TM.store.get('name') || !!S.err);
      el.innerHTML = S.err
        ? '<div class="card"><h2>내 현황</h2><p class="hint" style="margin:0">' + esc(S.err) + '</p></div>'
        : '<div class="card"><h2>내 현황</h2><div class="loading" style="padding:8px 0"><div class="spinner"></div>불러오는 중…</div></div>';
      return;
    }
    var me = TM.store.get('name');
    if (!me || (d.members || []).indexOf(me) < 0) {
      if (!(d.members || []).length && !(d.invited || []).length) { setRest(true); el.innerHTML = orgHomeCard(d, null); return; } // 명단이 아직 비어 있으면(처음 설치) 총무 페이지로 갈 수 있게 열어 둬요
      setRest(false);
      el.innerHTML = gateCard(d);
      return;
    }
    setRest(true);
    S.view = viewFromHash();
    setBannerHome(S.view !== 'home');
    el.innerHTML = (S.stale ? '<p class="hint" style="margin:0 0 6px;text-align:center">최신 내용으로 바꾸는 중…</p>' : '') +
      (S.view === 'status' ? statusView(d, me) : S.view === 'contact' ? contactView(d, me) : S.view === 'topup' ? topupView(d, me) : S.view === 'donate' ? donateView(d, me) : S.view === 'ledger' ? ledgerView(d) : homeView(d, me));
  }

  function load() {
    if (S.busy) return Promise.resolve();
    S.busy = true;
    var p;
    if (!S.data) {
      // 지난번에 받은 장부가 있으면 먼저 보여 주고, 최신 내용은 뒤에서 받아 바꿔요. (이 폰에 이름이 있고 명단에 있을 때만)
      var cd = TM.ledgerCache.get(), cme = TM.store.get('name');
      if (cd && cme && (cd.members || []).indexOf(cme) >= 0) { S.data = cd; S.stale = true; render(); }
    }
    try { p = TM.get('ledger'); } catch (e) { p = Promise.reject(e); }
    return p.then(function (d) { S.data = d; S.err = ''; S.stale = false; TM.ledgerCache.set(d); })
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
    if (act === 'go') {
      var gv = b.getAttribute('data-v');
      var want = /^(ledger|history|status|contact|topup|donate)$/.test(gv) ? '#' + gv : '';
      location.hash = want;
      return;
    }
    if (act === 'news-x') {
      var nid = b.getAttribute('data-id'), nh = newsHidden();
      if (nh.indexOf(nid) < 0) nh.push(nid);
      TM.store.set('newsHide', JSON.stringify(nh.slice(-60)));
      render();
      return;
    }
    if (act === 'gate-enter') {
      var v = S.gateName;
      if (!v) { TM.toast('이름을 골라주세요.', true); return; }
      if (!confirm(v + '님이 맞나요?')) return; // 다른 사람 이름을 잘못 누르는 실수를 막아요
      TM.store.set('name', v);
      S.email = ''; S.phone = ''; S.gateName = '';
      render();
    } else if (act === 'topup-req') {
      var ta = parseInt(String(S.tpAmt === null ? ((S.data.settings || {}).topup || 100000) : S.tpAmt).replace(/[^\d]/g, '') || '0', 10), tme = TM.store.get('name');
      if (S.sending) return;
      if (!(ta >= 1000)) { TM.toast('보낸 금액을 1,000원 이상으로 입력해 주세요.', true); return; }
      if (!confirm(tme + '님이 모임통장으로 ' + won(ta) + '을 보내셨나요?\n보내신 뒤에 눌러 주세요.')) return;
      if (!S.tpReq) S.tpReq = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      S.sending = true; b.disabled = true; b.classList.add('busy-btn'); b.textContent = '기록하는 중…';
      TM.post('requestTopup', { name: tme, amount: ta, reqId: S.tpReq }).then(function (r) {
        if (S.data) S.data.topupReqs = r.topupReqs;
        S.tpAmt = null; S.tpReq = null; S.tpOpen = false;
        TM.toast('충전 신청을 기록했어요. 아래 버튼으로 결제 담당에게 확인을 부탁하세요.');
        render();
      }).catch(function (err) { TM.toast(err.message, true); b.disabled = false; b.textContent = '이미 보냈어요 · 확인 요청'; })
        .finally(function () { S.sending = false; });
    } else if (act === 'ask-share' || act === 'ask-sms') {
      var me2 = TM.store.get('name'), it = pendingItems(S.data || {}, me2).filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (!it) return;
      var text = askText(it.kind, me2, it.amount, it.reason);
      if (act === 'ask-sms') {
        var c = ((S.data.settings || {}).askContacts || [])[Number(b.getAttribute('data-i'))];
        if (!c) return;
        window.location.href = 'sms:' + c.phone + (/iPhone|iPad|iPod/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(text);
      } else if (navigator.share) {
        navigator.share({ text: text }).catch(function (err) { if (err && err.name === 'AbortError') return; TM.copy(text).then(function () { TM.toast('문구를 복사했어요. 카톡에 붙여 넣으세요.'); }); });
      } else {
        TM.copy(text).then(function () { TM.toast('문구를 복사했어요. 카톡에 붙여 넣으세요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
      }
    } else if (act === 'don-add' || act === 'don-clear') {
      var dcur = parseInt(String(S.donAmt || '').replace(/[^\d]/g, '') || '0', 10);
      S.donAmt = act === 'don-clear' ? '' : String(dcur + Number(b.getAttribute('data-v')));
      S.donOpen = true; render();
    } else if (act === 'tp-add' || act === 'tp-clear') {
      var tcur = parseInt(String(S.tpAmt === null ? ((S.data.settings || {}).topup || 100000) : S.tpAmt).replace(/[^\d]/g, '') || '0', 10);
      S.tpAmt = act === 'tp-clear' ? '' : String(tcur + Number(b.getAttribute('data-v')));
      S.tpOpen = true; render();
    } else if (act === 'don-kind') {
      var rv = b.getAttribute('data-v'); S.donKind = S.donKind === rv ? '' : rv;
      S.donThanks = ''; if (S.donKind !== 'win') S.donScore = '';
      S.donOpen = true; render();
    } else if (act === 'don-go') {
      var gk = b.getAttribute('data-kind') === '충전' ? '충전' : '후원';
      var ga = parseInt(String(gk === '충전' ? (S.tpAmt === null ? ((S.data.settings || {}).topup || 100000) : S.tpAmt) : (S.donAmt || '')).replace(/[^\d]/g, '') || '0', 10);
      if (!(ga >= 1000)) { TM.toast((gk === '충전' ? '충전' : '후원') + ' 금액을 먼저 정해 주세요.', true); return; }
      setDraft({ kind: gk, amount: ga, reason: gk === '후원' ? donPack().reason : '', thanks: gk === '후원' ? donPack().thanks : '', reqId: (gk === '충전' ? 't' : 'd') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), at: Date.now(), left: false });
      var acct = donAccount((S.data || {}).settings || {});
      var copyOnly = b.getAttribute('data-app') === 'copy', kakao = b.getAttribute('data-app') === 'kakao', appName = kakao ? '카카오페이' : '토스';
      var opened = function () {
        TM.toast(copyOnly ? (acct ? '계좌번호를 복사했어요. 쓰시는 은행 앱에서 붙여 넣어 ' + won(ga) + '을 보내세요.' : '복사할 계좌번호가 없어요. 아래 안내를 참고하세요.') : acct && !kakao ? '토스가 열리면 받는 계좌와 ' + won(ga) + '이 채워져 있어요. 확인하고 보내세요.' : acct ? '계좌번호를 복사했어요. ' + appName + (kakao ? '에서 송금 → 계좌송금에 붙여 넣어 ' : '에서 붙여 넣어 ') + won(ga) + '을 보내세요.' : appName + '에서 ' + won(ga) + '을 보내세요.');
        if (copyOnly) return; try { window.location.href = kakao ? 'kakaopay://' : (acct ? 'supertoss://send?amount=' + ga + '&bank=' + encodeURIComponent(donBank((S.data || {}).settings || {})) + '&accountNo=' + acct + '&origin=qr' : 'supertoss://'); } catch (err) { /* 앱을 못 열어도 계좌는 복사돼 있어요 */ }
      };
      if (acct) TM.copy(acct).then(opened, opened); else opened();
    } else if (act === 'don-yes') {
      var dj = donDraft(), dn = TM.store.get('name');
      if (!dj || S.sending) return;
      S.sending = true; b.disabled = true; b.classList.add('busy-btn'); b.textContent = '기록하는 중…';
      var isTop = dj.kind === '충전';
      (isTop ? TM.post('requestTopup', { name: dn, amount: dj.amount, reqId: dj.reqId })
             : TM.post('donate', { name: dn, amount: dj.amount, reason: dj.reason || '', thanks: dj.thanks || '', reqId: dj.reqId })).then(function (r) {
        if (S.data) { if (isTop) S.data.topupReqs = r.topupReqs; else { S.data.donations = r.donations; S.data.fund = r.fund; } }
        setDraft(null);
        if (isTop) { S.tpAmt = null; S.tpReq = null; } else { donReset(); }
        TM.toast(isTop ? '충전 신청을 기록했어요. 아래 버튼으로 결제 담당에게 확인을 부탁하세요.' : '후원을 기록했어요. 결제 담당이 입금을 확인하면 공개돼요. 고맙습니다!');
        render();
      }).catch(function (err) { TM.toast(err.message, true); b.disabled = false; b.textContent = '네, 보냈어요'; })
        .finally(function () { S.sending = false; });
    } else if (act === 'don-no') {
      setDraft(null); render();
    } else if (act === 'donate') {
      var da = parseInt(String(S.donAmt || '').replace(/[^\d]/g, '') || '0', 10), dme = TM.store.get('name');
      if (S.sending) return;
      if (!(da >= 1000)) { TM.toast('후원 금액을 1,000원 이상으로 입력해 주세요.', true); return; }
      if (!confirm(dme + '님이 ' + won(da) + '을 후원하신 것으로 기록할까요?\n모임통장으로 보내신 뒤에 눌러 주세요.')) return;
      if (!S.donReq) S.donReq = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      S.sending = true; b.disabled = true; b.classList.add('busy-btn'); b.textContent = '기록하는 중…';
      TM.post('donate', { name: dme, amount: da, reason: donPack().reason, thanks: donPack().thanks, reqId: S.donReq }).then(function (r) {
        if (S.data) { S.data.donations = r.donations; S.data.fund = r.fund; }
        donReset(); S.donReq = null; S.donOpen = false;
        TM.toast('후원을 기록했어요. 결제 담당이 입금을 확인하면 공개돼요.');
        render();
      }).catch(function (err) { TM.toast(err.message, true); b.disabled = false; b.textContent = '송금했어요 · 후원 기록'; })
        .finally(function () { S.sending = false; });
    } else if (act === 'gate-new') {
      S.gateNew = true; S.gateName = ''; render();
    } else if (act === 'gate-participate') {
      var pn = S.gateNew ? String((document.getElementById('gate-newname') || {}).value || S.gateNewName || '').replace(/\s+/g, ' ').trim() : S.gateName;
      if (!pn || S.sending) { if (!pn) TM.toast('이름을 입력해 주세요.', true); return; }
      if (!confirm(pn + '님이 맞나요? 점심 모임에 참여합니다.')) return;
      S.sending = true; b.disabled = true; b.classList.add('busy-btn'); b.textContent = '참여하는 중…';
      TM.post('joinSelf', { name: pn }).then(function (r) {
        S.data.members = r.members || S.data.members;
        S.data.invited = r.invited || [];
        S.data.contact = S.data.contact || {};
        if (S.data.contact[pn] === undefined) S.data.contact[pn] = '';
        S.gateName = pn; S.gateNew = false; S.gateNewName = ''; S.email = ''; S.phone = '';
        TM.toast(r && r.already ? '이미 참여 중인 이름이에요. 아래에서 이어가세요.' : '참여했어요. 이제 가입하고 시작해 보세요.');
        render();
      }).catch(function (err) { TM.toast(err.message, true); b.disabled = false; b.classList.remove('busy-btn'); b.textContent = '점심 모임에 참여할게요'; })
        .finally(function () { S.sending = false; });
    } else if (act === 'gate-join') {
      var gn = S.gateName;
      if (!gn || S.sending) return;
      if (!S.email.trim() || !S.phone.trim()) { TM.toast('이메일과 휴대폰 번호를 입력해 주세요.', true); return; }
      if (!confirm(gn + '님이 맞나요?')) return;
      S.sending = true;
      b.disabled = true; b.classList.add('busy-btn'); b.textContent = '가입하는 중…';
      TM.post('requestContact', { name: gn, email: S.email, phone: S.phone }).then(function (r) {
        var done = r && r.contact === 'ok';
        TM.store.set('name', gn);
        TM.toast(done ? '가입했어요.' : '신청했어요. 관리자가 승인하면 등록돼요.');
        S.data.contact = S.data.contact || {};
        S.data.contact[gn] = done ? 'ok' : 'pending';
        S.email = ''; S.phone = ''; S.gateName = ''; S.editing = false;
        render();
      }).catch(function (err) { TM.toast(err.message, true); b.disabled = false; b.textContent = '가입하고 시작하기'; })
        .finally(function () { S.sending = false; });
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

  el.addEventListener('change', function (e) {
    if (e.target.id === 'gate-name') { S.gateName = e.target.value; S.gateNew = false; S.email = ''; S.phone = ''; render(); }
  });

  el.addEventListener('input', function (e) {
    if (e.target.id === 'mine-email') S.email = e.target.value;
    else if (e.target.id === 'mine-phone') S.phone = e.target.value;
    else if (e.target.id === 'gate-newname') S.gateNewName = e.target.value;
    else if (e.target.id === 'tp-amount') { var td = e.target.value.replace(/[^\d]/g, ''); if (td !== e.target.value) e.target.value = td; S.tpAmt = td; }
    else if (e.target.id === 'don-amount') { var dd = e.target.value.replace(/[^\d]/g, ''); if (dd !== e.target.value) e.target.value = dd; S.donAmt = dd; }
    else if (e.target.id === 'don-reason') S.donReason = e.target.value;
    else if (e.target.id === 'don-score') S.donScore = e.target.value;
  });
  el.addEventListener('change', function (e) { if (e.target.id === 'don-thanks') S.donThanks = e.target.value; });
  // 토스 등 다른 앱으로 나갔다 돌아오면, 보냈는지 한 번 물어요
  function markLeft() { var j = donDraft(); if (j && !j.left) { j.left = true; setDraft(j); } }
  document.addEventListener('visibilitychange', function () { if (document.hidden) markLeft(); else if (donDraft() && donDraft().left) render(); });
  window.addEventListener('pagehide', markLeft);

  el.addEventListener('toggle', function (e) { if (!e.target) return; if (e.target.id === 'don-box') S.donOpen = e.target.open; else if (e.target.id === 'tp-box') S.tpOpen = e.target.open; else if (e.target.id === 'acct-box') { S.acctOpen = e.target.open; var cr = e.target.querySelector('.car'); if (cr) cr.textContent = e.target.open ? '▴' : '▾'; } else if (e.target.id === 'org-box') S.orgOpen = e.target.open; }, true);

  var tlEl = document.getElementById('toplinks');
  if (tlEl) tlEl.addEventListener('click', function (e) { var b = e.target.closest('[data-act="go"]'); if (b) { e.preventDefault(); location.hash = ''; } });
  window.addEventListener('hashchange', function () { S.view = viewFromHash(); render(); window.scrollTo(0, 0); });
  render();
  load();
  TM.poll(load, 60000);
})(typeof window !== 'undefined' ? window : globalThis);

/* 장부 화면: 사람별 모임통장 잔액, 충전 기록, 기간별 사용액, 식사 내역 (확정된 식사만 차감·집계) */
(function (root) {
  'use strict';

  // 집계 로직은 화면과 분리해 두었어요. (Node에서도 테스트할 수 있게)
  function summarize(meals, members, period, topups) {
    var rows = {};
    var count = 0, sum = 0;
    function row(name) {
      if (!rows[name]) rows[name] = { name: name, count: 0, sum: 0, treat: 0, topups: 0, org: 0 };
      return rows[name];
    }
    members.forEach(row);
    meals.forEach(function (m) {
      if (m.status !== 'confirmed') return;
      if (period !== 'all' && String(m.date).slice(0, 7) !== period) return;
      count += 1;
      sum += (m.pay !== undefined ? m.pay : m.total) + (m.treatFrom === 'balance' ? (m.treat || 0) : 0); // 잔액으로 쏜 금액도 모임통장 사용액
      if (m.organizer) row(m.organizer).org += 1; // 그날 총무를 맡은 횟수
      if (m.treat > 0 && m.treater) row(m.treater).treat += m.treat; // 쏜 금액 (잔액으로 쏜 것도 포함해서 보여줌)
      m.checkins.forEach(function (c) {
        var r = row(c.name);
        r.count += 1;
        r.sum += Number(c.amount) || 0;
      });
    });
    (topups || []).forEach(function (t) {
      if (t.kind === '후원' || !(t.amount > 0) || (period !== 'all' && String(t.date).slice(0, 7) !== period)) return;
      row(t.name).topups += 1;
    });
    var list = Object.keys(rows).map(function (k) { return rows[k]; })
      .filter(function (r) { return r.count > 0 || members.indexOf(r.name) >= 0; })
      .sort(function (a, b) { return b.sum - a.sum || b.count - a.count || (a.name < b.name ? -1 : 1); });
    return { rows: list, mealCount: count, total: sum };
  }

  function months(meals) {
    var set = {};
    meals.forEach(function (m) { if (m.status === 'confirmed') set[String(m.date).slice(0, 7)] = true; });
    return Object.keys(set).sort().reverse();
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { summarize: summarize, months: months }; }
  if (typeof document === 'undefined') return;

  var TM = root.TM, esc = TM.esc, won = TM.won;
  var app = document.getElementById('app');
  var S = { data: null, period: 'all', me: TM.store.get('name'), onlyLow: false };

  // 마이너스인 회원이 있으면 장부 맨 위에 며칠째인지와 충전 기한을 보여줘요. (다른 회원의 충전금을 쓰고 있다는 뜻이라서)
  function negativeSection(d) {
    var st = d.settings || {}, bal = d.balances || {};
    var rows = Object.keys(bal).filter(function (n) { return d.members.indexOf(n) >= 0 && TM.proj(bal[n]) < 0; })
      .sort(function (a, b) { return (bal[b].negDays || 0) - (bal[a].negDays || 0) || TM.proj(bal[a]) - TM.proj(bal[b]); });
    if (!rows.length) return '';
    return '<div class="banner bad"><b>⚠ 마이너스인 회원 ' + rows.length + '명</b> <small>(다른 회원의 충전금을 쓰고 있어요)</small><ul class="list" style="margin:6px 0 0">' +
      rows.map(function (n) {
        return '<li><div class="who">' + esc(n) + (n === S.me ? ' (나)' : '') + '<div class="hint" style="margin:0;font-weight:400">' + esc(TM.negText(bal[n], st)) + '</div></div>' +
          '<div class="right"><span class="amt" style="color:var(--bad)">' + won(TM.proj(bal[n])) + '</span></div></li>';
      }).join('') + '</ul></div>';
  }

  function balanceSection(d) {
    var st = d.settings || {};
    var bal = d.balances || {};
    var rows = Object.keys(bal)
      .filter(function (n) { return d.members.indexOf(n) >= 0 || bal[n].balance !== 0; })
      .sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    if (!rows.length) return '';
    var total = rows.reduce(function (sum, n) { return sum + bal[n].balance; }, 0);
    var me = S.me && bal[S.me] ? bal[S.me] : null;
    var h = '<div class="card"><h2>모임통장 잔액 <span class="count">합계 ' + won(total) + '</span></h2>';
    if (me && TM.lowFor(me, st)) {
      h += '<div class="banner bad">내 잔액이 ' + (TM.proj(me) < 0 ? '마이너스예요.' : '얼마 안 남았어요.') + '  <b>' + won(st.topup || 100000) + '</b>을 충전해 주세요.' + (st.note ? '<br>' + esc(st.note) : '') + '</div>';
    }
    var lowCount = rows.filter(function (n) { return d.members.indexOf(n) >= 0 && TM.lowFor(bal[n], st); }).length;
    h += '<label class="check" style="display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:14px"><input type="checkbox" id="only-low"' + (S.onlyLow ? ' checked' : '') + ' style="width:auto;margin:0"> 충전이 필요한 사람만 보기 (' + lowCount + '명)</label>';
    if (S.onlyLow) rows = rows.filter(function (n) { return d.members.indexOf(n) >= 0 && TM.lowFor(bal[n], st); });
    h += (S.onlyLow && !rows.length ? '<p class="hint" style="margin:0 0 8px">충전이 필요한 사람이 없어요 👍</p>' : '') + '<ul class="list">' + rows.map(function (n) {
      var b = bal[n];
      var active = d.members.indexOf(n) >= 0;
      var isLow = active && TM.lowFor(b, st);
      var fresh = active && TM.isNew(b);
      return '<li class="' + (n === S.me ? 'me' : '') + '"><div class="who">' + esc(n) + (n === S.me ? ' (나)' : '') +
        (active ? '' : '<span class="tag">명단 제외</span>') + (fresh ? '<span class="tag">아직 시작 안 함</span>' : '') +
        '<div class="hint" style="margin:0;font-weight:400">충전 ' + won(b.topup) + ' · 사용 ' + won(b.used) + '</div></div>' +
        '<div class="right"><span class="amt"' + (b.balance < 0 ? ' style="color:var(--bad)"' : '') + '>' + won(b.balance) + '</span>' +
        (isLow ? '<span class="badge bad">충전 필요</span>' : '') + '</div></li>';
    }).join('') + '</ul>' +
      '<p class="hint">확정된 식사만 차감돼요. 합계는 장부상 모임통장 잔액이에요.</p>';

    var tops = (d.topups || []).filter(function (t) { return t.kind !== '후원'; }).slice(0, 10); // 후원금 입금은 충전이 아니라서 뺐어요
    if (tops.length) {
      h += '<details class="meal"><summary><div class="t">충전·환급 기록</div><div class="s">최근 ' + tops.length + '건</div></summary><ul class="list">' +
        tops.map(function (t) {
          return '<li><div class="who">' + esc(t.name) + '<div class="hint" style="margin:0;font-weight:400">' + esc(TM.fmtDate(t.date)) +
            (t.memo ? ' · ' + esc(t.memo) : '') + '</div></div><div class="right"><span class="amt">' + (t.amount > 0 ? '+' : '') + won(t.amount) + '</span></div></li>';
        }).join('') + '</ul></details>';
    }
    return h + '</div>';
  }

  function fundGrant(mealId, name) {
    return ((S.data && S.data.topups) || []).reduce(function (t, x) { return t + (x.kind === '후원' && x.mealId === mealId && x.name === name ? Number(x.amount) || 0 : 0); }, 0);
  }
  function render() {
    var d = S.data;
    document.getElementById('group').textContent = d.group || '막사정산';
    var h = '';

    var pending = d.meals.filter(function (m) { return m.status === 'open' || m.status === 'closed' || m.status === 'disputed'; });
    if (pending.length) {
      h += '<div class="card"><h2>진행 중 <span class="count">' + pending.length + '</span></h2><ul class="list">' +
        pending.map(function (m) {
          var sub = m.status === 'open' ? m.checkins.length + '명 체크인 중' : won(m.total) + ' · ' + m.count + '명';
          return '<li><div class="who">' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') +
            '<div class="hint" style="margin:0">' + esc(sub) + '</div></div><div class="right">' + TM.statusBadge(m.status) +
            '<a class="btn ghost sm" style="text-decoration:none" href="' + esc(TM.pageUrl('checkin.html', 'm=' + encodeURIComponent(m.id))) + '">열기</a></div></li>';
        }).join('') + '</ul></div>';
    }

    h += negativeSection(d);
    h += balanceSection(d);

    var ms = months(d.meals);
    if (ms.length && ms.indexOf(S.period) < 0 && S.period !== 'all') S.period = 'all';
    var sum = summarize(d.meals, d.members, S.period, d.topups);

    h += '<div class="card"><h2>기간별 사용액</h2><div class="seg"><select id="period" aria-label="기간">' +
      '<option value="all"' + (S.period === 'all' ? ' selected' : '') + '>전체 기간</option>' +
      ms.map(function (p) {
        return '<option value="' + p + '"' + (S.period === p ? ' selected' : '') + '>' + p.replace('-', '년 ') + '월</option>';
      }).join('') + '</select></div>';

    if (!sum.mealCount) {
      h += '<div class="empty">아직 확정된 식사가 없어요.</div>';
    } else {
      var max = Math.max.apply(null, sum.rows.map(function (r) { return r.sum; })) || 1;
      h += '<p class="hint" style="margin:0 0 8px">식사 ' + sum.mealCount + '번 · 모두 합쳐 ' + won(sum.total) + '</p><ul class="list">' +
        sum.rows.map(function (r) {
          var avg = r.count ? Math.round(r.sum / r.count) : 0;
          return '<li class="' + (r.name === S.me ? 'me' : '') + '" style="display:block"><div class="stat-line"><div class="who">' + esc(r.name) +
            (r.name === S.me ? ' (나)' : '') + '</div><div class="amt">' + won(r.sum) + '</div></div>' +
            '<div class="stat-line"><span class="meta">' + r.count + '회 참석' + (r.count ? ' · 회당 평균 ' + won(avg) : '') + ' · 충전 ' + r.topups + '회' + (r.treat > 0 ? ' · 쏜 금액 ' + won(r.treat) : '') + (r.org > 0 ? ' · 총무 ' + r.org + '회' : '') + '</span></div>' +
            '<div class="bar"><i style="width:' + Math.round(r.sum / max * 100) + '%"></i></div></li>';
        }).join('') + '</ul>';
    }
    h += '</div>';

    var done = d.meals.filter(function (m) {
      return m.status === 'confirmed' && (S.period === 'all' || String(m.date).slice(0, 7) === S.period);
    });
    if (done.length) {
      h += '<div class="card"><h2>식사 내역 <span class="count">' + done.length + '</span></h2>' + done.map(function (m) {
        return '<details class="meal"><summary><div><div class="t">' + esc(TM.fmtDate(m.date)) + (m.place ? ' · ' + esc(m.place) : '') +
          '</div><div class="s">' + (m.organizer ? '총무 ' + esc(m.organizer) + ' · ' : '') + (m.card ? '카드 ' + esc(m.card) + ' · ' : '') + (m.payer ? '대납 ' + esc(m.payer) + (m.payerDone ? ' ✓' : ' (정산 전)') + ' · ' : '') + m.count + '명 · ' + (m.treatAll ? esc(m.treater) + '님이 쐈어요' : '인당 ' + TM.mealPerText(m) + (m.treat > 0 ? ' · ' + esc(m.treater) + '님 ' + won(m.treat) + ' 쏨' + (m.treatFrom === 'balance' ? '(잔액)' : '') : '')) + (m.fundUse > 0 ? ' · 후원금 ' + won(m.fundUse) + ' 사용' : '') + '</div></div>' +
          '<div class="amt" style="font-weight:800">' + (m.treatAll ? '🎉 쏨' : won((m.pay !== undefined ? m.pay : m.total) + (m.treatFrom === 'balance' ? (m.treat || 0) : 0))) + '</div></summary>' +
          (TM.treatLine(m) || m.hasReceipt ? '<p class="hint" style="margin:8px 0 4px">' + (TM.treatLine(m) ? TM.treatLine(m) + ' · ' : '') + (m.hasReceipt ? '<a href="#" data-receipt="' + esc(m.id) + '">영수증 보기</a>' : '') + '</p>' : '') + '<ul class="list">' +
          m.checkins.map(function (c) {
            var fg = fundGrant(m.id, c.name); // 이 식사에서 이 사람 잔액에 들어간 후원금
            return '<li class="' + (c.name === S.me ? 'me' : '') + '"><div class="who">' + esc(c.name) +
              (fg > 0 && !m.treatAll ? '<div class="hint" style="margin:0;font-weight:400">후원금 −' + won(fg) + ' → 실제 ' + won(Math.max(0, (Number(c.amount) || 0) - fg)) + '</div>' : '') +
              '</div><div class="right"><span class="amt">' + (m.treatAll ? '차감 없음' : won(c.amount)) + '</span></div></li>';
          }).join('') + '</ul></details>';
      }).join('') + '</div>';
    }

    app.innerHTML = TM.backTop(TM.pageUrl('index.html') + '#ledger', '장부 및 통계') + h + TM.backBottom(TM.pageUrl('index.html') + '#ledger', '장부 및 통계');
  }

  app.addEventListener('click', function (e) {
    var a = e.target.closest('[data-receipt]');
    if (!a) return;
    e.preventDefault();
    TM.showReceipt(a.getAttribute('data-receipt'));
  });

  app.addEventListener('change', function (e) {
    if (e.target.id === 'period') { S.period = e.target.value; render(); }
    if (e.target.id === 'only-low') { S.onlyLow = e.target.checked; render(); }
  });

  function start() {
    var cd = TM.ledgerCache.get();
    if (cd && !S.data) { S.data = cd; render(); } else app.innerHTML = '<div class="loading"><div class="spinner"></div>불러오는 중…</div>';
    TM.get('ledger').then(function (d) {
      S.data = d; TM.ledgerCache.set(d);
      render();
    }).catch(function (err) {
      app.innerHTML = '<div class="card center"><div class="banner bad">' + esc(err.message) + '</div><button class="btn ghost" id="retry">다시 시도</button></div>' +
        '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a></p>';
      document.getElementById('retry').onclick = start;
    });
  }

  start();
})(typeof window !== 'undefined' ? window : globalThis);

/* 통계 화면: 참석·쏜 금액·총무·결제 카드 순위 (확정된 식사만 집계해요. 충전금·잔액 순위는 일부러 넣지 않았어요) */
(function (root) {
  'use strict';

  function inPeriod(date, period) {
    return period === 'all' || String(date).slice(0, period.length) === period;
  }

  // 같은 값이면 같은 순위를 줘요. (1, 1, 3 …)
  function ranked(rows, valueOf) {
    var sorted = rows.slice().sort(function (a, b) { return valueOf(b) - valueOf(a) || (a.name < b.name ? -1 : 1); });
    return sorted.map(function (r) {
      var rank = 1 + sorted.filter(function (x) { return valueOf(x) > valueOf(r); }).length;
      var o = Object.assign({}, r);
      o.rank = rank;
      return o;
    });
  }

  function computeStats(meals, period, donations) {
    var done = (meals || []).filter(function (m) { return m.status === 'confirmed' && inPeriod(m.date, period); });
    var att = {}, treat = {}, org = {}, card = {}, plc = {}, noPlace = 0, treatSum = 0, fundSum = 0;
    var total = 0, heads = 0;
    done.forEach(function (m) {
      total += Number(m.total) || 0;
      treatSum += Number(m.treat) || 0; fundSum += Number(m.fundUse) || 0;
      heads += Number(m.count) || 0;
      var used = (m.pay !== undefined ? m.pay : m.total) + (m.treatFrom === 'balance' ? (m.treat || 0) : 0); // 모임통장 카드로 결제한 금액
      (m.checkins || []).forEach(function (c) { att[c.name] = (att[c.name] || 0) + 1; });
      if (m.treat > 0 && m.treater) {
        var t = treat[m.treater] || (treat[m.treater] = { name: m.treater, times: 0, sum: 0 });
        t.times += 1; t.sum += m.treat;
      }
      var pn = String(m.place || '').replace(/\s+/g, ' ').trim();
      if (pn) { // 띄어쓰기·대소문자만 다른 이름은 같은 장소로 묶어요
        var pk = pn.replace(/\s+/g, '').toLowerCase();
        var pr = plc[pk] || (plc[pk] = { name: pn, times: 0, sum: 0, heads: 0, last: '', forms: {} });
        pr.times += 1; pr.sum += Number(m.total) || 0; pr.heads += Number(m.count) || 0; pr.forms[pn] = (pr.forms[pn] || 0) + 1;
        if (String(m.date) > pr.last) { pr.last = String(m.date); pr.name = pn; }
      } else noPlace += 1;
      if (m.organizer) org[m.organizer] = (org[m.organizer] || 0) + 1;
      if (m.card) {
        var c = card[m.card] || (card[m.card] = { name: m.card, times: 0, sum: 0 });
        c.times += 1; c.sum += used;
      }
    });
    // 후원: 결제 담당이 입금을 확인한 것만 세요. '베푼 사람'은 쏜 금액과 후원을 합친 순위예요.
    var dons = (donations || []).filter(function (x) { return x.status === 'confirmed' && inPeriod(x.date, period); });
    var don = {}, give = {}, donTotal = 0;
    dons.forEach(function (x) {
      var a = Number(x.amount) || 0; donTotal += a;
      var r = don[x.name] || (don[x.name] = { name: x.name, times: 0, sum: 0 });
      r.times += 1; r.sum += a;
    });
    Object.keys(treat).forEach(function (k) { give[k] = { name: k, treat: treat[k].sum, don: 0 }; });
    Object.keys(don).forEach(function (k) { (give[k] = give[k] || { name: k, treat: 0, don: 0 }).don = don[k].sum; });
    var n = done.length;
    return {
      donTotal: donTotal,
      donList: dons.slice().sort(function (a, b) { var ka = a.date + '|' + (a.confirmedAt || ''), kb = b.date + '|' + (b.confirmedAt || ''); return ka < kb ? 1 : ka > kb ? -1 : 0; }),
      don: ranked(Object.keys(don).map(function (k) { return don[k]; }), function (r) { return r.sum; }),
      give: ranked(Object.keys(give).map(function (k) { var g = give[k]; g.sum = g.treat + g.don; return g; }), function (r) { return r.sum; }),
      mealCount: n,
      total: total,
      avgHeads: n ? Math.round(heads / n * 10) / 10 : 0,
      perHead: heads ? Math.round(total / heads) : 0,
      att: ranked(Object.keys(att).map(function (k) { return { name: k, v: att[k], pct: n ? Math.round(att[k] / n * 100) : 0 }; }), function (r) { return r.v; }),
      treat: ranked(Object.keys(treat).map(function (k) { return treat[k]; }), function (r) { return r.sum; }),
      noPlace: noPlace,
      treatSum: treatSum, fundSum: fundSum, giveSum: treatSum + fundSum,
      givePct: total ? Math.round((treatSum + fundSum) / total * 100) : 0,
      giveHead: heads ? Math.round((treatSum + fundSum) / heads) : 0,
      place: ranked(Object.keys(plc).map(function (k) { var r = plc[k]; r.avg = Math.round(r.sum / r.times); r.avgHead = r.heads ? Math.round(r.sum / r.heads) : 0; return r; }), function (r) { return r.times * 1e12 + r.sum; }),
      org: ranked(Object.keys(org).map(function (k) { return { name: k, v: org[k] }; }), function (r) { return r.v; }),
      card: ranked(Object.keys(card).map(function (k) { return card[k]; }), function (r) { return r.times * 1e12 + r.sum; })
    };
  }

  // 월·연도 선택지 (예: 2026, 2026-12)
  function periods(meals, donations) {
    var set = {};
    (donations || []).forEach(function (x) {
      if (x.status !== 'confirmed') return;
      set[String(x.date).slice(0, 4)] = true;
      set[String(x.date).slice(0, 7)] = true;
    });
    (meals || []).forEach(function (m) {
      if (m.status !== 'confirmed') return;
      set[String(m.date).slice(0, 4)] = true;
      set[String(m.date).slice(0, 7)] = true;
    });
    return Object.keys(set).sort().reverse();
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { computeStats: computeStats, periods: periods, ranked: ranked }; }
  if (typeof document === 'undefined') return;

  var TM = root.TM, esc = TM.esc, won = TM.won;
  var app = document.getElementById('app');
  var S = { data: null, period: 'all', me: TM.store.get('name') };
  var MEDAL = ['', '🥇', '🥈', '🥉'];
  var SHOW = 10;

  function periodLabel(p) { return p === 'all' ? '전체 기간' : p.length === 4 ? p + '년' : p.replace('-', '년 ') + '월'; }

  // rows: ranked 결과, main(r): 오른쪽 큰 글씨, sub(r): 아래 설명, bar(r): 막대 비율값
  function board(title, rows, main, sub, barOf, empty, unit) {
    var h = '<div class="card"><h2>' + title + '</h2>';
    if (!rows.length) return h + '<div class="empty">' + empty + '</div></div>';
    var shown = rows.slice(0, SHOW);
    var mine = rows.filter(function (r) { return r.name === S.me; })[0];
    if (mine && shown.indexOf(mine) < 0) shown.push(mine);
    var max = Math.max.apply(null, rows.map(barOf)) || 1;
    h += '<ul class="list">' + shown.map(function (r) {
      var isMe = r.name === S.me;
      return '<li class="' + (isMe ? 'me' : '') + '" style="display:block"><div class="stat-line"><div class="who"><span class="rk">' + (MEDAL[r.rank] || r.rank + '위') + '</span>' +
        esc(r.name) + (isMe ? ' (나)' : '') + '</div><div class="amt">' + main(r) + '</div></div>' +
        (sub ? '<div class="stat-line"><span class="meta">' + sub(r) + '</span></div>' : '') +
        '<div class="bar"><i style="width:' + Math.round(barOf(r) / max * 100) + '%"></i></div></li>';
    }).join('') + '</ul>';
    if (rows.length > shown.length) h += '<p class="hint">상위 ' + SHOW + '명만 보여요.' + (mine ? '' : '') + '</p>';
    return h + '</div>';
  }

  function render() {
    var d = S.data;
    var ps = periods(d.meals, d.donations);
    if (S.period !== 'all' && ps.indexOf(S.period) < 0) S.period = 'all';
    var st = computeStats(d.meals, S.period, d.donations);
    var h = '<div class="card"><div class="seg"><select id="period" aria-label="기간">' +
      '<option value="all"' + (S.period === 'all' ? ' selected' : '') + '>전체 기간</option>' +
      ps.map(function (p) { return '<option value="' + p + '"' + (S.period === p ? ' selected' : '') + '>' + periodLabel(p) + '</option>'; }).join('') +
      '</select></div>';
    if (!st.mealCount && !st.donList.length) {
      h += '<div class="empty">아직 확정된 식사가 없어요.</div></div>';
      app.innerHTML = TM.backTop(TM.pageUrl('index.html') + '#ledger', '장부 및 통계') + h + TM.backBottom(TM.pageUrl('index.html') + '#ledger', '장부 및 통계');
      return;
    }
    if (!st.mealCount) h += '<div class="empty" style="margin-top:8px">이 기간에는 확정된 식사가 없어요.</div></div>';
    else h += '<div class="stat-grid" style="margin-top:12px">' +
      '<div><b>' + st.mealCount + '번</b><small>함께한 식사</small></div>' +
      '<div><b>' + won(st.total) + '</b><small>영수증 합계</small></div>' +
      '<div><b>' + st.avgHeads + '명</b><small>식사당 평균 인원</small></div>' +
      '<div><b>' + won(st.perHead) + '</b><small>1인 1회 평균</small></div></div></div>';

    if (st.mealCount && st.giveSum > 0) h += '<div class="card"><h2>🙌 베풂 덕분에</h2><div class="stat-grid">' +
      '<div><b>' + won(st.treatSum) + '</b><small>쏜 금액</small></div>' +
      '<div><b>' + won(st.fundSum) + '</b><small>후원금으로 낸 금액</small></div>' +
      '<div><b>' + st.givePct + '%</b><small>식사비 중 베풂으로 낸 비율</small></div>' +
      '<div><b>' + won(st.giveHead) + '</b><small>1인 1회 평균 아낀 금액</small></div></div></div>';
    if (st.mealCount) h += board('🎾 참석왕', st.att,
      function (r) { return r.v + '회'; },
      function (r) { return '전체 식사의 ' + r.pct + '%'; },
      function (r) { return r.v; }, '아직 참석 기록이 없어요.');
    if (st.mealCount) h += board('🎁 쏜 금액 순위', st.treat,
      function (r) { return won(r.sum); },
      function (r) { return r.times + '번 쐈어요'; },
      function (r) { return r.sum; }, '아직 쏜 사람이 없어요. 첫 번째로 쏴 보세요!');
    if (st.mealCount) h += board('🎽 총무 순위 <span class="count">가장 많이 진 사람</span>', st.org,
      function (r) { return r.v + '회'; },
      null,
      function (r) { return r.v; }, '아직 총무가 기록된 식사가 없어요.');
    if (st.mealCount) {
      h += board('🍽 자주 간 장소', st.place,
        function (r) { return r.times + '회'; },
        function (r) { return '총 ' + won(r.sum) + ' · 1인 평균 ' + won(r.avgHead) + ' · 최근 ' + esc(TM.fmtDate(r.last)); },
        function (r) { return r.times; }, '아직 장소가 기록된 식사가 없어요.', '곳');
      if (st.noPlace) h += '<p class="hint center" style="margin-top:-6px">장소가 없는 예전 기록 ' + st.noPlace + '건은 빼고 셌어요.</p>';
    }
    if (st.mealCount && ((d.settings || {}).cards && d.settings.cards.length || st.card.length)) {
      h += board('💳 결제 카드', st.card,
        function (r) { return r.times + '회'; },
        function (r) { return '결제 ' + won(r.sum); },
        function (r) { return r.times; }, '아직 카드 기록이 없어요.');
    }
    if (st.give.length) h += board('🤝 베푼 사람 <span class="count">쏜 금액 + 후원</span>', st.give,
      function (r) { return won(r.sum); },
      function (r) { return [r.treat ? '쏜 금액 ' + won(r.treat) : '', r.don ? '후원 ' + won(r.don) : ''].filter(Boolean).join(' · '); },
      function (r) { return r.sum; }, '');
    if (st.don.length) h += board('💝 후원 순위', st.don,
      function (r) { return won(r.sum); },
      function (r) { return r.times + '번 후원했어요'; },
      function (r) { return r.sum; }, '');
    if (st.donList.length) {
      h += '<div class="card"><h2>후원 내역 <span class="count">모두 ' + won(st.donTotal) + '</span></h2><ul class="list">' + st.donList.slice(0, 30).map(function (x) {
        return '<li style="display:block"><div class="stat-line"><div class="who">' + esc(x.name) + (x.name === S.me ? ' (나)' : '') + '</div><div class="amt">' + won(x.amount) + '</div></div>' +
          '<div class="stat-line"><span class="meta">' + (x.thanks ? esc(x.thanks) + '님께 고마워요 · ' : '') + esc(TM.fmtDate(x.date)) + (x.reason ? ' · ' + esc(x.reason) : '') + '</span></div></li>';
      }).join('') + '</ul>' + (st.donList.length > 30 ? '<p class="hint">최근 30건만 보여요.</p>' : '') + '</div>';
    } else if (!st.don.length) {
      h += '<div class="card"><h2>💝 후원</h2><div class="empty">아직 후원이 없어요. 홈의 "후원하기"에서 기록할 수 있어요.</div></div>';
    }
    h += '<p class="hint center">확정된 식사만 센 순위예요. 충전금이나 잔액 순위는 따로 보여주지 않아요.</p>';
    app.innerHTML = TM.backTop(TM.pageUrl('index.html') + '#ledger', '장부 및 통계') + h + TM.backBottom(TM.pageUrl('index.html') + '#ledger', '장부 및 통계');
  }

  app.addEventListener('change', function (e) {
    if (e.target.id === 'period') { S.period = e.target.value; render(); }
  });

  function start() {
    app.innerHTML = '<div class="loading"><div class="spinner"></div>불러오는 중…</div>';
    TM.get('ledger').then(function (d) {
      S.data = d;
      var g = document.getElementById('group');
      if (g && d.group) g.textContent = d.group;
      render();
    }).catch(function (err) {
      app.innerHTML = '<div class="card center"><div class="banner bad">' + esc(err.message) + '</div><button class="btn ghost" id="retry">다시 시도</button></div>' +
        '<p class="footer-links"><a href="' + esc(TM.pageUrl('index.html')) + '">처음으로</a></p>';
      document.getElementById('retry').onclick = start;
    });
  }

  start();
})(typeof window !== 'undefined' ? window : globalThis);

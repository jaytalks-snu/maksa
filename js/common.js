/* 공통 도구: API 호출, 금액 계산, 표시 형식 */
(function (root) {
  'use strict';

  var TM = {};

  // ───────── API ─────────
  function apiUrl() {
    var cfg = root.APP_CONFIG || {};
    var u = cfg.API_URL || '';
    if (!/^https:\/\/script\.google\.com\/.+\/exec/.test(u)) {
      throw new Error('config.js 에 Apps Script 웹 앱 URL(…/exec)이 아직 설정되지 않았어요.');
    }
    return u;
  }

  function request(url, opts) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 25000) : null;
    var o = opts || {};
    if (ctrl) o.signal = ctrl.signal;
    return fetch(url, o)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || data.ok !== true) throw new Error((data && data.error) || '요청에 실패했어요.');
        return data;
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw new Error('서버 응답이 너무 늦어요. 잠시 뒤 다시 시도해주세요.');
        if (err instanceof TypeError) throw new Error('네트워크에 연결할 수 없어요.');
        throw err;
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  TM.get = function (action, params) {
    var q = new URLSearchParams(Object.assign({ action: action, _t: Date.now() }, params || {}));
    return request(apiUrl() + '?' + q.toString());
  };

  // 속도: 마지막으로 받은 장부를 이 폰에 저장해 두었다가 다음에 열 때 먼저 보여 줘요. (새 내용은 뒤에서 받아 바꿔요)
  TM.ledgerCache = {
    get: function () { try { var t = localStorage.getItem('tm_ledgerCache'); return t ? JSON.parse(t) : null; } catch (e) { return null; } },
    set: function (d) { try { localStorage.setItem('tm_ledgerCache', JSON.stringify(d)); } catch (e) { /* 저장 공간이 없으면 그냥 건너뛰어요 */ } }
  };

  // text/plain 으로 보내면 브라우저가 사전 요청(CORS preflight)을 하지 않아 Apps Script에서 잘 동작해요.
  TM.post = function (action, body) {
    return request(apiUrl(), {
      method: 'POST',
      redirect: 'follow',
      body: JSON.stringify(Object.assign({ action: action }, body || {}))
    });
  };

  // ───────── 금액 계산 (organizer-backend.gs 의 computeShares_ 와 같은 규칙) ─────────
  // 체크인한 사람끼리 똑같이 나누고, 나눠떨어지지 않는 몇 원은 체크인 순서대로 앞사람부터 1원씩 더 냅니다.
  TM.computeShares = function (total, names) {
    var n = names.length;
    if (n < 1) return null;
    var base = Math.floor(total / n);
    var rest = total - base * n;
    var amounts = {};
    names.forEach(function (nm, i) { amounts[nm] = base + (i < rest ? 1 : 0); });
    return { perPerson: base, remainder: rest, amounts: amounts };
  };

  // 인당 금액 표시: 18,666원 / 나눠떨어지지 않으면 18,666~18,667원
  TM.perPersonText = function (r) {
    return TM.won(r.perPerson) + (r.remainder > 0 ? '~' + TM.won(r.perPerson + 1) : '');
  };

  // 저장된 식사의 인당 금액 표시 (총액·인원·인당 기준 내림값에서 나머지를 되짚어 계산)
  TM.mealPerText = function (m) {
    var pay = m.pay !== undefined ? m.pay : m.total;
    return TM.perPersonText({ perPerson: m.perPerson, remainder: pay - m.perPerson * m.count });
  };

  // 영수증 총액과 쏜 금액 안내 한 줄. 쏜 금액이 없으면 빈 문자열
  TM.treatLine = function (m) {
    if (!m || !(m.treat > 0)) return '';
    if (m.treatFrom === 'balance') {
      return '영수증 ' + TM.won(m.total) + ' 중 ' + TM.esc(m.treater || '누군가') + '님이 ' + TM.won(m.treat) + ' 쏨 (그 분 잔액에서 차감)' + (m.pay > 0 ? ' → 나머지 ' + TM.won(m.pay) + '은 참석자가 나눔' : '');
    }
    return '영수증 ' + TM.won(m.total) + ' 중 ' + TM.esc(m.treater || '누군가') + '님이 ' + TM.won(m.treat) + ' 쏨 → 나눈 금액 ' + TM.won(m.pay);
  };

  // ───────── 영수증 사진 ─────────
  // 폰으로 찍은 큰 사진을 가로·세로 1400px 이하 JPEG으로 줄여서 올립니다. (보통 200~400KB)
  TM.compressImage = function (file, maxSide, quality) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('사진을 읽지 못했어요.')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('사진을 열지 못했어요. 다른 사진을 선택해주세요.')); };
        img.onload = function () {
          var max = maxSide || 1400, w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          var k = Math.min(1, max / Math.max(w, h));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * k));
          c.height = Math.max(1, Math.round(h * k));
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', quality || 0.72));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  // 영수증 사진을 화면 위에 크게 보여줍니다. 아무 데나 누르면 닫혀요.
  TM.showReceipt = function (mealId) {
    var ov = document.createElement('div');
    ov.className = 'receipt-ov';
    ov.innerHTML = '<div class="receipt-box"><p class="hint" style="color:#fff;margin:0 0 8px">영수증을 불러오는 중…</p></div>';
    ov.addEventListener('click', function () { ov.remove(); });
    document.body.appendChild(ov);
    return TM.get('receipt', { id: mealId }).then(function (res) {
      var box = ov.querySelector('.receipt-box');
      var im = document.createElement('img');
      im.alt = '영수증';
      im.src = res.image;
      box.innerHTML = '';
      box.appendChild(im);
      var p = document.createElement('p');
      p.className = 'hint';
      p.style.cssText = 'color:#fff;margin:8px 0 0;text-align:center';
      p.textContent = '아무 곳이나 누르면 닫혀요.';
      box.appendChild(p);
    }).catch(function (e) {
      ov.remove();
      TM.toast(e.message || '영수증을 불러오지 못했어요.', true);
    });
  };

  // (예상) 잔액이 충전 경고 기준 미만인지. 기준은 서버가 계산한 alertAt (없으면 설정한 low)
  TM.isLow = function (balance, settings) {
    var s = settings || {};
    var at = s.alertAt !== undefined ? s.alertAt : (s.low || 0);
    return Number(balance) < Number(at);
  };

  // 아직 충전도 식사도 한 번도 없는 회원(명단에만 있는 분)
  TM.isNew = function (b) {
    return !b || (!Number(b.topup) && !Number(b.used) && !Number(b.pending) && !Number(b.balance));
  };
  // 충전 경고 대상인지: 시작 전 회원은 제외하고, 나머지는 예상 잔액이 기준 미만이면 해당
  TM.lowFor = function (b, settings) {
    return !TM.isNew(b) && TM.isLow(TM.proj(b), settings);
  };

  // 승인 대기분까지 뺀 예상 잔액
  TM.proj = function (b) {
    return b ? (b.projected !== undefined ? b.projected : b.balance) : 0;
  };

  // 마이너스 마감 모드: block(차단) · grace(유예) · allow(허용). 옛 서버 응답(block 만 있음)도 처리
  TM.negMode = function (st) {
    st = st || {};
    return st.negMode || (st.block === false ? 'allow' : 'block');
  };

  // 이 식사로 잔액이 마이너스가 되는 사람을 서버와 같은 규칙으로 나눕니다.
  //  hard: 마감을 막는 사람 (reason: limit=한도 초과 / overdue=충전 기한 지남 / block=차단)
  //  soft: 경고만 하는 사람 (허용 모드, 또는 유예 한도 안)
  TM.shortfalls = function (amounts, bal, st) {
    var mode = TM.negMode(st), hard = [], soft = [];
    var limit = mode === 'grace' ? Number((st && st.negLimit) || 0) : 0;
    var graceDays = Number((st && st.graceDays) || 7);
    Object.keys(amounts).forEach(function (n) {
      var b = (bal || {})[n], p = TM.proj(b), amt = amounts[n], after = p - amt;
      if (after >= 0) return;
      var item = { name: n, proj: p, amount: amt, after: after, negDays: (b && b.negDays) || 0 };
      if (mode === 'grace') {
        if (after < -limit) { item.reason = 'limit'; item.limit = limit; hard.push(item); }
        else if (p < 0 && item.negDays > graceDays) { item.reason = 'overdue'; hard.push(item); }
        else soft.push(item);
      } else if (mode === 'block') { item.reason = 'block'; hard.push(item); }
      else soft.push(item);
    });
    return { hard: hard, soft: soft };
  };

  // 마이너스인 사람의 상태 한 줄: '3일째 · 충전 기한 4일 남음' (유예 모드일 때만 기한 표시)
  TM.negText = function (b, st) {
    if (!b || !(TM.proj(b) < 0)) return '';
    var d = b.negDays || 0, t = d + '일째';
    if (TM.negMode(st) === 'grace') {
      var left = Number((st && st.graceDays) || 7) - d;
      t += left > 0 ? ' · 충전 기한 ' + left + '일 남음' : ' · 충전 기한 지남';
    }
    return t;
  };

  // 지금 예상 잔액으로 몇 번 더 식사할 수 있는지 (한 번 식사 금액을 모르면 null)
  TM.mealsLeft = function (projected, settings) {
    var t = Number((settings && settings.typical) || 0);
    return t > 0 ? Math.max(0, Math.floor(Number(projected) / t)) : null;
  };

  // ───────── 표시 형식 ─────────
  TM.won = function (n) {
    if (n === null || n === undefined || n === '' || isNaN(Number(n))) return '-';
    return Number(n).toLocaleString('ko-KR') + '원';
  };

  TM.esc = function (s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  // 후원 이유 문구: 파트너 최고·감사는 고른 이름을 문장으로 풀어 써요
  TM.donTail = function (x) {
    var r = String(x.reason || ''), t = String(x.thanks || '');
    var m = r.match(/^(내 파트너 최고|감사)(?: · (.*))?$/);
    var extra = m ? (m[2] || '') : r;
    var head = '';
    if (m && m[1] === '내 파트너 최고') head = t ? '내 파트너 ' + t + '님 최고' : '내 파트너 최고';
    else if (m) head = t ? t + '님께 고마워요' : '모두에게 고마워요';
    else if (t) head = t + '님께 고마워요';
    return [head, extra].filter(Boolean).join(' · ');
  };
  TM.fmtDate = function (ymd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd || '');
    if (!m) return ymd || '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number(m[2]) + '월 ' + Number(m[3]) + '일 (' + DOW[d.getDay()] + ')';
  };

  TM.todayYmd = function () {
    var d = new Date();
    var p = function (x) { return String(x).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  TM.timeLeft = function (iso, nowMs) {
    var t = Date.parse(iso);
    if (!isFinite(t)) return '';
    var ms = t - (nowMs === undefined ? Date.now() : nowMs);
    if (ms <= 0) return '곧';
    var mins = Math.ceil(ms / 60000);
    var h = Math.floor(mins / 60);
    var m = mins % 60;
    if (h >= 1) return m ? h + '시간 ' + m + '분' : h + '시간';
    return m + '분';
  };

  var STATUS = {
    open: ['기록 중', 'warn'],
    closed: ['확정 대기', 'warn'],
    disputed: ['이의 접수', 'bad'],
    confirmed: ['확정', 'ok'],
    cancelled: ['취소', '']
  };
  TM.statusBadge = function (s) {
    var v = STATUS[s] || [s, ''];
    return '<span class="badge ' + v[1] + '">' + TM.esc(v[0]) + '</span>';
  };

  var APPROVAL = {
    approved: ['확인', 'ok'],
    auto: ['자동 확인', 'ok'],
    pending: ['대기', ''],
    disputed: ['이의', 'bad']
  };
  TM.approvalBadge = function (a) {
    var v = APPROVAL[a];
    if (!v) return '';
    return '<span class="badge ' + v[1] + '">' + v[0] + '</span>';
  };

  // ───────── 화면 도구 ─────────
  TM.toast = function (msg, isErr) {
    if (typeof document === 'undefined') return;
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(TM._toastTimer);
    TM._toastTimer = setTimeout(function () { el.className = 'toast' + (isErr ? ' err' : ''); }, isErr ? 4200 : 2200);
  };

  // 화면이 보이는 동안만 주기적으로 실행해요. (배터리·요청 수 절약)
  TM.poll = function (fn, ms) {
    var timer = null;
    function tick() {
      if (document.hidden) return;
      Promise.resolve(fn()).catch(function () {});
    }
    function start() { if (!timer) timer = setInterval(tick, ms); }
    function stop() { clearInterval(timer); timer = null; }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop(); else { tick(); start(); }
    });
    start();
    return { stop: stop, start: start };
  };

  TM.store = {
    get: function (k) { try { return localStorage.getItem('tm_' + k) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { localStorage.setItem('tm_' + k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('tm_' + k); } catch (e) {} }
  };

  TM.copy = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy') ? resolve() : reject(new Error('copy failed')); } catch (e) { reject(e); }
      document.body.removeChild(ta);
    });
  };

  // 같은 폴더의 다른 페이지 주소 (GitHub Pages 하위 경로에서도 동작)
  // 각 페이지 맨 위·맨 아래의 이동 버튼 줄: "← 이전"과 "🏠 홈". 이전이 곧 홈이면 "← 홈" 하나만 보여요.
  // 배너(맨 위 초록 띠) 오른쪽의 [← 이전] [🏠 홈]. 이전이 홈이면 [🏠 홈]만 보여요. prevAct는 같은 화면 안에서 쓰는 data-act 버튼용이에요.
  TM.setBanner = function (prevHref, prevLabel, prevAct) {
    var box = document.getElementById('toplinks');
    if (!box) return;
    var home = TM.pageUrl('index.html'), h = '';
    if (prevAct) h += '<button type="button" class="tl-prev" data-act="' + TM.esc(prevAct) + '">← 이전</button>';
    else if (prevHref && prevHref !== home) h += '<a class="tl-prev" href="' + TM.esc(prevHref) + '" title="' + TM.esc(prevLabel || '') + '">← 이전</a>';
    h += '<a class="tl-home" href="' + TM.esc(home) + '">🏠 홈</a>';
    box.innerHTML = h;
  };
  // 위쪽 돌아가기 줄은 없어졌어요(배너로 올라감). 아래쪽 줄만 화면 맨 아래에 그려요.
  TM.navBar = function (prevHref, prevLabel, pos) {
    if (pos !== 'bottom') { TM.setBanner(prevHref, prevLabel); return ''; }
    var home = TM.pageUrl('index.html'), id = 'back-bottom';
    var cls = 'view-head nav-bar nav-bottom';
    if (!prevHref || prevHref === home) return '<div class="' + cls + '"><a class="btn ghost sm" id="' + id + '" href="' + TM.esc(home) + '">← 홈</a></div>';
    return '<div class="' + cls + '"><a class="btn ghost sm" id="' + id + '" href="' + TM.esc(prevHref) + '">← ' + TM.esc(prevLabel) + '</a><a class="btn ghost sm" href="' + TM.esc(home) + '">🏠 홈</a></div>';
  };
  TM.backTop = function (href, label) { return TM.navBar(href, label, 'top'); };
  TM.backBottom = function (href, label) { return TM.navBar(href, label, 'bottom'); };
  TM.pageUrl = function (file, query) {
    var base = location.href.split('#')[0].split('?')[0];
    base = base.substring(0, base.lastIndexOf('/') + 1);
    return base + file + (query ? '?' + query : '');
  };

  // ───────── 앱 설치 QR 창 ─────────
  // 새로 오신 분께 보여 줄 QR 을 지금 보던 화면 위에 띄워요. 다른 페이지로 넘어가지 않아서 입력하던 내용이 그대로 남고, 닫으면 제자리로 돌아와요.
  // QR 그리는 코드는 용량이 커서 이 창을 처음 열 때만 불러와요. data-qr 가 붙은 링크는 어느 화면에서나 이 창을 열어요(실패하면 qr.html 로 넘어가요).
  TM.appUrl = function () { return location.origin + location.pathname.replace(/[^\/]*$/, ''); };
  function loadQrLib() {
    return new Promise(function (resolve, reject) {
      if (typeof qrcode === 'function') return resolve();
      var sc = document.createElement('script');
      sc.src = TM.pageUrl('js/qrcode.js');
      sc.onload = function () { typeof qrcode === 'function' ? resolve() : reject(new Error('qr')); };
      sc.onerror = function () { reject(new Error('qr')); };
      document.head.appendChild(sc);
    });
  }
  TM.closeQr = function () {
    var o = document.getElementById('tm-qr');
    if (o && o.parentNode) o.parentNode.removeChild(o);
  };
  TM.showQr = function () {
    if (document.getElementById('tm-qr')) return Promise.resolve(true);
    var url = TM.appUrl();
    return loadQrLib().then(function () {
      var q = qrcode(0, 'M');
      q.addData(url);
      q.make();
      return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    }).catch(function () { return ''; }).then(function (svg) {
      if (document.getElementById('tm-qr')) return true;
      var o = document.createElement('div');
      o.id = 'tm-qr'; o.className = 'inst-guide'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', '앱 설치 QR');
      var safe = url.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
      o.innerHTML = '<div class="box" style="text-align:center">' +
        '<h3>새로 오신 분께 앱 알려주기</h3>' +
        (svg ? '<div class="qr-box" id="qr-box">' + svg + '</div>' : '<p class="hint" style="margin:0 0 8px">QR을 만들 수 없어요. 아래 주소를 복사해서 보내 주세요.</p>') +
        '<p style="margin:0 0 2px;font-size:17px;font-weight:800">폰 카메라로 이 QR을 찍어 주세요</p>' +
        '<p class="hint" style="margin:0">열린 화면에서 <b>이름을 고르고 참여</b>한 뒤, <b>홈 화면에 추가</b>하면 앱처럼 쓸 수 있어요. (아이폰은 첫 화면의 <b>그림으로 보기</b>를 눌러 보세요.)</p>' +
        '<p class="hint" style="margin:8px 0 0;word-break:break-all">' + safe + '</p>' +
        '<div class="btn-row" style="margin:10px 0 0"><button class="btn ghost" data-qr-copy>주소 복사</button><button class="btn" data-qr-close>닫기</button></div></div>';
      document.body.appendChild(o);
      return true;
    });
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      var open = t.closest('[data-qr]');
      if (open) { e.preventDefault(); TM.showQr(); return; }
      if (t.closest('[data-qr-copy]')) {
        e.preventDefault();
        TM.copy(TM.appUrl()).then(function () { TM.toast('주소를 복사했어요.'); }, function () { TM.toast('복사하지 못했어요.', true); });
        return;
      }
      if (t.closest('[data-qr-close]') || t.id === 'tm-qr') { e.preventDefault(); TM.closeQr(); }
    });
  }

  // ───────── 새 버전 확인 ─────────
  // 홈 화면 앱은 닫아도 메모리에 남아 옛 화면을 그대로 보여줄 때가 있어요. 앱을 열거나 다시 켤 때마다 version.json 을 확인해서,
  // 지금 화면과 다르면 "새 버전이 있어요" 안내를 띄워요. 입력 중인 내용이 사라지지 않도록 저절로 새로고침하지는 않아요.
  // 업데이트할 때마다 version.json 의 v 와 아래 숫자를 같은 값으로 올려요.
  TM.VERSION = '106';
  var lastCheck = 0;
  TM.checkVersion = function (force) {
    if (typeof document === 'undefined' || typeof fetch !== 'function') return Promise.resolve(false);
    var now = Date.now();
    if (!force && now - lastCheck < 60000) return Promise.resolve(false); // 1분에 한 번만
    lastCheck = now;
    var url = TM.pageUrl('version.json', 't=' + now);
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      var v = j && j.v ? String(j.v) : '';
      if (!v || v === TM.VERSION || document.getElementById('tm-update')) return false;
      // 입력 중이거나 쓰던 내용이 없으면 안내 없이 바로 새로고침해요. (같은 버전으로는 한 번만 시도해서 반복되지 않게 해요)
      if (canAutoReload() && TM.autoReload(v)) return true;
      var bar = document.createElement('div');
      bar.id = 'tm-update';
      bar.className = 'upd';
      bar.setAttribute('role', 'status');
      bar.innerHTML = '<span>새 버전이 있어요.</span><button type="button" data-upd="go">새로고침</button><button type="button" data-upd="x" class="ghost">나중에</button>';
      bar.addEventListener('click', function (e) {
        var b = e.target.closest('[data-upd]');
        if (!b) return;
        if (b.getAttribute('data-upd') === 'x') { bar.remove(); return; }
        TM.reloadFresh();
      });
      document.body.appendChild(bar);
      return true;
    }).catch(function () { return false; });
  };
  function canAutoReload() {
    try {
      var ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return false;
      var fields = document.querySelectorAll('textarea, input[type=text], input[type=tel], input[type=email], input[type=number], input[type=password], input:not([type])');
      for (var i = 0; i < fields.length; i++) if (fields[i].value && fields[i].type !== 'hidden') return false; // 쓰던 내용이 있으면 안내만 해요
      if (document.querySelector('.busy-btn, .inst-guide')) return false; // 처리 중이거나 안내창을 보는 중이면 기다려요
    } catch (e) { return false; }
    return true;
  }
  TM.autoReload = function (v) {
    try {
      if (sessionStorage.getItem('tm_autoReloaded') === v) return false; // 이미 한 번 시도했으면 안내만
      sessionStorage.setItem('tm_autoReloaded', v);
    } catch (e) { return false; }
    TM.reloadFresh();
    return true;
  };
  // 낡은 임시 저장분을 비우고 새로 불러와요
  TM.reloadFresh = function () {
    var done = function () { try { location.reload(); } catch (e) {} };
    try {
      if (typeof caches !== 'undefined' && caches.keys) { caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }).then(done, done); return; }
    } catch (e) {}
    done();
  };
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    var startCheck = function () {
      // 화면 아래 작은 글씨로 버전 표시 (지금 최신인지 확인할 때 쓰세요)
      if (document.body && !document.getElementById('tm-ver')) {
        var v = document.createElement('div');
        v.id = 'tm-ver'; v.className = 'ver'; v.textContent = '버전 ' + TM.VERSION;
        document.body.appendChild(v);
      }
      TM.checkVersion(true);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startCheck); else startCheck();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') TM.checkVersion(false); });
    window.addEventListener('pageshow', function (e) { if (e.persisted) TM.checkVersion(false); });
  }

  root.TM = TM;
  if (typeof module !== 'undefined' && module.exports) module.exports = TM;
})(typeof window !== 'undefined' ? window : globalThis);

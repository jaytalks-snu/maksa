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
    return TM.perPersonText({ perPerson: m.perPerson, remainder: m.total - m.perPerson * m.count });
  };

  // (예상) 잔액이 충전 경고 기준 미만인지. 기준은 서버가 계산한 alertAt (없으면 설정한 low)
  TM.isLow = function (balance, settings) {
    var s = settings || {};
    var at = s.alertAt !== undefined ? s.alertAt : (s.low || 0);
    return Number(balance) < Number(at);
  };

  // 승인 대기분까지 뺀 예상 잔액
  TM.proj = function (b) {
    return b ? (b.projected !== undefined ? b.projected : b.balance) : 0;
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
    open: ['체크인 중', 'warn'],
    closed: ['승인 대기', 'warn'],
    disputed: ['이의 접수', 'bad'],
    confirmed: ['확정', 'ok'],
    cancelled: ['취소', '']
  };
  TM.statusBadge = function (s) {
    var v = STATUS[s] || [s, ''];
    return '<span class="badge ' + v[1] + '">' + TM.esc(v[0]) + '</span>';
  };

  var APPROVAL = {
    approved: ['승인', 'ok'],
    auto: ['자동 승인', 'ok'],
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
  TM.pageUrl = function (file, query) {
    var base = location.href.split('#')[0].split('?')[0];
    base = base.substring(0, base.lastIndexOf('/') + 1);
    return base + file + (query ? '?' + query : '');
  };

  root.TM = TM;
  if (typeof module !== 'undefined' && module.exports) module.exports = TM;
})(typeof window !== 'undefined' ? window : globalThis);

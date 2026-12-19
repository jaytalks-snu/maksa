/**
 * 테니스 모임 식사 정산 — 백엔드 (Google Apps Script)
 *
 * 구글 시트에 연결된(컨테이너 바인딩) Apps Script에 이 파일 전체를 붙여넣으세요.
 * 처음 한 번 setup() 을 실행하면 '설정/명단/식사/참석' 탭이 만들어집니다.
 *
 * 흐름
 *   각자 모임통장에 미리 충전(총무가 입금 확인 후 '충전' 기록) → 잔액이 쌓임
 *   식사: 총무가 시작 → 참석자 QR 체크인 → 총무가 총액 입력 후 마감
 *   → 참석자가 각자 금액을 보고 승인/이의 → 전원 승인 또는 대기시간 경과 시 확정 → 잔액에서 차감
 *   잔액이 기준 이하가 되면 이메일 주소가 있는 사람에게 충전 안내 메일을 보냅니다.
 *   (식사가 확정되는 순간 + 1시간마다 확인. 1시간 확인은 setupReminders() 를 한 번 실행하면 켜집니다.)
 */

var TZ = 'Asia/Seoul';

var SHEET_NAMES = { settings: '설정', members: '명단', meals: '식사', checkins: '참석', topups: '충전' };

var SET_KEYS = {
  pin: '총무PIN',
  hours: '승인대기시간(시간)',
  group: '모임이름',
  topup: '기본충전액(원)',
  low: '충전알림기준(원)',
  note: '충전안내문구',
  remind: '이메일알림',
  days: '재알림간격(일)',
  site: '사이트주소'
};

var MEAL_COLS = [
  ['id', 'ID'], ['date', '날짜'], ['place', '장소'], ['memo', '메모'], ['status', '상태'],
  ['total', '총액'], ['count', '인원'], ['perPerson', '인당금액'],
  ['createdAt', '생성시각'], ['closedAt', '마감시각'], ['autoConfirmAt', '자동확정시각'],
  ['confirmedAt', '확정시각'], ['confirmedBy', '확정방식']
];
var CHECKIN_COLS = [
  ['mealId', '식사ID'], ['name', '이름'], ['checkedInAt', '체크인시각'], ['amount', '금액'],
  ['approval', '승인'], ['respondedAt', '응답시각'], ['reason', '이의사유']
];
var MEMBER_COLS = [['name', '이름'], ['active', '활성'], ['note', '비고'], ['email', '이메일'], ['remindedAt', '알림보낸시각']];
var TOPUP_COLS = [
  ['id', 'ID'], ['date', '날짜'], ['name', '이름'], ['amount', '금액'], ['memo', '메모'],
  ['recordedAt', '기록시각'], ['status', '상태']
];

// 시각/날짜처럼 글자 그대로 보관할 열 (시트가 마음대로 날짜로 바꾸지 못하게 함)
var TEXT_COLS = {
  meals: ['id', 'date', 'createdAt', 'closedAt', 'autoConfirmAt', 'confirmedAt'],
  checkins: ['mealId', 'checkedInAt', 'respondedAt'],
  topups: ['id', 'date', 'recordedAt'],
  members: ['remindedAt']
};

var _sheets = null;

// ───────────────────────── 시트 준비 ─────────────────────────

function setup() {
  _sheets = null;
  sheets_();
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast('시트 준비 완료! "설정" 탭에서 총무PIN을 확인하세요.', '식사 정산', 8);
  } catch (e) {}
}

function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('식사 정산')
      .addItem('초기 설정(시트 만들기)', 'setup')
      .addItem('충전 알림 메일 켜기(1시간마다 확인)', 'setupReminders')
      .addToUi();
  } catch (e) {}
}

function sheets_() {
  if (_sheets) return _sheets;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = {};
  var defs = {
    settings: null,
    members: MEMBER_COLS,
    meals: MEAL_COLS,
    checkins: CHECKIN_COLS,
    topups: TOPUP_COLS
  };
  Object.keys(defs).forEach(function (k) {
    var sh = ss.getSheetByName(SHEET_NAMES[k]);
    var created = false;
    if (!sh) {
      sh = ss.insertSheet(SHEET_NAMES[k]);
      created = true;
    }
    if (created) {
      if (k === 'settings') {
        sh.getRange(1, 1, 1, 3).setValues([['항목', '값', '설명']]);
        sh.getRange(2, 2, 1, 1).setNumberFormat('@');
        sh.getRange(2, 1, 9, 3).setValues([
          [SET_KEYS.pin, String(Math.floor(100000 + Math.random() * 900000)), '총무 페이지 로그인용 번호입니다. 마음대로 바꿔도 돼요.'],
          [SET_KEYS.hours, 24, '마감 후 이 시간 안에 이의가 없으면 자동으로 확정됩니다.'],
          [SET_KEYS.group, '테니스 모임', '화면 위에 표시되는 이름'],
          [SET_KEYS.topup, 50000, '충전 기록을 할 때 처음 채워지는 금액이에요.'],
          [SET_KEYS.low, 30000, '잔액이 이 금액 이하이면 충전하라고 안내해요. 보통 한 번 식사 금액쯤으로 두면 마이너스가 되기 전에 알려줘요.'],
          [SET_KEYS.note, '', '충전 안내에 붙는 문구예요. 예) 카카오뱅크 모임통장으로 5만 원 보내주세요.'],
          [SET_KEYS.remind, '켜짐', '켜짐이면 잔액이 기준 이하인 사람에게 이메일로 충전을 안내해요. (명단 탭에 이메일이 있는 사람만) 끄려면 꺼짐.'],
          [SET_KEYS.days, 7, '충전하지 않은 채로 이 일수가 지나면 한 번 더 알려줘요.'],
          [SET_KEYS.site, '', '메일에 넣을 장부 주소예요. 예) https://계정.github.io/저장소이름/ (비워도 돼요)']
        ]);
        sh.setColumnWidth(1, 160);
        sh.setColumnWidth(2, 140);
        sh.setColumnWidth(3, 480);
      } else {
        var cols = defs[k];
        sh.getRange(1, 1, 1, cols.length).setValues([cols.map(function (c) { return c[1]; })]);
        sh.setFrozenRows(1);
        (TEXT_COLS[k] || []).forEach(function (key) {
          var idx = colIndex_(cols, key);
          sh.getRange(2, idx + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
        });
      }
      sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#e8efe6');
    }
    out[k] = sh;
  });
  if (out.members.getRange(1, 4).getValue() === '') {
    out.members.getRange(1, 1, 1, MEMBER_COLS.length).setValues([MEMBER_COLS.map(function (c) { return c[1]; })]);
  }
  _sheets = out;
  return out;
}

function colIndex_(cols, key) {
  for (var i = 0; i < cols.length; i++) if (cols[i][0] === key) return i;
  return -1;
}

// ───────────────────────── 시트 읽기/쓰기 ─────────────────────────

function norm_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
  if (typeof v === 'string') return v.trim();
  return v;
}

function readTable_(sh, cols) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var row = vals[i];
    if (row.join('') === '') continue;
    var o = { _row: i + 2 };
    for (var j = 0; j < cols.length; j++) {
      var key = cols[j][0];
      var v = row[j];
      if (key === 'date' && v instanceof Date) o[key] = Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
      else if (key === 'id' || key === 'mealId' || key === 'name') o[key] = String(norm_(v));
      else o[key] = norm_(v);
    }
    out.push(o);
  }
  return out;
}

function rowValues_(cols, obj) {
  return cols.map(function (c) {
    var v = obj[c[0]];
    return v === undefined || v === null ? '' : v;
  });
}

function writeRow_(sh, cols, obj) {
  sh.getRange(obj._row, 1, 1, cols.length).setValues([rowValues_(cols, obj)]);
}

function appendRow_(sh, cols, obj) {
  var row = sh.getLastRow() + 1;
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500);
  sh.getRange(row, 1, 1, cols.length).setValues([rowValues_(cols, obj)]);
  obj._row = row;
  return obj;
}

function getSettings_() {
  var sh = sheets_().settings;
  var last = sh.getLastRow();
  var map = {};
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (r) {
      map[String(r[0]).trim()] = r[1];
    });
  }
  var hours = Number(map[SET_KEYS.hours]);
  var topup = Number(map[SET_KEYS.topup]);
  var low = map[SET_KEYS.low] === '' || map[SET_KEYS.low] === undefined ? 0 : Number(map[SET_KEYS.low]);
  return {
    pin: String(map[SET_KEYS.pin] === undefined ? '' : map[SET_KEYS.pin]).trim(),
    hours: isFinite(hours) && hours > 0 ? hours : 24,
    group: String(map[SET_KEYS.group] || '테니스 모임'),
    topup: isFinite(topup) && topup > 0 ? Math.round(topup) : 50000,
    low: isFinite(low) ? Math.round(low) : 0,
    note: String(map[SET_KEYS.note] || ''),
    remind: ['꺼짐', 'OFF', 'FALSE', 'N', '0'].indexOf(String(map[SET_KEYS.remind] === undefined ? '' : map[SET_KEYS.remind]).trim().toUpperCase()) < 0,
    remindDays: isFinite(Number(map[SET_KEYS.days])) && Number(map[SET_KEYS.days]) > 0 ? Number(map[SET_KEYS.days]) : 7,
    site: (function (u) { u = String(u || '').trim(); return u && u.slice(-1) !== '/' ? u + '/' : u; })(map[SET_KEYS.site])
  };
}

function publicSettings_(st) {
  var r = risk_(st);
  return { hours: st.hours, topup: st.topup, low: st.low, note: st.note, typical: r.typical, alertAt: r.alertAt };
}

/**
 * 충전 경고 기준. 최근 5번 식사(확정·승인대기) 중 가장 큰 1인 금액을 '한 번 식사 금액'(typical)으로 보고,
 * 예상 잔액이 그 2배 이하(= 남은 식사 2번 이하)가 되면 경고합니다. 설정한 기준액보다 낮아지진 않아요.
 * 식사 금액이 커지면 경고도 자동으로 더 일찍 갑니다.
 */
function risk_(st) {
  var meals = readTable_(sheets_().meals, MEAL_COLS)
    .filter(function (m) { return (m.status === 'confirmed' || m.status === 'closed') && Number(m.perPerson) > 0; })
    .sort(function (a, b) { var ka = a.date + '|' + a.createdAt, kb = b.date + '|' + b.createdAt; return ka < kb ? 1 : ka > kb ? -1 : 0; })
    .slice(0, 5);
  var typical = 0;
  meals.forEach(function (m) { typical = Math.max(typical, Number(m.perPerson) + (Number(m.total) % Number(m.count) ? 1 : 0)); });
  return { typical: typical, alertAt: Math.max(st.low, typical * 2) };
}

// ───────────────────────── 계산 ─────────────────────────

/**
 * 총액을 체크인한 사람끼리 똑같이 나눕니다. 나눠떨어지지 않는 몇 원은
 * 체크인 순서대로 앞의 사람부터 1원씩 더 내서, 사람별 금액의 합이 총액과 정확히 같습니다.
 * 프런트(js/common.js)의 computeShares 와 같은 계산입니다.
 */
function computeShares_(total, names) {
  var n = names.length;
  if (n < 1) fail_('체크인한 사람이 없어요.');
  var base = Math.floor(total / n);
  var rest = total - base * n;
  var amounts = {};
  names.forEach(function (nm, i) { amounts[nm] = base + (i < rest ? 1 : 0); });
  return { perPerson: base, remainder: rest, amounts: amounts };
}

/** 사람별 충전·사용·잔액. 잔액은 '확정된' 식사만 빼고, 예상 잔액(projected)은 승인 대기 중인 식사까지 뺍니다. */
function balances_() {
  var S = sheets_();
  var bal = {};
  function row(nm) {
    if (!bal[nm]) bal[nm] = { topup: 0, used: 0, balance: 0, pending: 0, projected: 0 };
    return bal[nm];
  }
  activeMembers_().forEach(row);
  readTable_(S.topups, TOPUP_COLS).forEach(function (t) {
    if (t.status === 'cancelled' || !t.name) return;
    row(t.name).topup += Number(t.amount) || 0;
  });
  var confirmed = {}, waiting = {};
  readTable_(S.meals, MEAL_COLS).forEach(function (m) {
    if (m.status === 'confirmed') confirmed[m.id] = true;
    else if (m.status === 'closed') waiting[m.id] = true;
  });
  readTable_(S.checkins, CHECKIN_COLS).forEach(function (c) {
    if (confirmed[c.mealId]) row(c.name).used += Number(c.amount) || 0;
    else if (waiting[c.mealId]) row(c.name).pending += Number(c.amount) || 0;
  });
  Object.keys(bal).forEach(function (k) {
    bal[k].balance = bal[k].topup - bal[k].used;
    bal[k].projected = bal[k].balance - bal[k].pending; // 승인 대기 중인 식사까지 뺀 예상 잔액
  });
  return bal;
}

// ───────────────────────── 충전 알림 메일 ─────────────────────────

function validEmail_(e) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim());
}

function maskEmail_(e) {
  var at = String(e).indexOf('@');
  return at < 1 ? '***' : String(e).charAt(0) + '***' + String(e).slice(at);
}

function reminderMail_(name, bal, st, r) {
  var projected = bal.projected;
  var lines = [name + '님, 안녕하세요.', ''];
  if (projected < 0) {
    lines.push('모임통장 장부상 내 예상 잔액이 ' + won_(projected) + '로 마이너스예요. 지금 바로 ' + won_(st.topup) + ' 충전해 주세요. (마이너스는 다른 회원의 충전금을 쓰는 거라 꼭 필요해요.)');
  } else {
    lines.push('모임통장 장부상 내 예상 잔액이 ' + won_(projected) + '예요. 식사 ' + (r.typical > 0 ? Math.max(0, Math.floor(projected / r.typical)) + '번' : '몇 번') + ' 정도 남았어요. 다음 식사 전에 ' + won_(st.topup) + ' 충전해 주세요.');
  }
  if (bal.pending > 0) lines.push('(승인 대기 중인 식사 ' + won_(bal.pending) + ' 포함)');
  if (st.note) lines.push('', st.note);
  if (st.site) lines.push('', '내 잔액·식사 내역: ' + st.site + 'ledger.html');
  lines.push('', '충전하면 총무가 입금을 확인해서 기록하고, 그러면 잔액에 반영돼요. 이미 충전하셨다면 이 메일은 무시해 주세요.');
  return {
    subject: '[' + st.group + '] ' + (projected < 0 ? '⚠ 잔액 마이너스 - 지금 충전해 주세요' : '모임통장 충전 부탁드려요') + ' (예상 잔액 ' + won_(projected) + ')',
    body: lines.join('\n')
  };
}

function won_(n) {
  var v = Math.round(Number(n) || 0);
  var neg = v < 0;
  var str = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + str + '원';
}

/**
 * 예상 잔액(승인 대기 포함)이 경고 기준 이하인 사람에게 충전 안내 메일을 보냅니다.
 *  - 이메일이 있고, 충전 기록이나 사용 기록이 한 번이라도 있는 활성 회원만
 *  - 보통은 '재알림간격(일)'마다, 다음 식사에 마이너스가 될 정도(예상 잔액 < 한 번 식사 금액)면 하루마다 다시 안내
 *  - 이메일이 없거나 보내지 못한 위험 회원이 있으면 총무(스크립트 소유자)에게 메일로 알림
 *  - 충전해서 기준 위로 올라가면 보낸 기록을 지워, 다음에 다시 내려가면 바로 안내
 * clearOnly 가 true 면 메일은 보내지 않고 기록 정리만 합니다.
 */
function remindLow_(clearOnly) {
  var st = getSettings_();
  var r = risk_(st);
  var sh = sheets_().members;
  var members = readTable_(sh, MEMBER_COLS).filter(function (m) { return m.name && isActive_(m.active); });
  var bal = balances_();
  var now = Date.now();
  var sent = [], unreached = [];
  members.forEach(function (m) {
    var b = bal[m.name];
    if (!b) return;
    if (b.projected >= r.alertAt) { // 기준과 같으면(방금 충전해서 딱 2회분) 경고하지 않음
      if (m.remindedAt) {
        m.remindedAt = '';
        writeRow_(sh, MEMBER_COLS, m);
      }
      return;
    }
    if (clearOnly || !st.remind) return;
    if (b.topup === 0 && b.used === 0) return; // 아직 충전도 식사도 없는 새 회원
    var urgent = r.typical > 0 ? b.projected < r.typical : b.projected < 0;
    var gap = (urgent ? 1 : st.remindDays) * 86400000;
    var last = m.remindedAt ? Date.parse(m.remindedAt) : NaN;
    if (isFinite(last) && now - last < gap) return;
    if (!validEmail_(m.email)) {
      unreached.push({ name: m.name, projected: b.projected, why: '이메일 없음' });
      m.remindedAt = nowIso_(now);
      writeRow_(sh, MEMBER_COLS, m);
      return;
    }
    var mail = reminderMail_(m.name, b, st, r);
    try {
      MailApp.sendEmail({ to: String(m.email).trim(), subject: mail.subject, body: mail.body, name: st.group });
    } catch (e) {
      unreached.push({ name: m.name, projected: b.projected, why: '메일 발송 실패' });
      return; // 권한·하루 발송 한도 문제 등은 다음 확인 때 다시 시도
    }
    m.remindedAt = nowIso_(now);
    writeRow_(sh, MEMBER_COLS, m);
    sent.push(m.name);
  });
  if (!clearOnly && st.remind && (sent.length || unreached.length)) notifyOrganizer_(st, sent, unreached, bal);
  return sent;
}

/** 위험 회원에게 안내를 보냈거나 보내지 못했을 때, 총무(스크립트 소유자)에게도 알려 줍니다. */
function notifyOrganizer_(st, sent, unreached, bal) {
  try {
    var to = typeof Session !== 'undefined' ? Session.getEffectiveUser().getEmail() : '';
    if (!validEmail_(to)) return;
    var lines = [];
    if (unreached.length) {
      lines.push('아래 분은 충전 안내를 직접 보내지 못했어요. 단톡방에서 직접 알려 주세요.');
      unreached.forEach(function (u) { lines.push('· ' + u.name + ' (예상 잔액 ' + won_(u.projected) + ', ' + u.why + ')'); });
      lines.push('');
    }
    if (sent.length) {
      lines.push('충전 안내 메일을 보낸 분:');
      sent.forEach(function (nm) { lines.push('· ' + nm + ' (예상 잔액 ' + won_(bal[nm].projected) + ')'); });
    }
    MailApp.sendEmail({ to: to, subject: '[' + st.group + '] 충전이 필요한 회원이 있어요', body: lines.join('\n'), name: st.group });
  } catch (e) {}
}

/** 1시간마다 실행: 기한이 지난 식사를 확정하고(→ 알림 확인), 남은 알림도 확인합니다. */
function hourlyTick() {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    _sheets = null;
    sheets_();
    settleDue_();
    remindLow_();
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/** 처음 한 번 실행하면 1시간마다 hourlyTick 이 돌아요. (여러 번 실행해도 하나만 유지) */
function setupReminders() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'hourlyTick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('hourlyTick').timeBased().everyHours(1).create();
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast('충전 알림 확인이 켜졌어요. (1시간마다)', '식사 정산', 8);
  } catch (e) {}
}

// ───────────────────────── 공통 도구 ─────────────────────────

function fail_(msg) {
  var e = new Error(msg);
  e.user = true;
  throw e;
}

function nowIso_(ms) {
  return Utilities.formatDate(new Date(ms === undefined ? Date.now() : ms), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function today_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function isActive_(v) {
  if (v === false) return false;
  var s = String(v).trim().toUpperCase();
  return !(s === 'FALSE' || s === 'N' || s === '0' || s === 'NO');
}

function activeMembers_() {
  return readTable_(sheets_().members, MEMBER_COLS)
    .filter(function (m) { return m.name && isActive_(m.active); })
    .map(function (m) { return m.name; });
}

/** 이메일 주소는 공개하지 않고, 등록 여부만 알려줍니다. */
function emailFlags_() {
  var out = {};
  readTable_(sheets_().members, MEMBER_COLS).forEach(function (m) {
    if (m.name && isActive_(m.active) && validEmail_(m.email)) out[m.name] = true;
  });
  return out;
}

function allMemberNames_() {
  return readTable_(sheets_().members, MEMBER_COLS)
    .filter(function (m) { return m.name; })
    .map(function (m) { return m.name; });
}

function requirePin_(p) {
  var pin = getSettings_().pin;
  if (!pin || String(p.pin === undefined ? '' : p.pin).trim() !== pin) fail_('PIN이 올바르지 않아요.');
}

function findMeal_(id) {
  if (!id) fail_('식사 정보가 없어요. QR을 다시 찍어주세요.');
  var meals = readTable_(sheets_().meals, MEAL_COLS);
  for (var i = 0; i < meals.length; i++) if (meals[i].id === id) return meals[i];
  fail_('식사 기록을 찾을 수 없어요.');
}

function mealCheckins_(id) {
  return readTable_(sheets_().checkins, CHECKIN_COLS)
    .filter(function (c) { return c.mealId === id; })
    .sort(function (a, b) { return String(a.checkedInAt) < String(b.checkedInAt) ? -1 : 1; });
}

function view_(meal, cks) {
  return {
    id: meal.id,
    date: meal.date,
    place: meal.place,
    memo: meal.memo,
    status: meal.status,
    total: Number(meal.total) || 0,
    count: Number(meal.count) || 0,
    perPerson: Number(meal.perPerson) || 0,
    createdAt: meal.createdAt,
    closedAt: meal.closedAt,
    autoConfirmAt: meal.autoConfirmAt,
    confirmedAt: meal.confirmedAt,
    confirmedBy: meal.confirmedBy,
    treater: String(meal.confirmedBy || '').indexOf('treat:') === 0 ? String(meal.confirmedBy).slice(6) : '',
    checkins: cks.map(function (c) {
      return {
        name: c.name,
        checkedInAt: c.checkedInAt,
        amount: c.amount === '' ? null : Number(c.amount),
        approval: c.approval || '',
        respondedAt: c.respondedAt,
        reason: c.reason || ''
      };
    })
  };
}

function viewMeal_(id) {
  var meal = findMeal_(id);
  return view_(meal, mealCheckins_(id));
}

// ───────────────────────── 확정 처리 ─────────────────────────

function confirmMeal_(meal, how, now) {
  meal.status = 'confirmed';
  meal.confirmedAt = nowIso_(now);
  meal.confirmedBy = how;
  writeRow_(sheets_().meals, MEAL_COLS, meal);
  try {
    remindLow_(); // 이 식사로 잔액이 기준 이하가 된 사람에게 바로 안내
  } catch (e) {
    // 메일 문제로 확정 처리가 멈추면 안 되므로 조용히 넘어갑니다.
  }
}

/** 마감된(closed) 식사 하나를 검사해서 확정/이의 상태로 바꿉니다. */
function settleMeal_(meal, cks, now) {
  if (meal.status !== 'closed') return false;
  var S = sheets_();
  if (cks.some(function (c) { return c.approval === 'disputed'; })) {
    meal.status = 'disputed';
    writeRow_(S.meals, MEAL_COLS, meal);
    return true;
  }
  var pending = cks.filter(function (c) { return c.approval === 'pending'; });
  if (!pending.length) {
    confirmMeal_(meal, 'all', now);
    return true;
  }
  if (meal.autoConfirmAt && now >= Date.parse(meal.autoConfirmAt)) {
    pending.forEach(function (c) {
      c.approval = 'auto';
      c.respondedAt = nowIso_(now);
      writeRow_(S.checkins, CHECKIN_COLS, c);
    });
    confirmMeal_(meal, 'auto', now);
    return true;
  }
  return false;
}

/** 요청이 올 때마다 기한이 지난 식사를 자동 확정합니다. (별도 트리거 불필요) */
function settleDue_() {
  var S = sheets_();
  var now = Date.now();
  var closed = readTable_(S.meals, MEAL_COLS).filter(function (m) { return m.status === 'closed'; });
  if (!closed.length) return;
  var all = readTable_(S.checkins, CHECKIN_COLS);
  closed.forEach(function (m) {
    settleMeal_(m, all.filter(function (c) { return c.mealId === m.id; }), now);
  });
}

// ───────────────────────── 읽기 요청 (GET) ─────────────────────────

var GET_ACTIONS = {
  config: function () {
    var st = getSettings_();
    return { group: st.group, settings: publicSettings_(st), members: activeMembers_(), serverNow: nowIso_() };
  },

  meal: function (p) {
    var st = getSettings_();
    return {
      group: st.group,
      settings: publicSettings_(st),
      members: activeMembers_(),
      meal: viewMeal_(p.id),
      balances: balances_(),
      serverNow: nowIso_()
    };
  },

  ledger: function () {
    var S = sheets_();
    var st = getSettings_();
    var meals = readTable_(S.meals, MEAL_COLS).filter(function (m) { return m.status !== 'cancelled'; });
    var cks = readTable_(S.checkins, CHECKIN_COLS);
    var views = meals
      .map(function (m) {
        var mine = cks
          .filter(function (c) { return c.mealId === m.id; })
          .sort(function (a, b) { return String(a.checkedInAt) < String(b.checkedInAt) ? -1 : 1; });
        return view_(m, mine);
      })
      .sort(function (a, b) {
        var ka = a.date + '|' + a.createdAt;
        var kb = b.date + '|' + b.createdAt;
        return ka < kb ? 1 : ka > kb ? -1 : 0;
      });
    var topups = readTable_(S.topups, TOPUP_COLS)
      .filter(function (t) { return t.status !== 'cancelled' && t.name; })
      .sort(function (a, b) {
        var ka = a.date + '|' + a.recordedAt;
        var kb = b.date + '|' + b.recordedAt;
        return ka < kb ? 1 : ka > kb ? -1 : b._row - a._row; // 같은 시각이면 나중에 적은 줄이 먼저
      })
      .map(function (t) {
        return { id: t.id, date: t.date, name: t.name, amount: Number(t.amount) || 0, memo: t.memo || '', recordedAt: t.recordedAt };
      });
    return {
      group: st.group,
      settings: publicSettings_(st),
      members: activeMembers_(),
      meals: views,
      topups: topups,
      balances: balances_(),
      hasEmail: emailFlags_(),
      serverNow: nowIso_()
    };
  }
};

// ───────────────────────── 쓰기 요청 (POST) ─────────────────────────

var POST_ACTIONS = {
  verify: function (p) {
    requirePin_(p);
    return {};
  },

  createMeal: function (p) {
    requirePin_(p);
    var date = String(p.date || today_()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail_('날짜 형식이 올바르지 않아요.');
    var meal = {
      id: Utilities.getUuid().replace(/-/g, '').slice(0, 8),
      date: date,
      place: String(p.place || '').trim().slice(0, 40),
      memo: String(p.memo || '').trim().slice(0, 100),
      status: 'open',
      total: '',
      count: '',
      perPerson: '',
      createdAt: nowIso_(),
      closedAt: '',
      autoConfirmAt: '',
      confirmedAt: '',
      confirmedBy: ''
    };
    appendRow_(sheets_().meals, MEAL_COLS, meal);
    return { meal: view_(meal, []) };
  },

  checkin: function (p) {
    var meal = findMeal_(p.mealId);
    if (meal.status !== 'open') fail_('이미 마감된 식사예요. 총무에게 말해주세요.');
    var name = String(p.name || '').trim();
    if (activeMembers_().indexOf(name) < 0) fail_('명단에 없는 이름이에요.');
    var cks = mealCheckins_(meal.id);
    if (cks.some(function (c) { return c.name === name; })) {
      return { meal: view_(meal, cks), already: true };
    }
    appendRow_(sheets_().checkins, CHECKIN_COLS, {
      mealId: meal.id, name: name, checkedInAt: nowIso_(), amount: '', approval: '', respondedAt: '', reason: ''
    });
    return { meal: viewMeal_(meal.id) };
  },

  removeCheckin: function (p) {
    requirePin_(p);
    var meal = findMeal_(p.mealId);
    if (meal.status !== 'open') fail_('마감된 식사에서는 뺄 수 없어요. 먼저 "다시 열기"를 눌러주세요.');
    var name = String(p.name || '').trim();
    var target = mealCheckins_(meal.id).filter(function (c) { return c.name === name; })[0];
    if (target) sheets_().checkins.deleteRow(target._row);
    return { meal: viewMeal_(meal.id) };
  },

  closeMeal: function (p) {
    requirePin_(p);
    var S = sheets_();
    var st = getSettings_();
    var meal = findMeal_(p.mealId);
    if (meal.status !== 'open') fail_('이미 마감된 식사예요.');
    var total = Math.round(Number(p.total));
    if (!isFinite(total) || total <= 0 || total > 100000000) fail_('총액을 올바르게 입력해주세요.');
    var cks = mealCheckins_(meal.id);
    var names = cks.map(function (c) { return c.name; });
    var res = computeShares_(total, names);
    var now = Date.now();

    // 이 식사로 잔액이 마이너스가 되는 사람이 있으면 먼저 충전을 받도록 막습니다. (총무가 force 로 넘길 수는 있어요)
    var bal = balances_();
    var short = names.filter(function (nm) {
      return ((bal[nm] || { projected: 0 }).projected - res.amounts[nm]) < 0;
    }).map(function (nm) {
      var pr = (bal[nm] || { projected: 0 }).projected;
      return { name: nm, projected: pr, amount: res.amounts[nm], shortBy: res.amounts[nm] - pr };
    });
    if (short.length && !p.force) {
      return { needTopup: short, meal: viewMeal_(meal.id) };
    }

    cks.forEach(function (c) {
      c.amount = res.amounts[c.name];
      c.approval = 'pending';
      c.respondedAt = '';
      c.reason = '';
      writeRow_(S.checkins, CHECKIN_COLS, c);
    });

    meal.status = 'closed';
    meal.total = total;
    meal.count = names.length;
    meal.perPerson = res.perPerson;
    meal.closedAt = nowIso_(now);
    meal.autoConfirmAt = nowIso_(now + st.hours * 3600 * 1000);
    meal.confirmedAt = '';
    meal.confirmedBy = '';
    writeRow_(S.meals, MEAL_COLS, meal);

    try { remindLow_(); } catch (e) {} // 마감 즉시: 이 식사로 예상 잔액이 낮아진 사람에게 바로 안내

    return { meal: viewMeal_(meal.id), forced: short.length ? short : undefined, balances: balances_() };
  },

  /** 쏨 식사: 누가 따로 냈으니 모임통장에서는 아무도 차감하지 않고, 승인 없이 바로 확정해 장부에만 남깁니다. */
  treatMeal: function (p) {
    requirePin_(p);
    var S = sheets_();
    var meal = findMeal_(p.mealId);
    if (meal.status !== 'open') fail_('이미 마감된 식사예요.');
    var treater = String(p.treater || '').trim();
    if (!treater || treater.length > 20) fail_('쏜 사람 이름을 1~20자로 입력해주세요.');
    var cks = mealCheckins_(meal.id);
    var now = Date.now();
    cks.forEach(function (c) {
      c.amount = 0;
      c.approval = 'auto';
      c.respondedAt = nowIso_(now);
      c.reason = '';
      writeRow_(S.checkins, CHECKIN_COLS, c);
    });
    meal.status = 'confirmed';
    meal.total = 0;
    meal.count = cks.length;
    meal.perPerson = 0;
    meal.closedAt = nowIso_(now);
    meal.autoConfirmAt = '';
    meal.confirmedAt = nowIso_(now);
    meal.confirmedBy = 'treat:' + treater;
    writeRow_(S.meals, MEAL_COLS, meal);
    return { meal: viewMeal_(meal.id), balances: balances_() };
  },

  respond: function (p) {
    var S = sheets_();
    var meal = findMeal_(p.mealId);
    if (meal.status === 'disputed') fail_('이의가 접수되어 총무가 수정 중이에요. 수정되면 다시 승인 요청이 가요.');
    if (meal.status !== 'closed') fail_('지금은 승인할 수 없는 상태예요.');
    var name = String(p.name || '').trim();
    var cks = mealCheckins_(meal.id);
    var me = cks.filter(function (c) { return c.name === name; })[0];
    if (!me) fail_('이 식사의 참석자가 아니에요.');
    var decision = String(p.decision || '');
    var now = Date.now();
    if (decision === 'approve') {
      me.approval = 'approved';
      me.reason = '';
    } else if (decision === 'dispute') {
      var reason = String(p.reason || '').trim().slice(0, 200);
      if (!reason) fail_('이의 내용을 한 줄 적어주세요.');
      me.approval = 'disputed';
      me.reason = reason;
    } else {
      fail_('알 수 없는 선택이에요.');
    }
    me.respondedAt = nowIso_(now);
    writeRow_(S.checkins, CHECKIN_COLS, me);
    settleMeal_(meal, cks, now);
    // 이 응답으로 확정되면 잔액이 바로 바뀌므로 함께 돌려줍니다.
    return { meal: viewMeal_(meal.id), balances: balances_() };
  },

  reopenMeal: function (p) {
    requirePin_(p);
    var S = sheets_();
    var meal = findMeal_(p.mealId);
    if (meal.status === 'open') return { meal: viewMeal_(meal.id) };
    if (meal.status === 'cancelled') fail_('취소된 식사예요.');
    mealCheckins_(meal.id).forEach(function (c) {
      c.amount = '';
      c.approval = '';
      c.respondedAt = '';
      c.reason = '';
      writeRow_(S.checkins, CHECKIN_COLS, c);
    });
    meal.status = 'open';
    meal.count = '';
    meal.perPerson = '';
    meal.closedAt = '';
    meal.autoConfirmAt = '';
    meal.confirmedAt = '';
    meal.confirmedBy = '';
    // 총액은 수정하기 편하도록 남겨둡니다.
    writeRow_(S.meals, MEAL_COLS, meal);
    return { meal: viewMeal_(meal.id) };
  },

  cancelMeal: function (p) {
    requirePin_(p);
    var meal = findMeal_(p.mealId);
    meal.status = 'cancelled';
    writeRow_(sheets_().meals, MEAL_COLS, meal);
    return {};
  },

  addMember: function (p) {
    requirePin_(p);
    var name = String(p.name || '').trim();
    if (!name || name.length > 20) fail_('이름을 1~20자로 입력해주세요.');
    var email = String(p.email || '').trim();
    if (email && !validEmail_(email)) fail_('이메일 형식이 올바르지 않아요.');
    var sh = sheets_().members;
    var rows = readTable_(sh, MEMBER_COLS);
    var found = rows.filter(function (m) { return m.name === name; })[0];
    if (found) {
      found.active = true;
      if (email) found.email = email; // 같은 이름으로 다시 추가하면 이메일을 갱신
      writeRow_(sh, MEMBER_COLS, found);
    } else {
      appendRow_(sh, MEMBER_COLS, { name: name, active: true, note: '', email: email, remindedAt: '' });
    }
    return { members: activeMembers_() };
  },

  sendTestMail: function (p) {
    requirePin_(p);
    var name = String(p.name || '').trim();
    var m = readTable_(sheets_().members, MEMBER_COLS).filter(function (x) { return x.name === name; })[0];
    if (!m) fail_('명단에 없는 이름이에요.');
    if (!validEmail_(m.email)) fail_(name + '님의 이메일이 등록되어 있지 않아요.');
    var st = getSettings_();
    var mail = reminderMail_(name, balances_()[name] || { balance: 0, projected: 0, pending: 0 }, st, risk_(st));
    try {
      MailApp.sendEmail({ to: String(m.email).trim(), subject: '[테스트] ' + mail.subject, body: '(테스트 메일이에요. 실제 안내는 이런 모양으로 가요.)\n\n' + mail.body, name: st.group });
    } catch (e) {
      fail_('메일을 보내지 못했어요. Apps Script에서 setupReminders 를 한 번 실행해 메일 권한을 승인했는지 확인해주세요.');
    }
    return { to: maskEmail_(m.email) };
  },

  addTopup: function (p) {
    requirePin_(p);
    var name = String(p.name || '').trim();
    if (allMemberNames_().indexOf(name) < 0) fail_('명단에 없는 이름이에요.');
    var amount = Math.round(Number(p.amount));
    if (!isFinite(amount) || amount === 0 || Math.abs(amount) > 100000000) fail_('금액을 올바르게 입력해주세요. (환급은 마이너스로 입력)');
    var date = String(p.date || today_()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail_('날짜 형식이 올바르지 않아요.');
    appendRow_(sheets_().topups, TOPUP_COLS, {
      id: Utilities.getUuid().replace(/-/g, '').slice(0, 8),
      date: date,
      name: name,
      amount: amount,
      memo: String(p.memo || '').trim().slice(0, 50),
      recordedAt: nowIso_(),
      status: 'active'
    });
    remindLow_(true); // 충전으로 기준을 넘은 사람의 '알림 보낸 기록'을 정리
    return { balances: balances_() };
  },

  removeTopup: function (p) {
    requirePin_(p);
    var sh = sheets_().topups;
    var found = readTable_(sh, TOPUP_COLS).filter(function (t) { return t.id === String(p.id || ''); })[0];
    if (!found) fail_('충전 기록을 찾을 수 없어요.');
    found.status = 'cancelled';
    writeRow_(sh, TOPUP_COLS, found);
    remindLow_(true);
    return { balances: balances_() };
  },

  removeMember: function (p) {
    requirePin_(p);
    var name = String(p.name || '').trim();
    var sh = sheets_().members;
    var found = readTable_(sh, MEMBER_COLS).filter(function (m) { return m.name === name; })[0];
    if (found) {
      found.active = false; // 지난 기록은 그대로 남기고 명단에서만 숨깁니다.
      writeRow_(sh, MEMBER_COLS, found);
    }
    return { members: activeMembers_() };
  }
};

// ───────────────────────── 웹 앱 진입점 ─────────────────────────

function doGet(e) {
  return handle_((e && e.parameter) || {}, false);
}

function doPost(e) {
  var body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {}
  return handle_(body, true);
}

function handle_(p, isPost) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    _sheets = null;
    sheets_();
    var table = isPost ? POST_ACTIONS : GET_ACTIONS;
    var fn = Object.prototype.hasOwnProperty.call(table, p.action) ? table[p.action] : null;
    if (!fn) return json_({ ok: false, error: '알 수 없는 요청이에요.' });
    settleDue_();
    var res = fn(p) || {};
    res.ok = true;
    return json_(res);
  } catch (err) {
    var msg = err && err.user ? err.message : '서버 오류가 났어요: ' + (err && err.message ? err.message : err);
    return json_({ ok: false, error: msg });
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

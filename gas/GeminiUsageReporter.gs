/* =========================================================
 * Gemini 利用量の記録部品 v2（gemini-usage-logger 用）
 *   - UrlFetchApp.fetch の代わりに usageFetch_ を使うと、Gemini の呼び出しだけを記録します
 *   - Gemini 以外への通信はそのまま通し、記録に失敗してもサイト本体は止まりません
 *   - 貼り付け後、usageLogTest を1回実行して権限を承認してからデプロイしてください
 * ======================================================= */
const USAGE_LOG_SITE = '__SITE_NAME__';
const USAGE_LOG_SPREADSHEET_ID = '__SPREADSHEET_ID__';
const USAGE_LOG_SHEET = '__SHEET_NAME__';

function usageFetch_(url, options) {
  usageDailyReserve_(url); // このサイトの1日の上限
  const startedAt = new Date();
  let res;
  try {
    res = options === undefined ? UrlFetchApp['fetch'](url) : UrlFetchApp['fetch'](url, options);
  } catch (err) {
    usageLog_(url, options, null, startedAt, err);
    throw err;
  }
  usageLog_(url, options, res, startedAt, null);
  return res;
}

function usageFetchAll_(requests) {
  requests.forEach(function (r) { usageDailyReserve_(typeof r === 'string' ? r : r.url); });
  const startedAt = new Date();
  const list = UrlFetchApp['fetchAll'](requests);
  list.forEach(function (res, i) {
    const req = requests[i];
    usageLog_(typeof req === 'string' ? req : req.url, req, res, startedAt, null);
  });
  return list;
}

function usageLog_(url, options, res, startedAt, fetchError) {
  try {
    const u0 = String(url);
    if (u0.indexOf('https://generativelanguage.googleapis.com/') !== 0) return;
    const m = u0.match(/\/models\/([^:\/?]+):(generateContent|streamGenerateContent)/);
    const isInteraction = /\/interactions(\?|$)/.test(u0);
    if (!m && !isInteraction) return; // モデル一覧・ファイル送信・トークン数の計算などは対象外
    if (isInteraction && String((options && options.method) || 'get').toLowerCase() !== 'post') return;

    const status = res ? res.getResponseCode() : 0;
    const text = res ? res.getContentText() : '';
    const data = usageLogParse_(text);
    const ok = status >= 200 && status < 300;
    const n = function (v) { return Number(v) || 0; };
    const pick = function (list, name, field) {
      return (list || []).reduce(function (sum, d) {
        return sum + (String(d.modality).toUpperCase() === name ? n(d[field]) : 0);
      }, 0);
    };

    let model = m ? decodeURIComponent(m[1]) : '';
    let served = data.modelVersion || '';
    let v; // [入力, 出力, 合計, 思考, キャッシュ, 音声入力, 画像出力, 検索回数]
    if (isInteraction) {
      const u = data.usage || {};
      try { model = JSON.parse(options.payload).model || ''; } catch (e) { /* noop */ }
      served = data.model || '';
      const out = n(u.total_output_tokens), th = n(u.total_thought_tokens), inp = n(u.total_input_tokens);
      const searches = (u.grounding_tool_count || []).reduce(function (s, g) { return s + n(g.count); }, 0);
      v = [inp, out, n(u.total_tokens) || inp + out + th, th, n(u.total_cached_tokens),
        pick(u.input_tokens_by_modality, 'AUDIO', 'tokens'), pick(u.output_tokens_by_modality, 'IMAGE', 'tokens'), searches];
    } else {
      const u = data.usageMetadata || {};
      const out = n(u.candidatesTokenCount), th = n(u.thoughtsTokenCount), inp = n(u.promptTokenCount);
      const g = ((data.candidates || [])[0] || {}).groundingMetadata || {};
      v = [inp, out, n(u.totalTokenCount) || inp + out + th, th, n(u.cachedContentTokenCount),
        pick(u.promptTokensDetails, 'AUDIO', 'tokenCount'), pick(u.candidatesTokensDetails, 'IMAGE', 'tokenCount'), (g.webSearchQueries || []).length];
    }
    usageDailyAddYen_(served, model, v);

    let message = '';
    if (!ok) message = String((data.error && data.error.message) || (fetchError && fetchError.message) || text).slice(0, 300);
    const headers = (options && options.headers) || {};
    const inUrl = u0.match(/[?&]key=([^&]+)/);
    const key = String(headers['x-goog-api-key'] || headers['X-Goog-Api-Key'] || (inUrl && inUrl[1]) || '');
    if (key) message = message.split(key).join('***'); // APIキーは記録しない
    if (/^[=+\-@]/.test(message)) message = "'" + message;

    const sheet = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID).getSheetByName(USAGE_LOG_SHEET);
    if (!sheet) throw new Error('記録シートがありません: ' + USAGE_LOG_SHEET);
    sheet.appendRow([
      Utilities.formatDate(startedAt, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss'),
      USAGE_LOG_SITE, USAGE_LOG_SITE, model || '（不明）', status, ok ? 'OK' : 'NG',
      v[0], v[1], v[2], new Date().getTime() - startedAt.getTime(),
      key.length >= 6 ? '...' + key.slice(-4) : '***', message,
      v[3], v[4], v[5], v[6], served, 'reporter2', usageLogCaller_(), v[7],
    ]);
  } catch (err) {
    console.warn('Gemini利用量の記録に失敗: ' + (err && err.message ? err.message : err));
  }
}

/** どの処理から呼ばれたか（例: doPost > explain_ > geminiPost_）。先頭が doPost 以外なら自動実行や手動実行 */
function usageLogCaller_() {
  const names = [];
  String(new Error().stack || '').split('\n').forEach(function (line) {
    const m = line.match(/^\s*at (?:async )?(?:Object\.)?([A-Za-z_$][\w$]*) \(/);
    if (!m || /^(usage(Fetch|FetchAll|Log|LogCaller)_|__GS_|Array|Error|eval)/.test(m[1])) return;
    if (names[0] !== m[1]) names.unshift(m[1]);
  });
  return (names.length > 5 ? [names[0]].concat(names.slice(-4)) : names).join(' > ') || '（不明）';
}

/** 通常の JSON と、ストリーミング（SSE・JSON配列）の両方から利用量を取り出す */
function usageLogParse_(text) {
  try {
    const j = JSON.parse(text);
    if (!Array.isArray(j)) return j || {};
    return j.filter(function (x) { return x && (x.usageMetadata || x.error); }).pop() || {};
  } catch (e) { /* SSE として読む */ }
  let last = {};
  String(text).split('\n').forEach(function (line) {
    if (line.indexOf('data:') !== 0) return;
    try {
      const j = JSON.parse(line.slice(5));
      const x = j.interaction || j;
      if (x.usageMetadata || x.usage) last = x;
    } catch (e) { /* 途中の行は無視 */ }
  });
  return last;
}

/** 権限の承認と接続確認（Gemini は呼びません。シートにも書き込みません） */
function usageLogTest() {
  const sheet = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID).getSheetByName(USAGE_LOG_SHEET);
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true }); // 通信の権限も確認
  Logger.log(sheet ? '✅ 接続できました（サイト名: ' + USAGE_LOG_SITE + '）' : '❌ シート ' + USAGE_LOG_SHEET + ' が見つかりません');
}

/* =========================================================
 * 会員登録の許可制（全サイト共通の許可リスト）
 *   使用料の記録スプレッドシートの「site_members」シートで、状態が「許可」（または空欄）の
 *   メールアドレスだけが会員登録できます。許可のない人は「申請中」として自動で記録されます。
 * ======================================================= */
const ACCESS_MEMBERS_SHEET = 'site_members';
const ACCESS_LIMITS_SHEET = 'site_limits';
const ACCESS_MEMBERS_HEADERS = ['メールアドレス', '状態', '使えるサイト（空欄＝全部）', '名前', '申請したサイト', '申請日時', 'メモ'];
const ACCESS_LIMITS_HEADERS = ['サイト名（*＝ほかの全サイト）', '1日の回数', '1日の金額（円）', 'メモ'];
const ACCESS_MAX_PENDING = 300; // 「申請中」をためておく最大件数（いたずら対策）

function accessMessage_() {
  return '【許可待ち】申し込みを受け付けました。このサイトは許可制です。管理者が許可すると、ログインの案内がメールで届きます。それまでお待ちください（もう一度登録する必要はありません）。';
}

/** このメールアドレスが、このサイトに登録してよいか。だめなときは「申請中」で記録する */
function accessAllowed_(email, name) {
  const mail = String(email == null ? '' : email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return true; // 形式の誤りは、サイト本体の確認にまかせる
  const sheet = accessSheets_().getSheetByName(ACCESS_MEMBERS_SHEET);
  const rows = sheet.getDataRange().getValues().slice(1);
  let row = -1;
  let ok = false;
  let ng = false;
  let pending = 0;
  rows.forEach(function (r, i) {
    const state = String(r[1]).trim();
    if (state === '申請中') pending++;
    if (String(r[0]).replace(/^'/, '').trim().toLowerCase() !== mail) return;
    row = i;
    if (state === '' || state === '許可') {
      const sites = String(r[2]).split(/[,、\s]+/).filter(String);
      if (!sites.length || sites.indexOf(USAGE_LOG_SITE) >= 0) ok = true;
    } else if (state !== '申請中') ng = true;
  });
  if (ok && !ng) return true;

  if (row < 0) {
    if (pending < ACCESS_MAX_PENDING) {
      sheet.appendRow([accessCell_(mail.slice(0, 254)), '申請中', '', accessCell_(String(name == null ? '' : name).slice(0, 50)), USAGE_LOG_SITE,
        Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'), '']);
    }
  } else {
    const asked = String(rows[row][4]).split(/[,、\s]+/).filter(String);
    if (asked.indexOf(USAGE_LOG_SITE) < 0) sheet.getRange(row + 2, 5).setValue(asked.concat(USAGE_LOG_SITE).join(', '));
  }
  return false;
}

/** 先頭が = + - @ の文字が、数式として扱われないようにする */
function accessCell_(v) {
  const s = String(v).replace(/[\u0000-\u001F]/g, ' ');
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/** 共通シートを開く。なければ作る（何度呼んでも安全） */
function accessSheets_() {
  const ss = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID);
  if (!ss.getSheetByName(ACCESS_MEMBERS_SHEET)) {
    const sh = ss.insertSheet(ACCESS_MEMBERS_SHEET);
    sh.getRange(1, 1, 1, ACCESS_MEMBERS_HEADERS.length).setValues([ACCESS_MEMBERS_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(2, 2, sh.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['許可', '申請中', '拒否'], true).setAllowInvalid(false).build());
  }
  if (!ss.getSheetByName(ACCESS_LIMITS_SHEET)) {
    const rows = [
      ACCESS_LIMITS_HEADERS,
      ['*', 300, 200, 'ほかのすべてのサイト'],
      ['manga-video-pipeline', 500, 500, '長い動画を作るため多め'],
      ['shosetsu-kobo', 500, 500, '長い小説を作るため多め'],
      ['monogatari-kamishibai', 500, 500, '画像と音声を作るため多め'],
      ['todolist', 50, 30, 'ログインなしで使えるため少なめ'],
      ['tabi-shiori', 50, 30, 'ログインなしで使えるため少なめ'],
      ['memo-memo', 50, 30, 'ログインなしで使えるため少なめ'],
      ['rokaru-sozai', 50, 30, 'ログインなしで使えるため少なめ'],
      ['tsume-shogi', 50, 30, 'ログインなしで使えるため少なめ']
    ];
    const sh = ss.insertSheet(ACCESS_LIMITS_SHEET);
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return ss;
}

/** 最初の1サイトで1回だけ実行：共通シートを作り、今の設定をログに出す（Geminiは呼びません） */
function accessSetup() {
  const ss = accessSheets_();
  const rows = ss.getSheetByName(ACCESS_MEMBERS_SHEET).getDataRange().getValues().slice(1).filter(function (r) { return r[0]; });
  const ok = rows.filter(function (r) { return ['', '許可'].indexOf(String(r[1]).trim()) >= 0; }).length;
  Logger.log('✅ 許可制の準備ができました（サイト名: ' + USAGE_LOG_SITE + '）');
  Logger.log('許可リスト: ' + ss.getUrl() + ' の「' + ACCESS_MEMBERS_SHEET + '」シート');
  Logger.log('許可 ' + ok + '人 / 全 ' + rows.length + '件');
  usageShowToday();
}

/** このサイトの1日の上限 [回数, 円]。site_limits シートを見る（5分おぼえておく） */
function accessLimits_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('accessLimits');
  if (hit) return JSON.parse(hit);
  let found = null;
  let all = null;
  try {
    const sh = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID).getSheetByName(ACCESS_LIMITS_SHEET);
    (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) {
      const site = String(r[0]).trim();
      if (site === USAGE_LOG_SITE) found = r;
      else if (site === '*') all = r;
    });
  } catch (e) {
    console.warn('上限の表を読めませんでした: ' + ((e && e.message) || e));
  }
  const pick = function (i, fallback) {
    const list = [found && found[i], all && all[i]];
    for (let k = 0; k < list.length; k++) {
      const v = list[k];
      if (v !== null && v !== undefined && String(v).trim() !== '' && isFinite(Number(v)) && Number(v) >= 0) return Number(v);
    }
    return fallback;
  };
  const out = [pick(1, USAGE_DEFAULT_DAILY_CALL_LIMIT), pick(2, USAGE_DEFAULT_DAILY_YEN_LIMIT)];
  cache.put('accessLimits', JSON.stringify(out), 300);
  return out;
}

/* =========================================================
 * サイト全体の1日の上限（回数・金額のどちらかに達したら、その日はGeminiを呼ばない）
 *   上限は、使用料の記録スプレッドシートの「site_limits」シートで変えます（反映まで最大5分）。
 *   このサイトだけ別にしたいときは、スクリプトプロパティ DAILY_CALL_LIMIT（回） / DAILY_YEN_LIMIT（円）が優先。0 で完全に止まります。
 *   日本時間の0時に自動で0に戻ります。画面からの操作・自動実行・手動実行のすべてを数えます。
 * ======================================================= */

const USAGE_DEFAULT_DAILY_CALL_LIMIT = 300; // 1日の回数（プロパティ DAILY_CALL_LIMIT で変更）
const USAGE_DEFAULT_DAILY_YEN_LIMIT = 200; // 1日の金額・円（プロパティ DAILY_YEN_LIMIT で変更）
const USAGE_DEFAULT_USD_JPY = 162.5;       // 円換算（プロパティ USD_JPY で変更）

function usageProp_(key) { return PropertiesService.getScriptProperties().getProperty(key); }

function usageDailyLimit_(name, fallback) {
  const v = String(usageProp_(name) == null ? '' : usageProp_(name)).trim();
  const n = Number(v);
  return v === '' || !isFinite(n) || n < 0 ? fallback : n;
}

function usageDailyState_() {
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  let s = null;
  try { s = JSON.parse(usageProp_('DAILY_USAGE') || 'null'); } catch (e) { /* 壊れていたら0から */ }
  return s && s.date === today ? s : { date: today, calls: 0, yen: 0 };
}

function usageDailyOver_(s) {
  return s.calls >= usageDailyLimit_('DAILY_CALL_LIMIT', accessLimits_()[0]) ||
    s.yen >= usageDailyLimit_('DAILY_YEN_LIMIT', accessLimits_()[1]);
}

function usageDailyStop_() {
  const e = new Error('本日のAI利用上限（サイト全体）に達しました。明日またお試しください');
  e.userMessage = e.message;
  e.code = 'LIMIT';
  e.dailyLimit = true;
  throw e;
}

/** 上限に達していれば、Geminiを呼ぶ前に止める */
function usageDailyCheck_() {
  if (usageDailyOver_(usageDailyState_())) usageDailyStop_();
}

/** 同時に使われても数えもれが出ないよう、順番に書き込む */
function usageDailyUpdate_(fn) {
  const lock = LockService.getUserLock();
  let locked = false;
  try { locked = lock.tryLock(5000); } catch (e) { /* ロックなしで続ける */ }
  try {
    const s = usageDailyState_();
    if (fn(s) !== false) PropertiesService.getScriptProperties().setProperty('DAILY_USAGE', JSON.stringify(s));
    return s;
  } finally {
    if (locked) lock.releaseLock();
  }
}

/** Geminiを1回呼ぶ直前に数える。上限に達していれば呼ばずに止める */
function usageDailyReserve_(url) {
  if (!/^https:\/\/generativelanguage\.googleapis\.com\/.*(:generateContent|:streamGenerateContent|\/interactions)/.test(String(url))) return;
  let over = false;
  usageDailyUpdate_(function (x) {
    over = usageDailyOver_(x);
    if (!over) x.calls++;
    return !over;
  });
  if (over) usageDailyStop_();
}

/** 応答のトークン数から金額を計算して足す。v = [入力, 出力, 合計, 思考, キャッシュ, 音声入力, 画像出力, 検索回数] */
function usageDailyAddYen_(served, model, v) {
  try {
    if (!v[2]) return;
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    const prices = usageDailyPrices_();
    // 単価が分からないモデルは、使いすぎを防ぐため高めの単価で計算する
    const p = usageDailyPrice_(prices, served, today) || usageDailyPrice_(prices, model, today) || [4, 4, 4, 20, 120];
    const tool = Math.max(0, v[2] - v[0] - v[1] - v[3]);
    const cached = Math.min(v[4], v[0]);
    const audio = Math.min(v[5], v[0] - cached);
    const image = Math.min(v[6], v[1]);
    const usd = ((v[0] - cached - audio + tool) * p[0] + audio * p[1] + cached * p[2] +
      (v[1] - image + v[3]) * p[3] + image * p[4]) / 1e6;
    const rate = usageDailyLimit_('USD_JPY', USAGE_DEFAULT_USD_JPY) || USAGE_DEFAULT_USD_JPY;
    usageDailyUpdate_(function (x) {
      x.yen = Math.round((x.yen + usd * rate) * 10000) / 10000;
    });
  } catch (e) {
    console.warn('今日の利用額を計算できませんでした: ' + ((e && e.message) || e));
  }
}

/** 単価表（gemini-usage-logger の gemini_prices シート）。1時間おぼえておく */
function usageDailyPrices_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('usageDailyPrices');
  if (hit) return JSON.parse(hit);
  let list = [];
  try {
    const ss = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID);
    const tz = ss.getSpreadsheetTimeZone();
    const num = function (x, d) { return x === '' || x === null || isNaN(Number(x)) ? d : Number(x); };
    list = ss.getSheetByName('gemini_prices').getDataRange().getValues().slice(1).filter(function (r) { return r[0]; }).map(function (r) {
      const i = num(r[2], 0);
      const o = num(r[5], 0);
      return [String(r[0]).trim(),
        r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd') : String(r[1]).trim().replace(/\//g, '-'),
        i, num(r[3], i), num(r[4], i), o, num(r[6], o)];
    });
  } catch (e) {
    console.warn('単価表を読めませんでした（高めの単価で計算します）: ' + ((e && e.message) || e));
  }
  cache.put('usageDailyPrices', JSON.stringify(list), list.length ? 3600 : 300);
  return list;
}

function usageDailyPrice_(prices, model, date) {
  const name = String(model || '').replace(/^models\//, '');
  const names = [name, name.replace(/-(latest|\d{3}|\d{2}-\d{4}|\d{2}-\d{2})$/, '')];
  for (let i = 0; i < names.length; i++) {
    let best = null;
    prices.forEach(function (p) {
      if (p[0] === names[i] && p[1] <= date && (!best || p[1] > best[1])) best = p;
    });
    if (best) return best.slice(2);
  }
  return null;
}

/** 今日の利用回数・金額と上限をログに出す（Geminiは呼びません） */
function usageShowToday() {
  const s = usageDailyState_();
  Logger.log('今日のGemini: ' + s.calls + '回 / 上限 ' + usageDailyLimit_('DAILY_CALL_LIMIT', accessLimits_()[0]) + '回');
  Logger.log('今日の利用額: 約' + s.yen.toFixed(1) + '円 / 上限 ' + usageDailyLimit_('DAILY_YEN_LIMIT', accessLimits_()[1]) + '円');
  Logger.log(usageDailyOver_(s) ? '⛔ 上限に達しているため、今日はGeminiを止めています' : '✅ 上限内です');
}

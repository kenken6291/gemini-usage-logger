/**
 * Gemini 利用ログ：記録＋集計（ダッシュボード用）
 *
 * スクリプト プロパティ:
 * - GEMINI_API_KEY     : Gemini API キー（「送信テスト」画面で使用）
 * - LOG_SPREADSHEET_ID : 記録先スプレッドシートID（紐づきGASなら省略可）
 * - LOG_SHEET_NAME     : 記録シート名（省略時 "gemini_usage_log"）
 * - VIEW_PIN           : ★必須。ダッシュボードを見るための暗証番号（6文字以上がおすすめ）
 * - USD_JPY            : 円換算レート（省略時 162.5）
 * - PROXY_REQUIRE_PIN  : "true" にすると、doPost 経由の Gemini 呼び出しにも暗証番号が必要になる
 * - ALERT_DAILY_JPY    : 1日の推定利用料がこの円を超えたらメールで知らせる（省略時 500、0で停止）
 * - ALERT_EMAIL        : 知らせる宛先（省略時は、このGASを実行しているアカウント）
 *
 * 初回と更新時は setup() を1回実行してください。
 */

// 画面の「バージョン情報」に表示されます
const APP_VERSION = '2.4.0';
const APP_VERSION_DATE = '2026-12-31';

const LOG_HEADERS = [
  '日時(JST)', 'アプリ名', 'プロジェクト目安', 'モデル名', 'HTTPステータス', '成否',
  '入力トークン', '出力トークン', '合計トークン', '処理時間(ms)', 'APIキー末尾', 'エラー内容',
  // ここから追加列（既存の12列はそのまま）
  '思考トークン', 'キャッシュ入力', '音声入力', '画像出力', '実モデル', '記録元', '処理', '検索回数',
];

const PRICE_SHEET_NAME = 'gemini_prices';
const PRICE_HEADERS = ['モデル名', '適用開始日', '入力', '音声入力', 'キャッシュ入力', '出力(思考含む)', '画像出力', 'メモ'];

/**
 * 単価の初期値（USD / 100万トークン、有料枠 Standard、2026-12-31 に公式料金ページで確認）
 * setup() でシート「gemini_prices」に書き込まれます。以後はシート側を直せば反映されます。
 * 空欄の音声入力・画像出力は、通常の入力・出力と同じ単価で計算します。
 */
const DEFAULT_PRICES = [
  ['gemini-4-helium', '2026-01-01', 1.5, '', 0.075, 7.5, '', 'gemini-helium の別名'],
  ['gemini-flash-latest', '2026-01-01', 0.75, '', 0.075, 3.75, '', '3.8 Flash として計算（実モデルが分かる場合はそちらを優先）'],
  ['gemini-flash-latest', '2027-01-01', 1.5, '', 0.15, 7.5, '', '3.8 Flash として計算'],
  ['gemini-flash-lite-latest', '2026-01-01', 0.3, '', 0.03, 2.5, '', '3.5 Flash-Lite として計算'],
  ['gemini-2.5-flash-image', '2026-01-01', 0.3, '', '', 30, 30, '画像生成'],
  ['gemini-helium', '2026-01-01', 1.5, '', 0.075, 7.5, '', ''],
  ['gemini-4-hydrogen', '2026-01-01', 1.5, '', 0.075, 7.5, '', ''],
  ['gemini-4-neon', '2026-01-01', 3, '', 0.15, 15, '', ''],
  ['gemini-4-carbon', '2026-01-01', 4, '', 0.2, 20, '', ''],
  ['gemini-3.8-flash', '2026-01-01', 0.75, '', 0.075, 3.75, '', '2026年末までの価格'],
  ['gemini-3.8-flash', '2027-01-01', 1.5, '', 0.15, 7.5, '', '2027年1月1日から'],
  ['gemini-3.7-flash', '2026-01-01', 0.75, '', 0.075, 3.75, '', '3.8 Flash に自動転送'],
  ['gemini-3.7-flash', '2027-01-01', 1.5, '', 0.15, 7.5, '', '3.8 Flash に自動転送'],
  ['gemini-3.6-flash', '2026-01-01', 0.75, '', 0.075, 3.75, '', '2026年末までの価格'],
  ['gemini-3.6-flash', '2027-01-01', 1.5, '', 0.15, 7.5, '', '2027年1月1日から'],
  ['gemini-3.5-flash', '2026-01-01', 0.75, '', 0.075, 3.75, '', '3.6 Flash に自動転送'],
  ['gemini-3.5-flash', '2027-01-01', 1.5, '', 0.15, 7.5, '', '3.6 Flash に自動転送'],
  ['gemini-3.5-flash-lite', '2026-01-01', 0.3, '', 0.03, 2.5, '', ''],
  ['gemini-3.1-flash-lite', '2026-01-01', 0.25, 0.5, 0.025, 1.5, '', ''],
  ['gemini-3.1-pro-preview', '2026-01-01', 2, '', 0.2, 12, '', '20万トークン超の割増は未対応'],
  ['gemini-3-flash-preview', '2026-01-01', 0.5, 1, 0.05, 3, '', ''],
  ['gemini-2.5-pro', '2026-12-01', 0.75, '', 0.075, 3.75, '', '3.8 Flash に自動転送'],
  ['gemini-2.5-pro', '2027-01-01', 1.5, '', 0.15, 7.5, '', '3.8 Flash に自動転送'],
  ['gemini-2.5-flash', '2026-12-01', 0.3, '', 0.03, 2.5, '', '3.5 Flash-Lite に自動転送'],
  ['gemini-2.5-flash-lite', '2026-01-01', 0.1, 0.3, 0.01, 0.4, '', ''],
  ['gemini-3.8-flash-tts', '2026-01-01', 0.5, '', '', 9, '', '読み上げ'],
  ['gemini-3.8-flash-tts', '2027-01-01', 1, '', '', 18, '', '読み上げ'],
  ['gemini-3.8-flash-lite-tts', '2026-01-01', 0.5, '', '', 6, '', '読み上げ'],
  ['gemini-3.8-flash-lite-tts', '2027-01-01', 1, '', '', 12, '', '読み上げ'],
  ['gemini-3.1-flash-tts-preview', '2026-01-01', 1, '', '', 20, '', '読み上げ'],
  ['gemini-2.5-flash-preview-tts', '2026-01-01', 0.5, '', '', 10, '', '読み上げ'],
  ['gemini-2.5-pro-preview-tts', '2026-01-01', 1, '', '', 20, '', '読み上げ'],
  ['gemini-nano-banana-3', '2026-01-01', 1.5, '', '', 7.5, 30, '画像生成'],
  ['gemini-nano-banana-2.1', '2026-01-01', 1.5, '', '', 7.5, 30, '画像生成'],
  ['gemini-3.1-flash-image', '2026-01-01', 0.5, '', '', 3, 60, '画像生成'],
  ['gemini-3.1-flash-lite-image', '2026-01-01', 0.25, '', '', 1.5, 30, '画像生成'],
  ['gemini-3-pro-image', '2026-01-01', 2, '', '', 12, 120, '画像生成'],
];

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const body = JSON.parse(raw);

    // ダッシュボード用の集計を返す（暗証番号が必要）
    if (body.action === 'getUsage') {
      checkPin_(body.pin);
      return json_(getUsage_());
    }
    if (body.action === 'getDay') {
      checkPin_(body.pin);
      return json_(getDay_(body.date));
    }
    if (body.action === 'setBilling') {
      checkPin_(body.pin);
      return json_(setBilling_(body.month, body.amount));
    }
    // 許可の管理（会員登録の許可リストと、サイトごとの1日の上限）
    if (['getAccess', 'saveMember', 'deleteMember', 'saveLimit', 'deleteLimit'].indexOf(body.action) >= 0) {
      checkPin_(body.pin);
      return json_(accessAction_(body));
    }

    if (PropertiesService.getScriptProperties().getProperty('PROXY_REQUIRE_PIN') === 'true') {
      checkPin_(body.pin);
    }

    const res = callGeminiWithLog({
      appName: body.appName || 'unknown-web',
      projectHint: body.projectHint || 'nokori-mono',
      model: body.model || 'gemini-3.8-flash',
      payload: body.payload,
    });

    return json_(res);
  } catch (err) {
    return json_({
      error: {
        message: String(err && err.message ? err.message : err),
      },
    });
  }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** 暗証番号の確認。10回続けて間違えると10分間ロックします。 */
function checkPin_(pin) {
  const expected = String(PropertiesService.getScriptProperties().getProperty('VIEW_PIN') || '').trim();
  if (!expected) {
    throw new Error('GAS のスクリプト プロパティ VIEW_PIN（暗証番号）が未設定です。');
  }
  const cache = CacheService.getScriptCache();
  const failed = Number(cache.get('pin_failed') || 0);
  if (failed >= 10) {
    throw new Error('暗証番号の間違いが続いたためロック中です。10分ほど待ってからお試しください。');
  }
  if (String(pin || '').trim() !== expected) {
    cache.put('pin_failed', String(failed + 1), 600);
    throw new Error('暗証番号が違います。');
  }
  if (failed) cache.remove('pin_failed');
}

function callGeminiWithLog(options) {
  const appName = options.appName || 'unknown-app';
  const model = options.model || 'gemini-3.8-flash';
  const apiKey = options.apiKey || PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  const projectHint = options.projectHint || '';
  const payload = options.payload;

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY が設定されていません。');
  }
  if (!payload) {
    throw new Error('payload が指定されていません。');
  }

  const startedAt = new Date();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const fetchOptions = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };

  let statusCode = 0;
  let responseText = '';
  let parsed = null;
  let errorMessage = '';

  try {
    const res = UrlFetchApp.fetch(url, fetchOptions);
    statusCode = res.getResponseCode();
    responseText = res.getContentText();
    parsed = JSON.parse(responseText);

    if (statusCode < 200 || statusCode >= 300) {
      errorMessage = (parsed && parsed.error && parsed.error.message) || responseText.slice(0, 300);
    }
  } catch (err) {
    errorMessage = String(err && err.message ? err.message : err);
  }

  const elapsedMs = new Date().getTime() - startedAt.getTime();
  const usage = (parsed && parsed.usageMetadata) || {};
  const promptTokens = usage.promptTokenCount || 0;
  const candidatesTokens = usage.candidatesTokenCount || 0;
  const totalTokens = usage.totalTokenCount || (promptTokens + candidatesTokens);
  const modalityTokens = function (details, modality) {
    return (details || []).reduce(function (sum, d) {
      return sum + (d.modality === modality ? (d.tokenCount || 0) : 0);
    }, 0);
  };

  appendGeminiLogRow_({
    timestampJst: Utilities.formatDate(startedAt, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss'),
    appName: appName,
    projectHint: projectHint,
    model: model,
    statusCode: statusCode,
    ok: statusCode >= 200 && statusCode < 300 && !errorMessage,
    promptTokens: promptTokens,
    candidatesTokens: candidatesTokens,
    totalTokens: totalTokens,
    elapsedMs: elapsedMs,
    apiKeyMasked: maskApiKey_(apiKey),
    errorMessage: errorMessage,
    thoughtsTokens: usage.thoughtsTokenCount || 0,
    cachedTokens: usage.cachedContentTokenCount || 0,
    audioInTokens: modalityTokens(usage.promptTokensDetails, 'AUDIO'),
    imageOutTokens: modalityTokens(usage.candidatesTokensDetails, 'IMAGE'),
    servedModel: (parsed && parsed.modelVersion) || '',
    source: 'logger',
    process: '送信テスト・中継',
    searches: ((((parsed && parsed.candidates) || [])[0] || {}).groundingMetadata || { webSearchQueries: [] }).webSearchQueries || [],
  });

  if (errorMessage) {
    throw new Error(`Gemini API Error (${statusCode}): ${errorMessage}`);
  }

  return parsed;
}

function getLogSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('LOG_SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

/** 記録シートを用意し、足りない見出し列だけを右側に追加します（既存データは変更しません）。 */
function ensureLogSheet_(ss) {
  const sheetName = PropertiesService.getScriptProperties().getProperty('LOG_SHEET_NAME') || 'gemini_usage_log';
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.setFrozenRows(1);
  }
  const have = sheet.getLastColumn();
  if (have < LOG_HEADERS.length) {
    if (sheet.getMaxColumns() < LOG_HEADERS.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), LOG_HEADERS.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, have + 1, 1, LOG_HEADERS.length - have).setValues([LOG_HEADERS.slice(have)]);
  }
  return sheet;
}

function ensurePriceSheet_(ss) {
  let sheet = ss.getSheetByName(PRICE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(PRICE_SHEET_NAME);
    const rows = [PRICE_HEADERS].concat(DEFAULT_PRICES);
    sheet.getRange(1, 1, rows.length, PRICE_HEADERS.length).setValues(rows);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** 単価表に無いモデルの行だけを足します（書き換えた単価はそのまま）。 */
function addMissingPrices_(ss) {
  const sheet = ensurePriceSheet_(ss);
  const have = {};
  sheet.getDataRange().getValues().forEach(function (r) { have[String(r[0]).trim()] = true; });
  const rows = DEFAULT_PRICES.filter(function (r) { return !have[r[0]]; });
  if (rows.length) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, PRICE_HEADERS.length).setValues(rows);
}

/** 初回・更新時に1回実行：シートの準備と設定の確認 */
function setup() {
  const ss = getLogSpreadsheet_();
  if (!ss) throw new Error('LOG_SPREADSHEET_ID を設定してください。');
  ensureLogSheet_(ss);
  addMissingPrices_(ss);
  accessSheet_('members');
  accessSheet_('limits');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkAlerts') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkAlerts').timeBased().everyHours(1).create();
  Logger.log('急増のお知らせ: 1日 ' + alertLimit_() + '円を超えたら ' + (alertEmail_() || '（宛先不明。ALERT_EMAIL を設定してください）') + ' へメール');
  const pin = PropertiesService.getScriptProperties().getProperty('VIEW_PIN');
  Logger.log('準備できました: ' + ss.getUrl());
  Logger.log(pin ? 'VIEW_PIN: 設定済み' : '⚠ スクリプト プロパティ VIEW_PIN（暗証番号）を設定してください');
}

/** 「=」などで始まる文字列が数式として実行されるのを防ぎます。 */
function safeCell_(v) {
  const s = String(v === null || v === undefined ? '' : v).slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function appendGeminiLogRow_(rowObj) {
  const ss = getLogSpreadsheet_();
  if (!ss) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    ensureLogSheet_(ss).appendRow([
      rowObj.timestampJst,
      safeCell_(rowObj.appName),
      safeCell_(rowObj.projectHint),
      safeCell_(rowObj.model),
      rowObj.statusCode,
      rowObj.ok ? 'OK' : 'NG',
      rowObj.promptTokens,
      rowObj.candidatesTokens,
      rowObj.totalTokens,
      rowObj.elapsedMs,
      rowObj.apiKeyMasked,
      safeCell_(rowObj.errorMessage),
      rowObj.thoughtsTokens,
      rowObj.cachedTokens,
      rowObj.audioInTokens,
      rowObj.imageOutTokens,
      safeCell_(rowObj.servedModel),
      rowObj.source,
      rowObj.process,
      rowObj.searches.length,
    ]);
  } finally {
    lock.releaseLock();
  }
}

/* ========== 集計 ========== */

function readPrices_(ss) {
  const tz = ss.getSpreadsheetTimeZone();
  const values = ensurePriceSheet_(ss).getDataRange().getValues().slice(1);
  const numOr = function (v, fallback) { return v === '' || v === null || isNaN(Number(v)) ? fallback : Number(v); };
  return values.filter(function (r) { return r[0]; }).map(function (r) {
    const input = numOr(r[2], 0);
    const output = numOr(r[5], 0);
    return {
      model: String(r[0]).trim(),
      from: r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd') : String(r[1]).trim().replace(/\//g, '-'),
      input: input,
      audioIn: numOr(r[3], input),
      cached: numOr(r[4], input),
      output: output,
      imageOut: numOr(r[6], output),
      note: String(r[7] || ''),
    };
  });
}

/** 指定日のモデル単価を探します。見つからなければ null（画面で「単価未登録」と表示）。 */
function findPrice_(prices, model, date) {
  const name = String(model || '').replace(/^models\//, '');
  const short = name.replace(/-(latest|\d{3}|\d{2}-\d{4}|\d{2}-\d{2})$/, '');
  const names = short === name ? [name] : [name, short];
  for (let i = 0; i < names.length; i++) {
    let best = null;
    prices.forEach(function (p) {
      if (p.model === names[i] && p.from <= date && (!best || p.from > best.from)) best = p;
    });
    if (best) return best;
  }
  return null;
}

/** 記録シートを1行ずつ読み、金額を計算して callback に渡します。 */
function eachCall_(ss, prices, callback) {
  const tz = ss.getSpreadsheetTimeZone();
  const values = ensureLogSheet_(ss).getDataRange().getValues().slice(1);
  const n = function (v) { return Number(v) || 0; };
  const priceCache = {};

  values.forEach(function (r) {
    if (!r[0]) return;
    const time = r[0] instanceof Date
      ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd HH:mm:ss')
      : String(r[0]).replace(/\//g, '-').slice(0, 19);
    const date = time.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;

    const model = String(r[3] || '（不明）').trim();
    const prompt = n(r[6]);
    const candidates = n(r[7]);
    const total = n(r[8]);
    // 以前の記録には思考トークンの列がないので、合計との差から求めます
    const thoughts = r[12] === '' || r[12] === undefined ? Math.max(0, total - prompt - candidates) : n(r[12]);
    // 合計のうち入力・出力・思考のどれでもない分は、検索などツールが読み込んだ入力
    const toolInput = Math.max(0, total - prompt - candidates - thoughts);
    const cached = Math.min(n(r[13]), prompt);
    const audioIn = Math.min(n(r[14]), prompt - cached);
    const imageOut = Math.min(n(r[15]), candidates);
    const plainIn = prompt - cached - audioIn + toolInput;
    const textOut = candidates - imageOut + thoughts;

    const pk = date + '|' + r[16] + '|' + model;
    if (!(pk in priceCache)) {
      priceCache[pk] = findPrice_(prices, r[16], date) || findPrice_(prices, model, date);
    }
    const p = priceCache[pk];
    const ok = r[5] === 'OK';
    callback({
      date: date,
      time: time.slice(11),
      site: String(r[1] || '（名前なし）').trim(),
      model: model,
      process: String(r[18] || ''),
      ok: ok,
      status: r[4],
      message: ok ? '' : String(r[11] || '').slice(0, 200),
      ms: n(r[9]),
      searches: n(r[19]),
      input: prompt + toolInput,
      output: candidates + thoughts,
      usd: p
        ? (plainIn * p.input + audioIn * p.audioIn + cached * p.cached + textOut * p.output + imageOut * p.imageOut) / 1e6
        : 0,
      unpriced: !p && total > 0,
    });
  });
}

/** 指定した1日の呼び出しを1回ずつ返します（分単位の表示用）。 */
function getDay_(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('日付の形式が正しくありません。');
  const ss = getLogSpreadsheet_();
  if (!ss) throw new Error('LOG_SPREADSHEET_ID を設定してください。');
  const MAX = 5000;
  const calls = [];
  eachCall_(ss, readPrices_(ss), function (c) {
    if (c.date === date) calls.push(c);
  });
  calls.sort(function (a, b) { return a.time < b.time ? -1 : a.time > b.time ? 1 : 0; });
  return { ok: true, date: date, total: calls.length, calls: calls.slice(-MAX) };
}

/** 記録シート全体を「日 × サイト × モデル × 処理」にまとめて返します。 */
function getUsage_() {
  const ss = getLogSpreadsheet_();
  if (!ss) throw new Error('LOG_SPREADSHEET_ID を設定してください。');
  const prices = readPrices_(ss);
  const groups = {};
  const errors = [];

  eachCall_(ss, prices, function (c) {
    const key = JSON.stringify([c.date, c.site, c.model, c.process]);
    const g = groups[key] || (groups[key] = {
      date: c.date, site: c.site, model: c.model, process: c.process,
      calls: 0, searches: 0, errors: 0, input: 0, output: 0, usd: 0, unpriced: 0,
    });
    g.calls += 1;
    g.searches += c.searches;
    if (!c.ok) g.errors += 1;
    g.input += c.input;
    g.output += c.output;
    g.usd += c.usd;
    if (c.unpriced) g.unpriced += 1;
    if (!c.ok) errors.push({ time: c.date + ' ' + c.time.slice(0, 5), site: c.site, model: c.model, status: c.status, message: c.message });
  });

  return {
    ok: true,
    version: APP_VERSION,
    versionDate: APP_VERSION_DATE,
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'),
    usdJpy: Number(PropertiesService.getScriptProperties().getProperty('USD_JPY')) || 162.5,
    rows: Object.keys(groups).map(function (k) { return groups[k]; }),
    recentErrors: errors.slice(-20).reverse(),
    billing: readBilling_(ss),
    alertDailyJpy: alertLimit_(),
    prices: prices,
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    logSheetName: ensureLogSheet_(ss).getName(),
  };
}

/* ========== Google の請求額との照合 ========== */

const BILLING_SHEET_NAME = 'gemini_billing';

function readBilling_(ss) {
  const sheet = ss.getSheetByName(BILLING_SHEET_NAME);
  const out = {};
  if (!sheet) return out;
  const tz = ss.getSpreadsheetTimeZone();
  sheet.getDataRange().getValues().slice(1).forEach(function (r) {
    const m = r[0] instanceof Date ? Utilities.formatDate(r[0], tz, 'yyyy-MM') : String(r[0]);
    if (/^\d{4}-\d{2}$/.test(m)) out[m] = Number(r[1]) || 0;
  });
  return out;
}

function setBilling_(month, amount) {
  const value = Number(amount);
  if (!/^\d{4}-\d{2}$/.test(String(month)) || !(value >= 0)) throw new Error('請求額は0以上の数字で入力してください。');
  const ss = getLogSpreadsheet_();
  let sheet = ss.getSheetByName(BILLING_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(BILLING_SHEET_NAME);
    sheet.appendRow(['月', '請求額(円)', '入力日時']);
  }
  const months = readBilling_(ss);
  months[month] = value;
  const now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
  const rows = Object.keys(months).sort().map(function (m) { return ["'" + m, months[m], now]; });
  sheet.getRange(2, 1, rows.length, 3).setValues(rows);
  return { ok: true, billing: months };
}

/* ========== 急増のお知らせ ========== */

function alertLimit_() {
  const v = PropertiesService.getScriptProperties().getProperty('ALERT_DAILY_JPY');
  return v === null || v === '' || isNaN(Number(v)) ? 500 : Number(v);
}

function alertEmail_() {
  return PropertiesService.getScriptProperties().getProperty('ALERT_EMAIL') || Session.getEffectiveUser().getEmail();
}

/** 1時間ごとに実行。1日の推定利用料が基準を超えたら知らせ、以後は2倍・4倍…になるたびに知らせます。 */
function checkAlerts() {
  notifyRequests_(); // 会員登録の申し込み
  const limit = alertLimit_();
  if (!(limit > 0)) return;
  const usage = getUsage_();
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const rows = usage.rows.filter(function (r) { return r.date === today; });
  const total = rows.reduce(function (s, r) { return s + r.usd; }, 0) * usage.usdJpy;
  if (total < limit) return;

  const level = Math.floor(Math.log(total / limit) / Math.LN2 + 1e-9) + 1;
  const props = PropertiesService.getScriptProperties();
  const sent = String(props.getProperty('ALERT_SENT') || '').split('|');
  if (sent[0] === today && Number(sent[1]) >= level) return;

  const top = rows.slice().sort(function (a, b) { return b.usd - a.usd; }).slice(0, 5).map(function (r, i) {
    return (i + 1) + '. ' + r.site + '　' + Math.round(r.usd * usage.usdJpy) + '円　' + r.calls + '回\n   モデル: ' + r.model + '\n   処理: ' + (r.process || '（記録なし）');
  });
  MailApp.sendEmail(alertEmail_(), '【Gemini検針票】今日の利用料が' + Math.round(total) + '円になりました',
    '今日（' + today + '）の推定利用料が、お知らせの基準（' + limit + '円）を超えました。\n\n' +
    '■ 多い順\n' + top.join('\n') + '\n\n' +
    '止めたいときは、該当サイトの GAS の「トリガー」を削除するか、APIキーを外してください。\n' +
    'https://kenken6291.github.io/gemini-usage-logger/\n\n' +
    '※記録用コードを入れたサイトの分だけの集計です。');
  props.setProperty('ALERT_SENT', today + '|' + level);
}

/* ========== 許可の管理（会員登録の許可リストと、サイトごとの1日の上限） ==========
 * 各サイトの GAS と同じ「site_members」「site_limits」シートを読み書きします。見出しと並びは変えないでください。
 */
const ACCESS_SHEETS = {
  members: ['site_members', ['メールアドレス', '状態', '使えるサイト（空欄＝全部）', '名前', '申請したサイト', '申請日時', 'メモ']],
  limits: ['site_limits', ['サイト名（*＝ほかの全サイト）', '1日の回数', '1日の金額（円）', 'メモ']],
};
const ACCESS_STATES = ['許可', '申請中', '拒否'];
const ACCESS_DEFAULT_LIMITS = [
  ['*', 300, 200, 'ほかのすべてのサイト'],
  ['manga-video-pipeline', 500, 500, '長い動画を作るため多め'],
  ['shosetsu-kobo', 500, 500, '長い小説を作るため多め'],
  ['monogatari-kamishibai', 500, 500, '画像と音声を作るため多め'],
  ['todolist', 50, 30, 'ログインなしで使えるため少なめ'],
  ['tabi-shiori', 50, 30, 'ログインなしで使えるため少なめ'],
  ['memo-memo', 50, 30, 'ログインなしで使えるため少なめ'],
  ['rokaru-sozai', 50, 30, 'ログインなしで使えるため少なめ'],
  ['tsume-shogi', 50, 30, 'ログインなしで使えるため少なめ'],
];

/** 画面からの操作。暗証番号の確認が済んでから呼ばれます。どの操作も、最新の一覧を返します。 */
function accessAction_(body) {
  // 家族・知人のメールアドレスを扱うため、短い暗証番号では使えないようにする
  if (String(PropertiesService.getScriptProperties().getProperty('VIEW_PIN') || '').trim().length < 6) {
    throw new Error('「許可の管理」を使うには、スクリプト プロパティ VIEW_PIN を6文字以上にしてください。');
  }
  const run = {
    getAccess: function () {},
    saveMember: accessSaveMember_,
    deleteMember: accessDeleteMember_,
    saveLimit: accessSaveLimit_,
    deleteLimit: accessDeleteLimit_,
  }[body.action];
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    run(body);
    return getAccess_();
  } finally {
    lock.releaseLock();
  }
}

function accessSheet_(kind) {
  const ss = getLogSpreadsheet_();
  if (!ss) throw new Error('LOG_SPREADSHEET_ID を設定してください。');
  const def = ACCESS_SHEETS[kind];
  let sheet = ss.getSheetByName(def[0]);
  if (!sheet) {
    sheet = ss.insertSheet(def[0]);
    const rows = [def[1]].concat(kind === 'limits' ? ACCESS_DEFAULT_LIMITS : []);
    sheet.getRange(1, 1, rows.length, def[1].length).setValues(rows);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function accessRows_(kind) {
  const width = ACCESS_SHEETS[kind][1].length;
  return accessSheet_(kind).getDataRange().getValues().slice(1).map(function (r, i) {
    const row = r.slice(0, width);
    while (row.length < width) row.push('');
    return { no: i + 2, v: row };
  }).filter(function (x) { return String(x.v[0]).trim() !== ''; });
}

function accessMail_(v) { return String(v === null || v === undefined ? '' : v).replace(/^'/, '').trim().toLowerCase(); }
function accessSites_(v) {
  return (Array.isArray(v) ? v : String(v === null || v === undefined ? '' : v).split(/[,、\s]+/))
    .map(function (s) { return String(s).trim(); })
    .filter(function (s, i, a) { return /^[A-Za-z0-9._-]{1,100}$/.test(s) && a.indexOf(s) === i; });
}

function getAccess_() {
  return {
    ok: true,
    members: accessRows_('members').map(function (x) {
      const r = x.v;
      const state = String(r[1]).trim();
      return {
        email: accessMail_(r[0]),
        state: state === '' ? '許可' : ACCESS_STATES.indexOf(state) >= 0 ? state : '拒否', // 各サイトの判定と同じ
        sites: accessSites_(r[2]),
        name: String(r[3]).replace(/^'/, ''),
        asked: accessSites_(r[4]),
        at: r[5] instanceof Date ? Utilities.formatDate(r[5], 'Asia/Tokyo', 'yyyy-MM-dd HH:mm') : String(r[5]),
        memo: String(r[6]).replace(/^'/, ''),
      };
    }),
    limits: accessRows_('limits').map(function (x) {
      const num = function (v) { return String(v).trim() === '' || !(Number(v) >= 0) ? null : Number(v); };
      return { site: String(x.v[0]).trim(), calls: num(x.v[1]), yen: num(x.v[2]), memo: String(x.v[3]).replace(/^'/, '') };
    }),
  };
}

/** 1人分を追加・更新します。同じメールアドレスの行が複数あれば1行にまとめます。 */
function accessSaveMember_(b) {
  const email = accessMail_(b.email);
  if (email.length > 254 || !/^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+$/.test(email)) throw new Error('メールアドレスの形式が正しくありません。');
  if (ACCESS_STATES.indexOf(b.state) < 0) throw new Error('状態は「許可」「申請中」「拒否」から選んでください。');
  const wanted = Array.isArray(b.sites) ? b.sites : [];
  const sites = accessSites_(wanted);
  // 空欄は「全サイト」の意味になるため、読み取れないサイト名を黙って捨てない
  if (sites.length !== wanted.length) throw new Error('サイト名に使えない文字が含まれています。');

  const same = accessRows_('members').filter(function (x) { return accessMail_(x.v[0]) === email; });
  if (b.isNew === true && same.length) throw new Error('このメールアドレスは、すでに一覧にあります。');
  const old = same.length ? same[0].v : ['', '', '', '', '', '', ''];
  const text = function (v, before) { return safeCell_(v === undefined ? String(before).replace(/^'/, '') : String(v).trim().slice(0, 100)); };
  const row = [safeCell_(email), b.state, sites.join(', '), text(b.name, old[3]), old[4],
    old[5] || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'), text(b.memo, old[6])];
  const sheet = accessSheet_('members');
  if (!same.length) { sheet.appendRow(row); return; }
  sheet.getRange(same[0].no, 1, 1, row.length).setValues([row]);
  same.slice(1).reverse().forEach(function (x) { sheet.deleteRow(x.no); });
}

function accessDeleteMember_(b) {
  const email = accessMail_(b.email);
  const sheet = accessSheet_('members');
  accessRows_('members').filter(function (x) { return accessMail_(x.v[0]) === email; }).reverse()
    .forEach(function (x) { sheet.deleteRow(x.no); });
}

function accessSaveLimit_(b) {
  const site = String(b.site || '').trim();
  if (site !== '*' && !/^[A-Za-z0-9._-]{1,100}$/.test(site)) throw new Error('サイト名を、リポジトリ名で入力してください。');
  const num = function (v, name) {
    const n = Number(v);
    if (v === '' || v === null || v === undefined || !isFinite(n) || n < 0 || n > 1000000) throw new Error(name + 'は、0以上の数字で入力してください。');
    return n;
  };
  const row = [site, Math.floor(num(b.calls, '回数')), num(b.yen, '金額'), safeCell_(String(b.memo || '').trim().slice(0, 100))];
  const sheet = accessSheet_('limits');
  const same = accessRows_('limits').filter(function (x) { return String(x.v[0]).trim() === site; });
  if (b.isNew === true && same.length) throw new Error('このサイトの上限は、すでにあります。');
  if (same.length) sheet.getRange(same[0].no, 1, 1, row.length).setValues([row]);
  else sheet.appendRow(row);
}

function accessDeleteLimit_(b) {
  const site = String(b.site || '').trim();
  if (site === '*') throw new Error('「ほかの全サイト」の上限は削除できません。');
  const sheet = accessSheet_('limits');
  accessRows_('limits').filter(function (x) { return String(x.v[0]).trim() === site; }).reverse()
    .forEach(function (x) { sheet.deleteRow(x.no); });
}

/** 1時間ごとの見張り（checkAlerts）から呼ばれ、新しい登録の申し込みをメールで知らせます。 */
function notifyRequests_() {
  try {
    const ss = getLogSpreadsheet_();
    if (!ss || !ss.getSheetByName(ACCESS_SHEETS.members[0])) return;
    const list = getAccess_().members.filter(function (m) { return m.state === '申請中'; });
    const props = PropertiesService.getScriptProperties();
    const seen = String(props.getProperty('ACCESS_NOTIFIED') || '');
    const fresh = list.filter(function (m) { return m.at > seen; });
    if (!fresh.length) return;
    MailApp.sendEmail(alertEmail_(), '【Gemini検針票】会員登録の申し込みが' + fresh.length + '件あります',
      fresh.slice(0, 20).map(function (m) { return '・' + (m.name || '（名前なし）') + '　' + m.email + '　' + m.asked.join(', '); }).join('\n') +
      '\n\n「許可の管理」で、許可するか選んでください。\nhttps://kenken6291.github.io/gemini-usage-logger/#access\n\n' +
      '許可したあと、本人にもう一度登録するよう伝えてください。');
    props.setProperty('ACCESS_NOTIFIED', fresh.reduce(function (a, m) { return m.at > a ? m.at : a; }, seen));
  } catch (e) {
    console.warn('申し込みのお知らせに失敗: ' + ((e && e.message) || e));
  }
}

function maskApiKey_(key) {
  if (!key || key.length < 6) return '***';
  return `...${key.slice(-4)}`;
}

/**
 * GAS単体での動作確認用テスト関数
 */
function test_callGeminiWithLog() {
  const res = callGeminiWithLog({
    appName: 'nokori-mono2',
    projectHint: 'nokori-mono',
    model: 'gemini-3.8-flash',
    payload: {
      contents: [{ parts: [{ text: '冷蔵庫の余り物で1品提案して' }] }],
    },
  });
  Logger.log(JSON.stringify(res).slice(0, 300));
}

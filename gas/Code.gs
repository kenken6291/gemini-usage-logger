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
const APP_VERSION = '2.7.1';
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

    // GitHub からの自動反映が、新しい版になったか確かめるために使う
    if (body.action === 'getVersion') return json_({ ok: true, version: APP_VERSION });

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
    if (['getAccess', 'saveMember', 'deleteMember', 'saveLimit', 'deleteLimit', 'resendGuide', 'dismissSite'].indexOf(body.action) >= 0) {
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
    if (['checkAlerts', 'checkRequests'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('checkAlerts').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('checkRequests').timeBased().everyMinutes(5).create();
  Logger.log('急増のお知らせ: 1日 ' + alertLimit_() + '円を超えたら ' + (alertEmail_() || '（宛先不明。ALERT_EMAIL を設定してください）') + ' へメール');
  PropertiesService.getScriptProperties().setProperty('SETUP_VERSION', APP_VERSION);
  const pin = PropertiesService.getScriptProperties().getProperty('VIEW_PIN');
  Logger.log('準備できました: ' + ss.getUrl());
  Logger.log(pin ? 'VIEW_PIN: 設定済み' : '⚠ スクリプト プロパティ VIEW_PIN（暗証番号）を設定してください');
}

/** 版が変わっていたら setup を自動で行う（1時間ごとの見張りから呼ばれる。自動反映のあと、手で実行しなくて済むように） */
function autoSetup_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SETUP_VERSION') === APP_VERSION) return;
  try {
    setup();
  } catch (e) {
    console.warn('自動の setup に失敗しました。編集画面で setup を1回実行してください: ' + ((e && e.message) || e));
  }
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
  autoSetup_();
  checkRequests(); // 会員登録の申し込み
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
  siteMail_(alertEmail_(), '【Gemini検針票】今日の利用料が' + Math.round(total) + '円になりました',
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
  members: ['site_members', ['メールアドレス', '状態', '使えるサイト（空欄＝全部）', '名前', '申請したサイト', '申請日時', 'メモ', '仮パスワードの案内済み', '許可待ちの連絡日']],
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
    resendGuide: function () {},
    dismissSite: accessDismissSite_,
  }[body.action];
  let jobs = [];
  let access = null;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    run(body);
    if (body.action === 'saveMember') jobs = takeIssueJobs_(accessMail_(body.email), 10);
    access = getAccess_();
    if (body.action === 'resendGuide') {
      const m = access.members.filter(function (x) { return x.email === accessMail_(body.email); })[0];
      if (!m || m.asked.indexOf(body.site) < 0 || !memberCanUse_(m, body.site)) throw new Error('許可されていないか、申し込みのないサイトです。');
      jobs = [{ email: m.email, name: m.name, site: body.site, again: true }];
    }
  } finally {
    lock.releaseLock();
  }
  if (jobs.length) access.results = issueAccounts_(jobs); // サイトとのやりとりは時間がかかるので、ロックの外で行う
  return access;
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
  } else if (kind === 'members' && String(sheet.getRange(1, 8).getValue()) === '') {
    sheet.getRange(1, 8, 1, 2).setValues([def[1].slice(7)]); // 以前の版で作ったシートに列を足す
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
        row: x.no,
        email: accessMail_(r[0]),
        state: state === '' ? '許可' : ACCESS_STATES.indexOf(state) >= 0 ? state : '拒否', // 各サイトの判定と同じ
        sites: accessSites_(r[2]),
        name: String(r[3]).replace(/^'/, ''),
        asked: accessSites_(r[4]),
        at: r[5] instanceof Date ? Utilities.formatDate(r[5], 'Asia/Tokyo', 'yyyy-MM-dd HH:mm') : String(r[5]),
        memo: String(r[6]).replace(/^'/, ''),
        issued: accessSites_(r[7]),
        receipt: String(r[8]) !== '',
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
  const old = same.length ? same[0].v : ['', '', '', '', '', '', '', '', ''];
  const text = function (v, before) { return safeCell_(v === undefined ? String(before).replace(/^'/, '') : String(v).trim().slice(0, 100)); };
  const row = [safeCell_(email), b.state, sites.join(', '), text(b.name, old[3]), old[4],
    old[5] || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'), text(b.memo, old[6]), old[7], old[8]];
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

/** 許可済みの人の、追加の申し込みを見送る（申し込みの記録から、そのサイトだけ消す） */
function accessDismissSite_(b) {
  const email = accessMail_(b.email);
  const sheet = accessSheet_('members');
  accessRows_('members').filter(function (x) { return accessMail_(x.v[0]) === email; }).forEach(function (x) {
    sheet.getRange(x.no, 5).setValue(accessSites_(x.v[4]).filter(function (s) { return s !== b.site; }).join(', '));
  });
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

/** 見張り（checkRequests）から呼ばれ、新しい登録の申し込みをメールで知らせます。 */
function notifyRequests_() {
  try {
    const props = PropertiesService.getScriptProperties();
    let seen = [];
    try { seen = JSON.parse(props.getProperty('ACCESS_NOTIFIED_KEYS') || '[]'); } catch (e) { /* 壊れていたら知らせ直す */ }
    // 同じ人が別のサイトにも申し込んだら、そのことも知らせる
    const keys = [];
    const fresh = [];
    getAccess_().members.forEach(function (m) {
      const sites = waitingSites_(m).filter(function (s) {
        const key = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, m.email + '|' + s)).slice(0, 10);
        keys.push(key);
        return seen.indexOf(key) < 0;
      });
      if (sites.length) fresh.push({ name: m.name, email: m.email, sites: sites });
    });
    if (fresh.length) {
      const text = fresh.slice(0, 20).map(function (m) {
        return '・' + (m.name || '（名前なし）') + '\n　' + m.email + '\n　' + m.sites.map(siteTitle_).join('、');
      }).join('\n') + (fresh.length > 20 ? '\n…ほか' + (fresh.length - 20) + '件' : '') +
        '\n\n許可するか選んでください。許可すると、本人に仮パスワードが届きます。\n' + ACCESS_PAGE_URL;
      const title = '会員登録の申し込みが' + fresh.length + '件あります';
      siteMail_(alertEmail_(), '【Gemini検針票】' + title, text);
    }
    const next = JSON.stringify(keys);
    if (next !== JSON.stringify(seen)) props.setProperty('ACCESS_NOTIFIED_KEYS', next);
  } catch (e) {
    console.warn('申し込みのお知らせに失敗: ' + ((e && e.message) || e));
  }
}

const ACCESS_PAGE_URL = 'https://kenken6291.github.io/gemini-usage-logger/#access';

/* ========== 許可したら、止めていた登録の続きを行う ==========
 * 許可された人の登録を、申し込み先のサイトの GAS にもう一度送ります。サイト側がいつもどおり会員を作り、仮パスワードを送ります。
 * 登録時に地域や性別などの入力が要るサイト（REGISTER_MANUAL）では、代わりに「許可されました。もう一度登録してください」とメールします。
 * サイトの GAS の URL を変えたときは、ここも直してください。[表示名, デプロイID]
 */
const REGISTER_SITES = {
  '10y-nikki': ['10年日記', 'AKfycbyYqcZEW76V7JyHqoF8NdZh_7prmEMu0mZjwgYpa4SeCAIbOQd7sP38W639VXKM0oEJmg'],
  'ano-basho-flight': ['あの場所は今 イーグル隊長の空中散歩', 'AKfycbx8EiFChsysjJAe9kHTF1kHJdcjKnsTRWrn2XgeEKpvC8CP0YUcmO_qhRuS3zkQTPbN'],
  'anokoro-timemachine': ['あの頃の流行タイムマシン', 'AKfycbyf4urr3Hb0skv4iRSOa6NH78HTicl_Zv381RnFkV-qIoJymfwEPLgugT6L6PjrpKed'],
  'ashiato-cho': ['あしあと帳', 'AKfycbyrPkFgwJUoHEdlZF1oYJO-qeWaacN7n1DjupTAcw_58sUBxqKHlFLljFTHDNfrDDeC'],
  'ball-kanseito': ['ボール管制塔～タスク管理', 'AKfycbwRtwC8UG6W3MoMJggg0iBrUm0cefnffG9Ynyu-wrUjsbzturdanPJ-zlJwZJvkpqdvRQ'],
  'bunshin-presence': ['ぶんしんプレゼンス', 'AKfycbxFZ-rEfbstBGCbtrr-2LVPb5ZYxDzWZzxmUyKIKbkJCNLAx4dKquH3s3nmu1SWNv-V'],
  'camp-shiori': ['キャンプしおり', 'AKfycbyC6YHYRwtdgtwCYcvQrFm8IHrM5EnZSI2p88dOzJefbVF4sYHWr-IkEChTfwFrLb6lNQ'],
  'cd-dubbing': ['CDダビング工房', 'AKfycbxd9mMHlW0UBtRhC_jhjwpfA1-JcBir3stTx3qj737GqMKppCm1ylkuIGouzwrFKtL7pQ'],
  'cycling-community': ['サイクリングコミュニティ', 'AKfycbzqy5bUZIUtJm-9KMEOGzbNl66rbTVZe0hm9HEBvo765PP07JVDdTaU-l6gqVn4pz3d'],
  'eagle-captain': ['鷲の目紀行', 'AKfycbyg4n9zdoiuM1p0iCEb4t4KPjRfovJjeMAyZgHD_ClOcDyUsCBlaLbIIjKsjoCoziplTQ'],
  'eagle-genchi-flight': ['現地集合フライト', 'AKfycbx0Anh2ZMYHW55hnCc69PsYDh86iYNPfPAIePWvzjrY8uQ42HeNnRo9nRIH7q_tQpCPGg'],
  'eikaiwa-time-attack': ['Speak in 3', 'AKfycbwaIg_BJ5AP_rAwYknfQY69pyssjs90YAohZMo8daOjtNQzE1IH6PY-gKGrGYSSS0619Q'],
  'fudan-style': ['FUDAN, パーソナルスタイリストAI', 'AKfycbzOgu1bApG9tSIylfsxJjEc1ykIx8irvlhYrCU87tT7xCOAfQz5oJ0ZlaUd4MYBPq4'],
  'gokinjo-marche': ['ご近所マルシェ＆助け合い広場', 'AKfycbyDviAtNzjO87jh3SaYXfT12RIBCSFgLm6kojO-fPuxyV98RTvReMkXJktywLyaD-0'],
  'hitofude-tetsutabi': ['ひとふで鉄旅～JR完乗コレクション', 'AKfycbz5ZwX4ZmWX9UYqt4WYGWiHmhBchMH6I2q6FymwAcEzNFSjymFzUlEqoVWxoMixgBOZ'],
  'hitorigoto': ['ひとりごと', 'AKfycbxmEwPmE7Cyk3dbbqFeulaX1oJl75OmfQXubFzOOctnq9MsyckyngFs49oQeZwqp3ICVA'],
  'hyakusen-tabi': ['百選たびノート', 'AKfycbyzpfG7EDzgsoAquJeibBlrv6XUaJryiCCFszYn4EXfsBlWiYbywCPPOPrk4OsUmw2b8A'],
  'ichigyo-sutori': ['一行ストーリー', 'AKfycbySlecFda1krWLUGBrVXGuMuCeh-ZtWgMqLnmazowpf3GP-QwKSNPzsM7UqKPrsQ35F'],
  'ima-coco': ['今CoCo（いまココ）', 'AKfycbxxQSPk7DVxkqxCOg-7ptiq7kYNumIdaHkaRwnPsbxf7Tv8diDNPvlFXrtepWp2gKb5qw'],
  'jun-kissa': ['純喫茶・レストラン巡りログ', 'AKfycbxTguHL6mPn5FaD1qvXWz8sgHg-oOrPbhPG48sCqZLDD9M7I65OhDUCR9Mqi5c10XI8'],
  'kagami-ai': ['かがみAI ～ヘア＆メイク試着室', 'AKfycbybkQgdG4a9qMdUOg3421jSmaAvYSN5zJ6dzBVybL86WwK6aiCNweBRnB7AH-HaO8Xa'],
  'kaijo-kurabe': ['会場さがし', 'AKfycbzZwBHsLsDFW39fCvXl4qJ63y97Bc85Ial_7pRDu_fZByUEbdoNOrAc6BEs_ECl8Hrs'],
  'koe-iro-map': ['こえいろマップ～マッチングサイト', 'AKfycbxOIQTyUYkIOZu7LqfUeMjJKEQp6uIhjex-b6IqnxoysEi5MtzODnxI_x4c8DGMY7mr'],
  'kumap': ['くまっぷ', 'AKfycbzEd1fkXCCS8uIB3Tlxk1XFlERGClWko7CFgTu9jweEDT2QEgGouCS_UHRuQ0rVh6_x7w'],
  'kurashi-mitooshi': ['住まいとくらし みとおし帳', 'AKfycbxzU4v4zR7InXYURgPRTlqkgQf_uTU-m1l2W3aG0vCvA_lKrmNo5rC08JCuuYSjtuGBvw'],
  'kyou-no-ikku': ['今日の一句', 'AKfycbxPTJFL_55aP8x52OPGN7f9iBc8BlZuRZePa6aol1VVEzw0flJgBnPJ5rfGO7TqGnl1pg'],
  'maboroshi-photo': ['まぼろしフォト', 'AKfycbzFZ4kwCPUHJNy5NceV70XHM6p6JYBC4PsKTfl2Cz7tOQu0QiRYoEgM3o_KWM0qhwh9fA'],
  'machi-akari': ['まちあかり', 'AKfycbwiND8Gl1dlmpuNuGoY1gYN6-UMyKcqMPqnaqv9tXU-vrY4wcHG0pEwL1Bb9DsjMybs'],
  'machi-arena': ['まちアリーナ～リアルに遊ぶ', 'AKfycbx6lmMss5gvFhLayveESPPL3Ead0Thlnft86CNFo1Y7cKLibYQQ94i3IGWtlBNebwCYiQ'],
  'machi-machi': ['machi-machi', 'AKfycbwwuTWJmr2pGDZiomThNFEXkMxTKMvvrXWfetFSJOfqdc77eD4SNZzlXFXm-ONhsu1eiA'],
  'machi-no-kataribu': ['街の語り部', 'AKfycbzcwCWpaRIEPHL0PbaXb8vcJVzhEUEGz4LhM_G2iSW-DYsXQBYe5rng-rh79WK2cUcfOw'],
  'madobe': ['まどべ', 'AKfycbwjYc4KFNTjEqkgi6Vxjhn3WFtmOBQ3kuEniJMDgWhNa87wwABx7r_afPS7D7MZuX6Hfw'],
  'memo-memo': ['音声メモ＆コミュニティ', 'AKfycbyRCbTgREW2bVq5YklHZkA5ZDu-EwlanNZ5AxWB9_gdTyDBie4w8QRX2Bx1g-f4ND6CLg'],
  'minna-radio': ['NEON WAVE RADIO', 'AKfycbw_aR-6dDuVc0mjwSHuHzynUnNM27i1CqOy2ayHE_VEpCIb1sYNQGndBLf9yQM4zu65'],
  'monogatari-kamishibai': ['ものがたり紙芝居', 'AKfycbzTR2q7J2LvuCwxuRWqfpZnywuVK8d1huRa_HAiCQV8NKXJ8zBMpu94EMolseVg6g27Vg'],
  'moyamoya-memo': ['もやもやメモ', 'AKfycbz9tERkbw8Jm31kclu0scSYszmCDPPmhqAFtaK5ylZXpRhv6wnq7jKVXq0plGzCihSO'],
  'my-yoyaku': ['マイ予約サイト', 'AKfycbyLOpyCq5ofL7Qz6OsugXhDBp6IdXm3pvBdt1vL_bpN6mLwVF7dctPd1kEyBafTTFjI'],
  'nagara-kiki': ['ながら聴き', 'AKfycbwfuR-m17cQY-i27U12rLRMjZMEz2roXuF8gMBxzdm9H_VyqBJMuvtLYa6LmN70WoNihw'],
  'nekonarabe': ['ねこならべ', 'AKfycbw_TvouKo-t0UXyHv5-iAGmQOLOBgVgITNgaKGqXGOr4Jk1SIdRhJezHeBpfENaXTPaMg'],
  'nenkin-ikou-sim': ['再雇用〜65歳〜年金受給 移行シミュレーター', 'AKfycbyq9jhK2V9WAUTQCWgz4JoZNboweySndK71GDl71VU8qonHpO36arI8mifrlzmTgokq_g'],
  'nokori-mono2': ['のこりものレシピ', 'AKfycbxns2T5Ic1C5EGkW33jKfPR4j258w572kTaIFqm_0BTnobtze8Hbnkl_7l1R17kcnWS'],
  'obsidian-daily-poster': ['Obsidian Daily Poster', 'AKfycby89KUiJBfEt1yW_BrOqRKhSRhg06y2HFjV9ZPbf5Vp7y8fxiNZsvtjlz3D8V3ohhhf'],
  'obsidian-shoko-ai': ['Obsidian書庫AI', 'AKfycbxOzDYqkR27g1MI2SJexm4EtpIHnGKUoKdyQM71C3ok16-IYDIun5QzBConJTxbHynknQ'],
  'obsidian_send': ['健二保管庫', 'AKfycbwf9ROswJQ3oawIBtCWJc71CKbgJE1bZ04uDe85lCLVzR40x8xz4Lk4d15FVL-PuFel'],
  'omiai-keiko': ['お見合い稽古', 'AKfycbwomPEDEZONIYfzld5GqEYBL0O3-37txQSTf9spMe810yBzTpTddiV030yEYRzRnZLr'],
  'omoide-fusen': ['おもいで付箋ボード', 'AKfycbzw5OeeBDuEbNiJPPCTYs6cfewKZdWUt334vDL1PP6_syo34C_PP1wgkiFgd6fS0lM7'],
  'oto-dashi': ['おとだし工房', 'AKfycbxAieT7zUnzvdLi8e3X02htmJGvbPG7vXmPbYpCyieFpku2Ku6KOcbtlCkW7zvoQ6IM'],
  'otsunagi': ['おとつなぎ', 'AKfycbwfBfHSXA-TaYAoGwf7gQdCj3dfpoxLXdx2_HzvrrGuRjiMOHF5TbQ5InhpqLrthq8G'],
  'pdf-jpeg-studio': ['PDF⇔JPEG スタジオ', 'AKfycbxo2ZgmkdelNJDGbKLOblND0t7VZS6b4tabxzIcmjRAmym0U4oOrlp67vOtePGh5V3M'],
  'pet-translator': ['ペット会話通訳アプリ', ''],
  'receipt-kakeibo': ['レシート家計簿', 'AKfycbzJmO3WWtFMzSEMQupzHG-5jUGSKBrtI3q5vXYVLOLPwjZuMd0HcZBLjBNeo4ovArmV'],
  'rokaru-sozai': ['ご当地スーパー・銘菓発掘図鑑', 'AKfycbzzfcuSts3MG5UmPCRUuzbyRiUj54sM-MQZ2dMNIddfQuSwOFycU1TJNObMDfuu6A7zoA'],
  'RV_navi': ['RV_navi', 'AKfycbwC0JRLwjPg5eFxn5cpkQxmOhDBa_XAF0ustWcHZEAn1shhRfG7bWLBH34zZFDx0G-QHg'],
  'sekai-tsunagu-radio': ['せかいつなぐラジオ', 'AKfycbyvP5aMvll0-0wVq6qzE1ydyxN8DMqaBEIQcLd9cUR8H00_Gauo9zDVDZL88HAXWMg3'],
  'sekai-zatsudan': ['せかいザツダン', 'AKfycbzJsxz9ijdr_TVye-cnCotW3SK3S3DZuMwHiQKh7JKocWnOKaWCv3yPbsyiLxXu29M09g'],
  'shachu-haku': ['くるま旅マップ', 'AKfycbyKm4WC6C-EXBpe-DBji5zPcWfMuZiVovTZPV3L346Hh5wBIwpL7aa1WWEiyZQ0JMHplg'],
  'shokutaku-cho': ['食卓帳', 'AKfycbzHLbZzMjTqCuLsTp6QJWdGETWzJ7XNcI87VBA9anlFp-rziCQH4XosWBNo9j2sX80qyg'],
  'shorin': ['書林', 'AKfycbxzKPYIV6kF2ezgrikubnMAva1nmvljhJW8JBbD9-3RO1BqW3j5OmHQA7sz8kYfLAjePg'],
  'shosetsu-kobo': ['小説工房', 'AKfycby3gKyCAAxRgER4b2KEAs8Rz4DSsMIr_YrgARgyui4GlaUbuvH7XlgYdhq0aXu5fuSmEw'],
  'solo-camp-meetup': ['ソロキャン集合', 'AKfycbzD85h4lvlg6D0OJOBfNVY66BvE0TaEsVXv2qX16bgCwc4ownyJYcdveT1_xwphPE1X'],
  'sorakusa-tanken': ['そらくさ探検帳', 'AKfycbwW7D59A_-6WVMh_DdZgFWUaKVJG5-tP7i_XDvxB9QurmD0P7vooKR39ssZlTqI0uez'],
  'souzoku-mitooshi': ['相続みとおし帳', 'AKfycbzHSRvHnnZRk1v89K5luRt0QAe38U58COuoHvkmsh5GUW3pQjZk5xvhhGEIn3rXrUot'],
  'sumai-souba': ['すまいの相場帳', 'AKfycbwUDep7vWpPKclYPH59MFUFFB1uBTDVjpqOLSVK3zYpTzXKml0kkm-pahjQAb8eUK6A'],
  'tabearuki-map': ['たべある記マップ', 'AKfycbzGFXQhYjoAD9I0l_W1NlHAHjY1qOkCe1IMcTwmdQvJ7wONjl-C0JfINsqxoRYg60Po'],
  'tabi-shiori': ['旅のしおり', 'AKfycbytvsBAjAc52PybFKsZze-nPh-BCYJJmDkSadJpNwrlYTjygx2nLhB_COxLGCkDpi3S'],
  'tabimakura': ['旅枕', 'AKfycbxp_8--PHgph4rMn1BfJrq0gX18S7G_mPqYXgNoOd8t2Ns1qhO7k1vs2u163qUrm-Ss'],
  'tetsudo-no-tabi': ['鉄道の旅', 'AKfycbxB2s5ApH74AAhCNDOh4fxVSwlJQX4nxc1hp1En4blXMTHlBvzIUnhC4ZPokXg7Icsx1w'],
  'todolist': ['音声＊画像入力TODOリスト', 'AKfycbzl-5q6tn7__OZ4kYoyM2TEmndG-sFpsumsyMZ_YzgFz0O8vbI5fQH8CcZqE-fcjPLN'],
  'toukaido-53': ['仮想東海道五十三次ラリー', 'AKfycbxJ91FYovJzNgUg9xvPN0Yco_508bxmtQFcR9VE4NsRkklihm2GxbjtwfTlGDmqoySzLw'],
  'trend-rashinban': ['トレンド羅針盤', 'AKfycbyI75JG3_t7mSS2sr4CWU9DuoTIyg4tHXitIPwMUVXg2IEMeV9pj7Ry2sOUZFMMSqyn2Q'],
  'tsudoiba': ['つどいば', 'AKfycbz5FWRTKXqN2dzwcAScoVgSI6Ip1w1ChB1G0hSyMo5b2ksMApB9ufHSwvjreV-QhGE6'],
  'tsuri-camp-map': ['潮よみ釣りキャンプ帳', 'AKfycbzvJv4AowERv6KBdnocCCAFUbB4jddE5x9LGAKkaWYrUPsZtr6J2kf4rK4aYBCsz7l_ig'],
  'utage-karaoke': ['UTAGE', 'AKfycbwy8-ITYcLQwuVMZ21TiujniwlaQvNiZRSjwjZ-p8TgloTVea-3kR_WlFBrjPxzHouH'],
  'virtual-hiroba': ['Virtual Hiroba', 'AKfycbzl3KtAUBwK9FTWQklyDZBrZ2A4hgsIYLdBoFf8cVMgcdQiitg9k2h7RfjK2Pb3EmZi7w'],
  'wadachi-log': ['わだちログ', 'AKfycbwXbfaUtU6Vf8cwjY0z7GpMz8U5HTz6XqUjTjEQfFGxF01BMjYEMOio0kzrGl2CCbSn_Q'],
  'warikan-roulette': ['ワリカン・ルーレット', 'AKfycbwClA6NbxwJYbEzoNm8HVlg-aj7q3WnjQLtgugl3LQXGSdfsYPPcfvGcq6ix6PijZ0t'],
  'yamamichi-navi': ['やまみちナビ', 'AKfycbz6kEa1yq5mWUIp6LLH3o7dCh-YKXFNfxddb6ySORFAOMKvQh3Qrl8B2q4FWjkxs5Ez'],
  'yokatta-koto': ['今日の良かったこと', 'AKfycbwvYfwcOJLXMHeiI803_rWUsyVDgvJJWJViNn0_t7bEBxjZ-vE_YNz3UXlt_t8pa52H'],
  'yose-gaki': ['ありがとうボード', 'AKfycbyVeOFhvn-lqHo3AgmJhlhPgHHgLl0AEV3JtNFd4El2iXSmTY4y0_sXmftVL_Y5UiVAyw'],
  'yotei-hyo': ['予定表管理サイト', 'AKfycbywgza4WCrQaQZ3xROLlZN9-NwDFxQygi3T-G27nwB2cGkNMbXu_uBHlG2UxApKpJT6'],
  'yotei-share': ['タスクスケジューラ', 'AKfycbz51kPgC200O13koB8NMga5E1dAJ7AuulBX_6LORgKfmElC7r38TI2N_8By9EIuFmaGew'],
  'yoyaku-kanri': ['ReserveHub', 'AKfycbyHEXDFabdlHF0T9d4TkamZtJ-kx6w0aAyxgwXn4XnA3ndruwPXAtqrlwJUd8UOiApr'],
  'yoyaku-matome': ['予約まとめ帳', 'AKfycbz6oHWHMvakZTyhbEAEQSxENb9_eIB31WPeR9ntGp3MjrRGPtB1efHicOOcM9lBgqYZ'],
  'yuru-tsuna': ['ゆるつな', 'AKfycbyJIK74W42IjCbjSqOjvdksAIij0slhWIzDcpR0h7laAmOpWFB40V6VrROC2463r01A3A'],
  // 2027-01-02 追加。許可すると、もう一度登録してもらう案内が届くサイト
  'ai-douga-henshu': ['AI動画編集スタジオ', ''],
  'ai-katsuyo-shindan': ['AI活用診断', ''],
  'circle-board': ['サークル内掲示板', ''],
  'circle-schedule-sync': ['チーム掲示板', ''],
  'CycleNavi': ['CycleNavi', ''],
  'history-of-city': ['私の街の歴史', ''],
  'jibun-nenpyo': ['人生の棚卸し年表', ''],
  'job-jusho-henkan': ['ジョブ・住所 変換ツール', ''],
  'kakushite-photo': ['かくしてフォト', ''],
  'kyou-nani-shiyou': ['今日は何をしよう', ''],
  'oishii-ippai': ['美味しい1杯', ''],
  'sedaikan-honyakuki': ['昭和・平成・令和・Z翻訳機', ''],
  'streetview-reunion3': ['あの場所の今', ''],
  'teams-meeting-timer': ['会議タイマー', ''],
  'uta-tsukuru': ['うたつくる', ''],
  'video-pin-map': ['MapTube', ''],
  'virtual-tryon-users': ['かんたん仮想試着', ''],
};
const REGISTER_MANUAL = ['gokinjo-marche', 'omiai-keiko', 'machi-no-kataribu', 'yuru-tsuna', 'sekai-zatsudan', 'obsidian-daily-poster', 'pet-translator'];
const MAX_RECEIPT_MAILS_PER_DAY = 20; // 「許可待ち」メールの1日の最大通数（いたずらで他人に大量送信されるのを防ぐ）

/** サイトごとの登録内容。同意は、申し込みの画面で本人がチェックした項目です。 */
function registerBody_(site, email, name) {
  const all = {};
  ('notice caution cautions disclaimer selfResponsibility selfResp self ownRisk selfResolution copyright betweenParties parties ' +
    'partiesResolve disputes dispute trouble terms rights privacy risk responsibility location').split(' ').forEach(function (k) { all[k] = true; });
  const onlyTrue = ['RV_navi', 'minna-radio', 'my-yoyaku', 'nagara-kiki', 'hitofude-tetsutabi', 'yoyaku-matome', 'ima-coco'].indexOf(site) >= 0;
  const b = {
    email: email, nickname: name, nick: name, name: name, userName: name, username: name, display_name: name, displayName: name,
    agree: onlyTrue ? true : all, agreements: all, consents: all, agreed: true,
    agreeTerms: true, agreedTerms: true, agreeSelf: true, agreeDisclaimer: true, agreeRights: true,
  };
  if (site === 'nagara-kiki') b.termsVersion = '2026-11-07';
  if (site === 'ima-coco') b.agreements = ['notice', 'disclaimer', 'self', 'parties'];
  if (site === 'tsuri-camp-map') b.agreed = [1, 2, 3, 4, 5, 6];
  if (site === 'cd-dubbing') b.agreed = all;
  // サイトによって受け取り方が違うため、同じ内容を入れ子でも渡す
  const copy = JSON.parse(JSON.stringify(b));
  b.params = copy; b.data = copy; b.payload = copy;
  b.action = { shorin: 'auth.register', 'memo-memo': 'signup', 'shokutaku-cho': 'signup' }[site] || 'register';
  if (site === 'shokutaku-cho') b.type = 'signup';
  return b;
}

/** サイトからの返事を読み取る → { state: 'sent' | 'already' | 'failed', password, error } */
function readRegisterReply_(text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { return { state: 'failed', error: 'サイトの GAS から正しい返事がありませんでした' }; }
  const inner = d.data && typeof d.data === 'object' ? d.data : {};
  const err = d.error && typeof d.error === 'object' ? [d.error.code, d.error.message].filter(Boolean).join(' ') : [d.error, d.code, d.message].filter(Boolean).join(' ');
  const ok = d.ok === true || d.success === true || d.status === 'ok' || d.status === 'success' || d.result === 'success';
  if (ok) {
    const byMail = d.mailed === true || d.mailSent === true || inner.mailed === true || inner.mailSent === true;
    const shown = /仮パスワード[:： ]+([\x21-\x7e]{6,40})(?:\s|$)/.exec(String(d.message || ''));
    return { state: 'sent', password: byMail ? '' : String(d.tempPassword || inner.tempPassword || (shown && shown[1]) || '') };
  }
  if (/登録済|既に登録|すでに登録|email_taken|exists|duplicate/i.test(err)) return { state: 'already' };
  return { state: 'failed', error: err.trim().slice(0, 120) };
}

/** 許可を待っているサイト。許可済みの人が、許可していない別のサイトに申し込んだ分も含む */
function waitingSites_(m) {
  if (m.state === '拒否') return [];
  return m.asked.filter(function (s) { return !memberCanUse_(m, s); });
}

function memberCanUse_(m, site) { return m.state === '許可' && (!m.sites.length || m.sites.indexOf(site) >= 0); }

/** まだ案内していない申し込みを取り出し、二重に送らないよう先に印を付ける（ロック中に呼ぶこと） */
function takeIssueJobs_(email, max) {
  const sheet = accessSheet_('members');
  const jobs = [];
  getAccess_().members.forEach(function (m) {
    if (email && m.email !== email) return;
    const todo = m.asked.filter(function (s) { return memberCanUse_(m, s) && m.issued.indexOf(s) < 0; }).slice(0, Math.max(0, max - jobs.length));
    if (!todo.length) return;
    sheet.getRange(m.row, 8).setValue(m.issued.concat(todo).join(', '));
    todo.forEach(function (s) { jobs.push({ email: m.email, name: m.name, site: s }); });
  });
  SpreadsheetApp.flush(); // サイト側が「許可」を読めるように、先に書き込みを終わらせる
  return jobs;
}

/** 申し込み先のサイトへ登録の続きを送り、本人にメールで知らせる */
function issueAccounts_(jobs) {
  const results = jobs.map(function (j) {
    return { email: j.email, site: j.site, again: !!j.again, name: j.name, state: 'guide', password: '', error: '' };
  });
  const auto = results.filter(function (r) { return REGISTER_SITES[r.site] && REGISTER_SITES[r.site][1] && REGISTER_MANUAL.indexOf(r.site) < 0; });
  if (auto.length) {
    const requests = auto.map(function (r) {
      return {
        url: 'https://script.google.com/macros/s/' + REGISTER_SITES[r.site][1] + '/exec',
        method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true,
        payload: JSON.stringify(registerBody_(r.site, r.email, String(r.name || '').slice(0, 16) || r.email.split('@')[0].slice(0, 16))),
      };
    });
    let replies = null;
    try { replies = UrlFetchApp.fetchAll(requests); } catch (e) { console.warn('登録の続きを送れませんでした: ' + e.message); }
    auto.forEach(function (r, i) {
      const x = replies ? readRegisterReply_(replies[i].getContentText()) : { state: 'failed', error: 'サイトにつながりませんでした' };
      r.state = x.state; r.password = x.password || ''; r.error = x.error || '';
    });
  }
  return results.map(function (r) {
    let mailed = true;
    // 登録済みの人には、送り直しを頼んだときだけ知らせる
    if (r.state !== 'already' || r.again) {
      try { sendApprovedMail_(r); } catch (e) { mailed = false; console.warn('許可のお知らせを送れませんでした: ' + e.message); }
    }
    return { site: r.site, state: r.state, error: r.error, mailed: mailed }; // 仮パスワードは画面に返さない
  });
}

function siteTitle_(site) { return (REGISTER_SITES[site] && REGISTER_SITES[site][0]) || site; }
function siteUrl_(site) { return 'https://kenken6291.github.io/' + site + '/' + (site === 'circle-schedule-sync' ? 'account.html' : ''); }

function sendApprovedMail_(r) {
  const body = ['「' + siteTitle_(r.site) + '」の会員登録が許可されました。', ''];
  if (r.state === 'sent') {
    if (r.password) body.push('仮パスワード： ' + r.password, '', '次のページを開き、メールアドレスと仮パスワードでログインしてください。');
    else body.push('仮パスワードは、このメールとは別に、サイトから届きます。', '届いたら次のページを開き、メールアドレスと仮パスワードでログインしてください。');
    body.push(siteUrl_(r.site), '', '仮パスワードには期限があります。届いたら早めにログインしてください。',
      '届かないときや期限が切れたときは、ログイン画面の「パスワードを忘れた方」から、仮パスワードを再発行してください。');
  } else if (r.state === 'already') {
    body.push('すでに会員登録が済んでいます。', 'ログイン画面の「パスワードを忘れた方」から、仮パスワードを再発行してください。', siteUrl_(r.site));
  } else {
    body.push('お手数ですが、次のページから、もう一度「新規登録」をしてください。今度は仮パスワードがすぐに届きます。', siteUrl_(r.site));
  }
  body.push('', '※ 迷惑メールフォルダもご確認ください。', '※ お心当たりがない場合は、このメールを破棄してください。');
  siteMail_({ to: r.email, subject: '【' + siteTitle_(r.site) + '】会員登録が許可されました', body: body.join('\n'), name: siteTitle_(r.site) });
}

/** 「許可待ち」になった人に、受け付けたことを知らせる（1人1回。本人が書いた文字はメールに入れない） */
function sendReceipts_() {
  const props = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const sent = String(props.getProperty('RECEIPT_MAILS') || '').split('|');
  let count = sent[0] === today ? Number(sent[1]) || 0 : 0;
  const sheet = accessSheet_('members');
  getAccess_().members.forEach(function (m) {
    const waiting = waitingSites_(m);
    if (m.receipt || !waiting.length || count >= MAX_RECEIPT_MAILS_PER_DAY) return;
    sheet.getRange(m.row, 9).setValue(today);
    count++;
    props.setProperty('RECEIPT_MAILS', today + '|' + count);
    const title = waiting.map(siteTitle_).join('」「');
    try {
      siteMail_({
        to: m.email, name: siteTitle_(waiting[0]), subject: '【' + siteTitle_(waiting[0]) + '】会員登録の申し込みを受け付けました（許可待ち）',
        body: ['「' + title + '」への会員登録の申し込みを受け付けました。', '', '今の状態： 許可待ち', '',
          'このサイトの会員登録は、管理者の許可が必要です。', '許可されると、ログインの方法をメールでお知らせします。それまでお待ちください。',
          'もう一度登録したり、仮パスワードを再発行したりする必要はありません。', '', '※ お心当たりがない場合は、このメールを破棄してください。'].join('\n'),
      });
    } catch (e) { console.warn('許可待ちのお知らせを送れませんでした: ' + e.message); }
  });
}

/** 5分ごとに実行。許可待ちのお知らせ、管理者へのお知らせ、シートで直接「許可」にした人への仮パスワード発行をします。 */
function checkRequests() {
  const ss = getLogSpreadsheet_();
  if (!ss || !ss.getSheetByName(ACCESS_SHEETS.members[0])) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  let jobs = [];
  try {
    sendReceipts_();
    notifyRequests_();
    jobs = takeIssueJobs_('', 10);
  } finally {
    lock.releaseLock();
  }
  if (jobs.length) issueAccounts_(jobs);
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

/* =========================================================
 * メールの差出人（スクリプトプロパティ MAIL_FROM で指定）
 *   - 実行アカウントの Gmail に「他のメールアドレス」として登録・確認済みのアドレスだけ使えます
 *   - 未設定・未登録のときは、これまでどおりの差出人で送ります（会員登録は止まりません）
 *   - 貼り付け後、testMailFrom を1回実行して権限を承認してからデプロイしてください
 * ======================================================= */
const SITE_MAIL_FROM_DEFAULT = '';

/** sendEmail と同じ使い方。オブジェクト1つでも、宛先・件名・本文・オプションの順でも渡せる */
function siteMail_(to, subject, body, options) {
  const mail = to && typeof to === 'object' ? Object.assign({}, to) : Object.assign({ to: to, subject: subject, body: body }, options || {});
  const from = siteMailFrom_();
  const opts = Object.assign({}, mail);
  ['to', 'subject', 'body'].forEach(function (k) { delete opts[k]; });
  if (!from) return MailApp['sendEmail'](mail);
  opts.from = from;
  // GmailApp は絵文字が化けるため、件名と本文からは外し、HTML では文字参照にする
  const plain = function (s) { return String(s == null ? '' : s).replace(/[\u{10000}-\u{10FFFF}]\uFE0F?/gu, ''); };
  if (opts.htmlBody) opts.htmlBody = String(opts.htmlBody).replace(/[\u{10000}-\u{10FFFF}]/gu, function (c) { return '&#' + c.codePointAt(0) + ';'; });
  return GmailApp['sendEmail'](mail.to, plain(mail.subject), plain(mail.body), opts);
}

/** MAIL_FROM が差出人として使えればそのアドレス、使えなければ '' */
function siteMailFrom_() {
  const want = String(PropertiesService.getScriptProperties().getProperty('MAIL_FROM') || SITE_MAIL_FROM_DEFAULT).trim().toLowerCase();
  if (!want) return '';
  try {
    const hit = GmailApp.getAliases().filter(function (a) { return String(a).trim().toLowerCase() === want; })[0];
    if (hit) return hit;
    console.warn('MAIL_FROM が Gmail の差出人に登録されていないため、実行アカウントのアドレスで送ります');
  } catch (e) {
    console.warn('MAIL_FROM を確認できないため、実行アカウントのアドレスで送ります: ' + e);
  }
  return '';
}

/** エディタから実行：権限を承認し、MAIL_FROM が使えれば、そのアドレスあてにテストメールを送る */
function testMailFrom() {
  const want = String(PropertiesService.getScriptProperties().getProperty('MAIL_FROM') || SITE_MAIL_FROM_DEFAULT).trim();
  const aliases = GmailApp.getAliases();
  if (!want) { Logger.log('MAIL_FROM は未設定です。実行アカウントのアドレスで送ります。使える差出人：' + (aliases.join('、') || 'なし')); return; }
  const from = siteMailFrom_();
  if (!from) {
    Logger.log('MAIL_FROM は差出人として使えないため、実行アカウントのアドレスで送ります（MAIL_FROM が実行アカウント自身なら、このままで問題ありません）。使える差出人：' + (aliases.join('、') || 'なし'));
    return;
  }
  siteMail_(want, '差出人のテスト', 'このメールの差出人が MAIL_FROM のアドレスなら設定完了です。');
  Logger.log('OK：差出人 ' + from + ' でテストメールを送りました');
}

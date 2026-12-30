/**
 * GitHub Pages（Webアプリ）から POST されたリクエストを受け取り、
 * Gemini API を呼び出して利用ログをスプレッドシートへ自動記録します。
 *
 * 事前設定（スクリプト プロパティ）:
 * - GEMINI_API_KEY     : Gemini API キー（例: nokori-mono のキー）
 * - LOG_SPREADSHEET_ID : 記録先スプレッドシートID（省略時は紐づきシートを使用）
 * - LOG_SHEET_NAME     : シート名（省略時は "gemini_usage_log"）
 */

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const body = JSON.parse(raw);

    const res = callGeminiWithLog({
      appName: body.appName || 'unknown-web',
      projectHint: body.projectHint || 'nokori-mono',
      model: body.model || 'gemini-3.8-flash',
      payload: body.payload,
    });

    return ContentService
      .createTextOutput(JSON.stringify(res))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({
        error: {
          message: String(err && err.message ? err.message : err),
        },
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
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
  });

  if (errorMessage) {
    throw new Error(`Gemini API Error (${statusCode}): ${errorMessage}`);
  }

  return parsed;
}

function appendGeminiLogRow_(rowObj) {
  const props = PropertiesService.getScriptProperties();
  const spreadsheetId = props.getProperty('LOG_SPREADSHEET_ID');
  const sheetName = props.getProperty('LOG_SHEET_NAME') || 'gemini_usage_log';

  const ss = spreadsheetId
    ? SpreadsheetApp.openById(spreadsheetId)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.appendRow([
        '日時(JST)',
        'アプリ名',
        'プロジェクト目安',
        'モデル名',
        'HTTPステータス',
        '成否',
        '入力トークン',
        '出力トークン',
        '合計トークン',
        '処理時間(ms)',
        'APIキー末尾',
        'エラー内容',
      ]);
      sheet.setFrozenRows(1);
    }

    sheet.appendRow([
      rowObj.timestampJst,
      rowObj.appName,
      rowObj.projectHint,
      rowObj.model,
      rowObj.statusCode,
      rowObj.ok ? 'OK' : 'NG',
      rowObj.promptTokens,
      rowObj.candidatesTokens,
      rowObj.totalTokens,
      rowObj.elapsedMs,
      rowObj.apiKeyMasked,
      rowObj.errorMessage,
    ]);
  } finally {
    lock.releaseLock();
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

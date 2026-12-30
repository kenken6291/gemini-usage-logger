/**
 * Gemini 利用量の記録部品（各サイトの GAS に1ファイル追加して使います）
 *
 * 使い方:
 * 1. サイトの GAS に「スクリプト」ファイルを追加し、この内容を貼り付ける
 * 2. 既存コードの UrlFetchApp.fetch( を geminiFetch_( に置換する
 *    （UrlFetchApp.fetchAll( は geminiFetchAll_( に置換）
 *    ※このファイル自身は置換しないでください
 * 3. geminiLogTest を1回実行して権限を承認する
 * 4. デプロイを管理 → 編集 → 新バージョン で更新する
 *
 * Gemini 以外への通信は、記録せずにそのまま通します。
 * 記録に失敗しても、サイト本体の動きは止まりません。
 */
const GEMINI_LOG_SITE = '__SITE_NAME__';
const GEMINI_LOG_SPREADSHEET_ID = '__SPREADSHEET_ID__';
const GEMINI_LOG_SHEET = '__SHEET_NAME__';

function geminiFetch_(url, options) {
  const startedAt = new Date();
  let res;
  try {
    res = options === undefined ? UrlFetchApp.fetch(url) : UrlFetchApp.fetch(url, options);
  } catch (err) {
    geminiLog_(url, options, null, startedAt, err);
    throw err;
  }
  geminiLog_(url, options, res, startedAt, null);
  return res;
}

function geminiFetchAll_(requests) {
  const startedAt = new Date();
  const list = UrlFetchApp.fetchAll(requests);
  list.forEach(function (res, i) {
    const req = requests[i];
    geminiLog_(typeof req === 'string' ? req : req.url, req, res, startedAt, null);
  });
  return list;
}

function geminiLog_(url, options, res, startedAt, fetchError) {
  try {
    const m = String(url).match(/^https:\/\/generativelanguage\.googleapis\.com\/.*\/models\/([^:\/?]+):(generateContent|streamGenerateContent)/);
    if (!m) return;

    const status = res ? res.getResponseCode() : 0;
    const text = res ? res.getContentText() : '';
    const data = geminiLogParse_(text);
    const u = data.usageMetadata || {};
    const ok = status >= 200 && status < 300;
    let message = '';
    if (!ok) message = String((data.error && data.error.message) || (fetchError && fetchError.message) || text).slice(0, 300);

    const headers = (options && options.headers) || {};
    const inUrl = String(url).match(/[?&]key=([^&]+)/);
    const key = String(headers['x-goog-api-key'] || headers['X-Goog-Api-Key'] || (inUrl && inUrl[1]) || '');
    // エラー文に URL が含まれても、APIキーは記録しない
    if (key) message = message.split(key).join('***');
    if (/^[=+\-@]/.test(message)) message = "'" + message;

    const tokens = function (details, modality) {
      return (details || []).reduce(function (sum, d) {
        return sum + (d.modality === modality ? (d.tokenCount || 0) : 0);
      }, 0);
    };
    const prompt = u.promptTokenCount || 0;
    const out = u.candidatesTokenCount || 0;
    const thoughts = u.thoughtsTokenCount || 0;

    const sheet = SpreadsheetApp.openById(GEMINI_LOG_SPREADSHEET_ID).getSheetByName(GEMINI_LOG_SHEET);
    if (!sheet) throw new Error('記録シートがありません: ' + GEMINI_LOG_SHEET);
    sheet.appendRow([
      Utilities.formatDate(startedAt, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss'),
      GEMINI_LOG_SITE,
      GEMINI_LOG_SITE,
      decodeURIComponent(m[1]),
      status,
      ok ? 'OK' : 'NG',
      prompt,
      out,
      u.totalTokenCount || (prompt + out + thoughts),
      new Date().getTime() - startedAt.getTime(),
      key.length >= 6 ? '...' + key.slice(-4) : '***',
      message,
      thoughts,
      u.cachedContentTokenCount || 0,
      tokens(u.promptTokensDetails, 'AUDIO'),
      tokens(u.candidatesTokensDetails, 'IMAGE'),
      data.modelVersion || '',
      'reporter',
    ]);
  } catch (err) {
    console.warn('Gemini利用量の記録に失敗: ' + (err && err.message ? err.message : err));
  }
}

/** 通常の JSON と、ストリーミング（SSE・JSON配列）の両方から利用量を取り出します。 */
function geminiLogParse_(text) {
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
      if (j.usageMetadata) last = j;
    } catch (e) { /* 途中の行は無視 */ }
  });
  return last;
}

/** 権限の承認と接続確認（Gemini は呼びません。シートにも書き込みません） */
function geminiLogTest() {
  const sheet = SpreadsheetApp.openById(GEMINI_LOG_SPREADSHEET_ID).getSheetByName(GEMINI_LOG_SHEET);
  Logger.log(sheet ? '✅ 接続できました（サイト名: ' + GEMINI_LOG_SITE + '）' : '❌ シート ' + GEMINI_LOG_SHEET + ' が見つかりません');
}

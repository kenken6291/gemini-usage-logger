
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

// gas/Code.gs を Google Apps Script に反映し、公開中のウェブアプリを新しいバージョンに更新します。
// 強い権限の認証情報を扱うため、外部のパッケージは使いません。
import { readFileSync } from "node:fs";

const API = process.env.GAS_API_BASE || "https://script.googleapis.com";
const TOKEN_URL = process.env.GAS_TOKEN_URL || "https://oauth2.googleapis.com/token";
const force = process.env.FORCE === "true";
const note = (kind, text) => console.log(process.env.GITHUB_ACTIONS ? `::${kind}::${text}` : `[${kind}] ${text}`);
const stop = (text) => { note("error", text); process.exit(1); };

const scriptId = (process.env.GAS_SCRIPT_ID || "").trim();
const auth = (process.env.CLASPRC_JSON || "").trim();
if (!scriptId || !auth) {
  note("warning", "まだ準備ができていないため、GAS への反映をしませんでした。GitHub の Settings → Secrets and variables → Actions に CLASPRC_JSON を登録してください。");
  process.exit(0);
}
if (!/^[\w-]{30,}$/.test(scriptId)) stop("GAS_SCRIPT_ID が正しくありません。.github/workflows/deploy-gas.yml を確認してください。");

const source = readFileSync("gas/Code.gs", "utf8").replace(/\r\n/g, "\n");
const version = (source.match(/const APP_VERSION = '([\d.]+)'/) || [])[1];
if (!version) stop("gas/Code.gs に APP_VERSION が見つかりません。ファイルが途中で切れていないか確認してください。");
const webAppUrl = (readFileSync("config.js", "utf8").match(/https:\/\/script\.google\.com\/macros\/s\/([\w-]+)\/exec/) || []);
const deploymentId = webAppUrl[1];
if (!deploymentId) stop("config.js に GAS の URL が見つかりません。");

// clasp のログイン情報から、使い捨てのアクセストークンをもらう
async function accessToken() {
  let c;
  try { c = JSON.parse(auth); } catch { stop("CLASPRC_JSON の形が正しくありません。.clasprc.json の中身を全部貼り付けてください。"); }
  const t = (c.tokens && c.tokens.default) || {};
  const old = c.oauth2ClientSettings || {};
  const p = {
    client_id: t.client_id || old.clientId, client_secret: t.client_secret || old.clientSecret,
    refresh_token: t.refresh_token || (c.token && c.token.refresh_token), grant_type: "refresh_token",
  };
  if (!p.client_id || !p.client_secret || !p.refresh_token) stop("CLASPRC_JSON にログイン情報が入っていません。clasp login をやり直してください。");
  const res = await fetch(TOKEN_URL, { method: "POST", body: new URLSearchParams(p) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.access_token) stop("Google にログインできませんでした（" + (d.error || res.status) + "）。PC で clasp login をやり直し、CLASPRC_JSON を登録し直してください。");
  console.log("::add-mask::" + d.access_token);
  return d.access_token;
}
const token = await accessToken();

async function api(method, path, body) {
  const res = await fetch(`${API}/v1/projects/${scriptId}${path}`, {
    method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (res.ok) return d;
  const message = (d.error && d.error.message) || "HTTP " + res.status;
  if (/Apps Script API/i.test(message) && /enable/i.test(message)) stop("Apps Script API がオフです。https://script.google.com/home/usersettings でオンにし、数分待ってからやり直してください。");
  if (res.status === 404) stop("スクリプトかデプロイが見つかりません。GAS_SCRIPT_ID と config.js の URL が、同じ Apps Script のものか確認してください。");
  stop("Apps Script の API でエラーが出ました: " + message);
}

const isMain = (f) => f.type === "SERVER_JS" && /function doPost\s*\(/.test(f.source || "");
const mainSource = (files) => ((files.find(isMain) || {}).source || "").replace(/\r\n/g, "\n").trim();

const deployment = await api("GET", "/deployments/" + deploymentId);
const liveVersion = deployment.deploymentConfig && deployment.deploymentConfig.versionNumber;
if (!liveVersion) stop("config.js の URL は、バージョンを指定したデプロイではありません。");
const live = await api("GET", "/content?versionNumber=" + liveVersion);
if (!force && mainSource(live.files || []) === source.trim()) {
  note("notice", `公開中の GAS は、すでに同じ内容です（v${version}）。`);
  process.exit(0);
}

// 置き換えるのは本体の1ファイルだけ。ほかのファイルと設定（appsscript.json）は今のまま残す
const head = await api("GET", "/content");
const files = (head.files || []).map(({ name, type, source: s }) => ({ name, type, source: s }));
const mains = files.filter(isMain);
if (mains.length !== 1) stop(`Apps Script の中に本体（doPost のあるファイル）が ${mains.length} 個あります。1個にしてからやり直してください。`);
if (!/gemini_usage_log/.test(mains[0].source)) stop("別の Apps Script のようです。GAS_SCRIPT_ID が gemini-usage-logger のものか確認してください。");

// 編集画面で直しただけで公開していない変更は、失わないようバージョンとして残す
if (mainSource(files) !== mainSource(live.files || []) && mainSource(files) !== source.trim()) {
  const kept = await api("POST", "/versions", { description: "自動反映の前の控え" });
  note("notice", `公開していなかった変更を、バージョン ${kept.versionNumber} として残しました。`);
}

mains[0].source = source;
const manifest = files.find((f) => f.type === "JSON" && f.name === "appsscript");
if (!manifest) stop("appsscript.json が見つかりません。");
const settings = JSON.parse(manifest.source);
if (!settings.webapp) { // これがないと、更新後にウェブアプリとして開けなくなる
  settings.webapp = { executeAs: "USER_DEPLOYING", access: "ANYONE_ANONYMOUS" };
  manifest.source = JSON.stringify(settings, null, 2);
}

await api("PUT", "/content", { files });
const made = await api("POST", "/versions", { description: `v${version}（GitHub から自動反映）` });
await api("PUT", "/deployments/" + deploymentId, {
  deploymentConfig: { scriptId, versionNumber: made.versionNumber, manifestFileName: "appsscript", description: `v${version}（GitHub から自動反映）` },
});
console.log(`バージョン ${made.versionNumber} を公開しました。動作を確認します…`);

// 公開中の URL が、新しい版で応答するか確かめる
const url = process.env.GAS_WEBAPP_URL || webAppUrl[0];
let seen = "";
for (let i = 0; i < 6; i++) {
  await new Promise((r) => setTimeout(r, Number(process.env.GAS_WAIT_MS || 5000)));
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: '{"action":"getVersion"}' });
    seen = (await res.json()).version || "";
  } catch { seen = ""; }
  if (seen === version) {
    note("notice", `GAS を v${version} に更新しました（バージョン ${liveVersion} → ${made.versionNumber}）。`);
    process.exit(0);
  }
}
stop(`公開はしましたが、新しい版の応答を確認できませんでした（応答: ${seen || "なし"}）。サイトが開けないときは、Apps Script の「デプロイを管理」でバージョン ${liveVersion} に戻してください。`);

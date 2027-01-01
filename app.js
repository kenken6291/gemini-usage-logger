(function () {
  "use strict";
  const cfg = window.APP_CONFIG || {};

  // 更新したら先頭に1件足す。先頭が現在のバージョンになる（index.html の ?v= も同じ番号にする）
  const VERSIONS = [
    { v: "2.7.1", date: "2027-01-02", notes: ["許可済みの人が別のサイトに申し込んだとき、通知が届かず画面にも出なかった不具合を修正"] },
    { v: "2.7.0", date: "2027-01-01", notes: ["同じ人が別のサイトにも申し込んだときも、メールでお知らせ"] },
    { v: "2.6.0", date: "2027-01-01", notes: ["GitHub を更新すると、GAS にも自動で反映されるように変更"] },
    { v: "2.5.0", date: "2027-01-01", notes: ["許可すると、止まっていた仮パスワードを自動で発行", "申し込んだ人に「許可待ち」をメールでお知らせ（最大5分後）", "仮パスワードの案内の送り直し"] },
    { v: "2.4.0", date: "2026-12-31", notes: ["「許可の管理」を追加（会員登録の申し込みの許可・拒否、許可する人の一覧、使えるサイトの指定）", "サイトごとの1日の上限を画面から変更", "新しい申し込みをメールでお知らせ"] },
    { v: "2.3.0", date: "2026-12-31", notes: ["「1日の動き（分単位）」を追加（1分〜1時間ごとのグラフと表、呼び出し1回ごとの一覧、CSV保存、自動更新）"] },
    { v: "2.2.0", date: "2026-12-31", notes: ["「増えた原因を調べる」を追加（サイト・処理・モデル別に、ふだんとの差を表示）", "1日の利用料が基準を超えたらメールでお知らせ", "Google の請求額との照合と、記録の設置状況を追加", "Gemini の新しい呼び出し方（interactions）の記録に対応"] },
    { v: "2.1.0", date: "2026-12-31", notes: ["バージョン情報と更新履歴を追加"] },
    { v: "2.0.0", date: "2026-12-31", notes: ["サイトごとの利用料の推移をグラフで表示", "暗証番号による閲覧制限を追加", "各サイト用の記録コードを作る「サイトを追加」画面を追加"] },
    { v: "1.0.0", date: "", notes: ["Gemini の呼び出しとスプレッドシートへの記録（送信テスト）"] },
  ];
  const $ = (id) => document.getElementById(id);
  const OTHER = "その他";
  const MAX_SERIES = 7;
  const PIN_KEY = "gemini-usage-pin";

  /* ---------- 共通 ---------- */

  // ブラウザの保存領域が使えない環境でも止まらないようにする
  const store = {
    get() { try { return localStorage.getItem(PIN_KEY) || sessionStorage.getItem(PIN_KEY) || ""; } catch (e) { return ""; } },
    set(pin, keep) { try { this.clear(); (keep ? localStorage : sessionStorage).setItem(PIN_KEY, pin); } catch (e) { /* noop */ } },
    clear() { try { localStorage.removeItem(PIN_KEY); sessionStorage.removeItem(PIN_KEY); } catch (e) { /* noop */ } },
  };

  function el(tag, props, ...children) {
    const n = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (k === "class") n.className = v;
      else if (k === "style") n.style.cssText = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    });
    n.append(...children.filter((c) => c !== null && c !== undefined));
    return n;
  }
  function svg(tag, attrs, ...children) {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v));
    n.append(...children);
    return n;
  }

  async function callGas(body) {
    const url = (cfg.GAS_WEB_APP_URL || "").trim();
    if (!url) throw new Error("config.js の GAS_WEB_APP_URL を設定してください。");
    let res;
    try {
      // CORS のプリフライトを避けるため text/plain で JSON 文字列を送る
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error("GAS に接続できませんでした。通信状態と、GAS の公開設定（アクセスできるユーザー: 全員）を確認してください。");
    }
    let data;
    try { data = JSON.parse(await res.text()); }
    catch (e) { throw new Error("GAS から想定外の応答が返りました。GAS を新バージョンでデプロイし直してください。"); }
    if (data.error) throw new Error(data.error.message || String(data.error));
    return data;
  }

  /* ---------- タブ ---------- */

  const tabs = ["dash", "access", "add", "test"];
  function showTab(name, focus) {
    tabs.forEach((t) => {
      const on = t === name;
      $("p-" + t).hidden = !on;
      $("tab-" + t).setAttribute("aria-selected", on);
      $("tab-" + t).tabIndex = on ? 0 : -1;
    });
    if (focus) $("tab-" + name).focus();
    if (name === "dash" && data) render();
    if (name === "access") openAccess();
  }
  tabs.forEach((t, i) => {
    $("tab-" + t).addEventListener("click", () => showTab(t));
    $("tab-" + t).addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d) showTab(tabs[(i + d + tabs.length) % tabs.length], true);
    });
  });

  /* ---------- 日付（日本時間・UTC日付として計算） ---------- */

  const DAY = 86400000;
  const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(demo ? DEMO_NOW : new Date());
  const toMs = (s) => Date.parse(s + "T00:00:00Z");
  const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addDays = (s, n) => toStr(toMs(s) + n * DAY);
  const span = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY) + 1;
  const md = (s) => Number(s.slice(5, 7)) + "/" + Number(s.slice(8, 10));
  const jp = (s) => Number(s.slice(0, 4)) + "年" + Number(s.slice(5, 7)) + "月" + Number(s.slice(8, 10)) + "日";
  const monthEnd = (s) => toStr(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 0));

  function bucketOf(date, unit) {
    if (unit === "month") return date.slice(0, 7) + "-01";
    if (unit === "week") return addDays(date, -((new Date(toMs(date)).getUTCDay() + 6) % 7)); // 月曜はじまり
    return date;
  }
  function buckets(from, to, unit) {
    const out = [];
    let b = bucketOf(from, unit);
    while (b <= to) {
      out.push(b);
      b = unit === "month" ? addDays(monthEnd(b), 1) : addDays(b, unit === "week" ? 7 : 1);
    }
    return out;
  }
  function bucketName(b, unit) {
    if (unit === "month") return Number(b.slice(0, 4)) + "年" + Number(b.slice(5, 7)) + "月";
    if (unit === "week") return md(b) + "〜" + md(addDays(b, 6)) + " の週";
    return jp(b) + "（" + "日月火水木金土"[new Date(toMs(b)).getUTCDay()] + "）";
  }

  /* ---------- 状態 ---------- */

  let data = null;
  let demo = false;
  let slots = {}; // サイト名 → 色番号（期間や絞り込みを変えても色は変わらない）
  let day = { date: "", calls: [] }; // 分単位で表示中の1日
  let pick = null; // グラフで選んだ時間帯（何番目の区切りか）
  const DEMO_NOW = new Date("2026-12-31T12:00:00+09:00");

  const metric = () => $("fMetric").value;
  const val = (r) => ({ jpy: r.usd * data.usdJpy, usd: r.usd, tokens: r.input + r.output, calls: r.calls }[metric()]);
  const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
  const color = (site) => "var(--s" + (slots[site] || 0) + ")";

  function fmtNum(v, digits) { return v.toLocaleString("ja-JP", { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 }); }
  function fmtMan(v) {
    if (v >= 1e8) return fmtNum(v / 1e8, 1) + "億";
    if (v >= 1e5) return fmtNum(v / 1e4, v < 1e6 ? 1 : 0) + "万";
    return fmtNum(v);
  }
  function fmt(v, m) {
    m = m || metric();
    if (m === "jpy") return (v > 0 && v < 100 ? fmtNum(v, v < 1 ? 2 : 1) : fmtNum(v)) + "円";
    if (m === "usd") return "$" + fmtNum(v, v > 0 && v < 1 ? 4 : 2);
    return m === "tokens" ? fmtMan(v) : fmtNum(v) + "回";
  }
  function fmtAxis(v, step) {
    const digits = step < 1 ? Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)) : 0;
    if (metric() === "usd") return "$" + fmtNum(v, digits);
    if (metric() === "jpy") return (v >= 1e5 ? fmtMan(v) : fmtNum(v, digits)) + "円";
    return fmtMan(v);
  }

  function group(rows, keyOf) {
    const m = new Map();
    rows.forEach((r) => { const k = keyOf(r); m.set(k, (m.get(k) || 0) + val(r)); });
    return m;
  }

  /* ---------- 読み込み ---------- */

  function setData(d) {
    data = d;
    const totals = new Map();
    d.rows.forEach((r) => totals.set(r.site, (totals.get(r.site) || 0) + r.usd + r.calls * 1e-9));
    const order = [...totals.keys()].sort((a, b) => totals.get(b) - totals.get(a));
    slots = {};
    order.slice(0, MAX_SERIES).forEach((s, i) => { slots[s] = i + 1; });

    const keep = $("fSite").value;
    $("fSite").replaceChildren(el("option", { value: "" }, "すべて"), ...order.slice().sort().map((s) => el("option", { value: s }, s)));
    $("fSite").value = totals.has(keep) ? keep : "";

    // 2.0.0 の Code.gs はバージョンを返さない
    if (!demo) $("verGas").textContent = d.version ? "v" + d.version + "（" + d.versionDate + "）" : "v2.0.0";
    if (d.spreadsheetId) $("sheetId").value = d.spreadsheetId;
    $("login").hidden = true;
    $("dash").hidden = false;
    $("demoNote").hidden = !demo;
    $("logout").hidden = demo;
    render();
    if (!$("p-access").hidden) openAccess();
  }

  async function load(pin) {
    $("dash").style.opacity = 0.5;
    $("reload").disabled = $("loginBtn").disabled = true;
    $("loginBtn").textContent = "読み込み中…";
    try {
      const d = await callGas({ action: "getUsage", pin });
      if (!d.ok || !d.rows) throw new Error("GAS が古いバージョンのままです。新しい Code.gs を貼り付け、新バージョンでデプロイしてください。");
      demo = false;
      currentPin = pin; // 続けて分単位のデータを読むので、先に覚えておく
      setData(d);
      loadAccess(true); // 申し込みの件数をタブに出す
      $("dashMsg").textContent = "";
      return true;
    } catch (err) {
      // 旧版の Code.gs は getUsage を Gemini 呼び出しとして扱うため、この文言になる
      const msg = /payload が指定/.test(err.message)
        ? "GAS が古いバージョンのままです。新しい Code.gs を貼り付け、新バージョンでデプロイしてください。" : err.message;
      if (/暗証番号/.test(msg)) { store.clear(); data = null; }
      if (!data) { $("dash").hidden = true; $("login").hidden = false; }
      $(data ? "dashMsg" : "loginMsg").textContent = msg;
      return false;
    } finally {
      $("dash").style.opacity = "";
      $("reload").disabled = $("loginBtn").disabled = false;
      $("loginBtn").textContent = "利用料を見る";
    }
  }

  let currentPin = store.get();
  $("login").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("loginMsg").textContent = "";
    const pin = $("pin").value.trim();
    if (!pin) { $("loginMsg").textContent = "暗証番号を入力してください。"; return; }
    if (await load(pin)) { currentPin = pin; store.set(pin, $("remember").checked); $("pin").value = ""; }
  });
  function toLogin() {
    data = null; demo = false; access = null; renderBadge();
    day = { date: "", calls: [] }; pick = null;
    $("dayDate").value = $("causeDay").value = "";
    $("dash").hidden = true; $("login").hidden = false;
    $("loginMsg").textContent = "";
  }
  $("logout").addEventListener("click", () => { store.clear(); currentPin = ""; toLogin(); });
  $("demoEnd").addEventListener("click", toLogin);
  $("reload").addEventListener("click", () => { day = { date: "", calls: [] }; return demo ? render() : load(currentPin); });
  ["fRange", "fUnit", "fSite", "fMetric"].forEach((id) => $(id).addEventListener("change", render));

  /* ---------- 集計して描画 ---------- */

  function currentRange() {
    const t = today();
    const first = data.rows.reduce((m, r) => (r.date < m ? r.date : m), t);
    const v = $("fRange").value;
    if (v === "month") return { from: t.slice(0, 8) + "01", to: t };
    if (v === "last") { const to = addDays(t.slice(0, 8) + "01", -1); return { from: to.slice(0, 8) + "01", to }; }
    if (v === "year") return { from: t.slice(0, 5) + "01-01", to: t };
    if (v === "all") return { from: first, to: t };
    return { from: addDays(t, 1 - Number(v)), to: t };
  }

  let view = null; // CSV 保存用
  function render() {
    if (!data) return;
    const { from, to } = currentRange();
    const days = span(from, to);
    const site = $("fSite").value;
    const unit = $("fUnit").value === "auto" ? (days <= 31 ? "day" : days <= 120 ? "week" : "month") : $("fUnit").value;
    const mine = data.rows.filter((r) => !site || r.site === site);
    const rows = mine.filter((r) => r.date >= from && r.date <= to);
    const bs = buckets(from, to, unit);

    renderSlip(mine, rows, from, to, days, site);

    const bad = [...new Set(rows.filter((r) => r.unpriced).map((r) => r.model))];
    $("unpriced").hidden = !bad.length;
    $("unpriced").textContent = "単価が未登録のため、0円で計算しているモデルがあります: " + bad.join("、") + "。スプレッドシートの「gemini_prices」に追加してください。";

    renderTrend(rows, bs, unit, site);
    if (!$("causeDay").value) $("causeDay").value = peakDay();
    if ($("dayDate").value && day.date === $("dayDate").value) renderDay(); else openDay($("dayDate").value || today());
    renderCause();
    renderBilling();
    renderCover();
    renderSites(rows, mine, bs, unit, from, days);
    renderModels(rows);
    renderErrors(site);
    renderTables(rows, bs, unit);
    $("foot").textContent = "最終更新 " + data.generatedAt + "。金額は、記録したトークン数に有料枠の標準単価を掛けた推定です（1ドル＝" + data.usdJpy +
      "円）。無料枠での利用、消費税、Google検索連携の料金は反映していません。請求額は Google の請求画面で確認してください。";
  }

  function change(now, before) {
    if (!before) return "";
    const p = Math.round((now / before - 1) * 100);
    return p === 0 ? "±0%" : (p > 0 ? "▲" : "▼") + Math.abs(p) + "%";
  }
  // 前の同じ長さの期間。記録開始より前にかかる場合は比べない
  function previous(all, from, days) {
    const pf = addDays(from, -days);
    const first = data.rows.reduce((m, r) => (r.date < m ? r.date : m), "9999");
    return first <= pf ? all.filter((r) => r.date >= pf && r.date < from) : null;
  }

  function renderSlip(mine, rows, from, to, days, site) {
    const m = metric();
    const money = m === "usd" ? "usd" : "jpy";
    const cost = (rs) => sum(rs, (r) => (money === "usd" ? r.usd : r.usd * data.usdJpy));
    const names = { jpy: "利用料", usd: "利用料", tokens: "トークン数", calls: "呼び出し回数" };
    $("heroLabel").textContent = (site || "全サイト") + "の" + names[m];
    document.querySelector(".tag").hidden = m === "tokens" || m === "calls";
    $("heroValue").textContent = fmt(sum(rows, val));
    const prev = previous(mine, from, days);
    const c = prev && change(sum(rows, val), sum(prev, val));
    $("heroSub").textContent = jp(from) + "〜" + jp(to) + (c ? "　前の" + days + "日間より " + c : "");

    const t = today();
    const ms = t.slice(0, 8) + "01";
    const monthCost = cost(mine.filter((r) => r.date >= ms && r.date <= t));
    const dayNo = Number(t.slice(8));
    const last = Number(monthEnd(t).slice(8));
    const lm = addDays(ms, -1);
    const lastCost = cost(mine.filter((r) => r.date >= lm.slice(0, 8) + "01" && r.date <= lm));
    const calls = sum(rows, (r) => r.calls);
    const ng = sum(rows, (r) => r.errors);
    const tile = (k, v, s) => el("div", {}, el("dt", {}, k), el("dd", {}, v, s ? el("small", {}, s) : null));
    $("tiles").replaceChildren(
      tile("今月の利用料", fmt(monthCost, money), "先月は " + fmt(lastCost, money)),
      tile("今月末の見込み", dayNo < 3 ? "—" : fmt((monthCost / dayNo) * last, money), dayNo < 3 ? "3日から表示します" : "今のペースが続いた場合"),
      tile("期間中の呼び出し", fmt(calls, "calls"), ng ? "うち失敗 " + fmtNum(ng) + "回（" + fmtNum((ng / calls) * 100, 1) + "%）" : "失敗なし"),
      tile("1回あたり", calls ? fmt(cost(rows) / calls, money) : "—", "期間中の平均")
    );
  }

  /* 積み上げ棒グラフ */
  function niceMax(v) {
    if (v <= 0) return { max: 1, step: 0.5 };
    const raw = v / 4;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    let step = [1, 2, 2.5, 5, 10].find((k) => k * p >= raw) * p;
    if (metric() === "calls" || metric() === "tokens") step = Math.max(1, Math.ceil(step));
    return { max: Math.ceil(v / step - 1e-9) * step, step };
  }

  function renderTrend(rows, bs, unit, site) {
    const label = { jpy: "利用料", usd: "利用料", tokens: "トークン数", calls: "呼び出し回数" }[metric()];
    $("trendTitle").textContent = { day: "日", week: "週", month: "月" }[unit] + "ごとの" + label;

    const byBucket = new Map(bs.map((b) => [b, new Map()]));
    const present = new Set();
    rows.forEach((r) => {
      const s = site || (slots[r.site] ? r.site : OTHER);
      const m = byBucket.get(bucketOf(r.date, unit));
      m.set(s, (m.get(s) || 0) + val(r));
      present.add(s);
    });
    const series = [...present].sort((a, b) => (slots[a] || 99) - (slots[b] || 99));
    $("legend").replaceChildren(...(series.length > 1 ? series.map((s) => el("span", {}, el("i", { class: "sw", style: "background:" + color(s) }), s)) : []));

    const box = $("trend");
    if (!rows.length) { box.replaceChildren(el("p", { class: "muted" }, "この期間の記録はありません。")); return; }

    const W = Math.max(300, box.clientWidth), H = 300, T = 22, B = 26;
    const totals = bs.map((b) => [...byBucket.get(b).values()].reduce((a, v) => a + v, 0));
    const { max, step } = niceMax(Math.max(...totals));
    const ticks = [];
    for (let i = 0; i * step <= max + step / 1e6; i++) ticks.push(i * step);
    const L = Math.max(...ticks.map((t) => fmtAxis(t, step).length)) * 9 + 14;
    const y = (v) => T + (H - T - B) * (1 - v / max);
    const band = (W - L) / bs.length;
    const bw = Math.min(24, Math.max(2, band * 0.7));
    const root = svg("svg", { width: W, height: H, role: "group", "aria-label": $("trendTitle").textContent + "のグラフ" });

    ticks.forEach((t) => {
      root.append(svg("line", { x1: L, x2: W, y1: y(t), y2: y(t), class: t ? "grid-l" : "base" }),
        svg("text", { x: L - 8, y: y(t) + 4, "text-anchor": "end" }, fmtAxis(t, step)));
    });

    const every = Math.ceil((unit === "month" ? 62 : 46) / band);
    const peak = totals.indexOf(Math.max(...totals));
    bs.forEach((b, i) => {
      const x = L + band * i + (band - bw) / 2;
      const m = byBucket.get(b);
      const parts = series.filter((s) => m.get(s) > 0);
      const g = svg("g", { class: "col", tabindex: totals[i] ? 0 : -1, role: "img", "aria-label": bucketName(b, unit) + " " + fmt(totals[i]) });
      g.append(svg("rect", { class: "hit", x: L + band * i, y: T, width: band, height: H - T - B }));
      stack(g, parts, m, x, bw, y);
      if (i === peak && bs.length > 1) {
        const cx = Math.min(W - 34, Math.max(L + 30, x + bw / 2));
        g.append(svg("text", { x: cx, y: y(totals[i]) - 7, "text-anchor": "middle", style: "fill:var(--ink);font-weight:700" }, fmt(totals[i])));
      }
      if ((bs.length - 1 - i) % every === 0) {
        const tx = unit === "month" ? (b.slice(2, 4) + "/" + Number(b.slice(5, 7))) : md(b);
        root.append(svg("text", { x: x + bw / 2, y: H - 7, "text-anchor": "middle" }, tx));
      }
      g.addEventListener("click", () => {
        // 週・月表示のときは、その中でいちばん高かった日を選ぶ
        const inB = rows.filter((r) => bucketOf(r.date, unit) === b);
        const best = [...group(inB, (r) => r.date)].sort((p, q) => q[1] - p[1])[0];
        if (!best) return;
        $("causeDay").value = best[0];
        renderCause();
        openDay(best[0]);
        $("day").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
      });
      const show = (e) => showTip(e, g, bucketName(b, unit), totals[i], series.slice().reverse().filter((s) => m.get(s) > 0).map((s) => [s, m.get(s)]));
      g.addEventListener("pointermove", show);
      g.addEventListener("pointerdown", show);
      g.addEventListener("focus", show);
      g.addEventListener("pointerleave", hideTip);
      g.addEventListener("blur", hideTip);
      root.append(g);
    });
    box.replaceChildren(root);
  }

  /* 1本分の積み上げ棒 */
  function stack(g, parts, m, x, bw, y) {
    let acc = 0;
    parts.forEach((s, k) => {
      const y0 = y(acc), y1 = y(acc + m.get(s));
      acc += m.get(s);
      const gap = k ? 2 : 0; // 積み重ねの境目は地の色で2px空ける
      const h = Math.max(0.5, y0 - y1 - gap);
      const top = y0 - gap - h;
      const r = k === parts.length - 1 ? Math.min(4, h, bw / 2) : 0;
      g.append(svg("path", {
        style: "fill:" + color(s),
        d: `M${x},${top + h}V${top + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${top + h}z`,
      }));
    });
  }

  function showTip(e, target, title, total, list) {
    const tip = $("tip");
    tip.replaceChildren(el("div", {}, title), el("div", { style: "font-size:1.125rem" }, el("b", {}, fmt(total))),
      ...(list.length > 1 ? list.map(([s, v]) => el("div", {}, el("i", { style: "background:" + color(s) }), s, el("b", { class: "n" }, fmt(v)))) : []));
    tip.hidden = false;
    const r = target.getBoundingClientRect();
    const px = e.clientX || r.left + r.width / 2, py = e.clientY || r.top + 40;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, px + 16 + w > innerWidth - 8 ? px - w - 16 : px + 16) + "px";
    tip.style.top = Math.max(8, Math.min(innerHeight - h - 8, py - h / 2)) + "px";
  }
  function hideTip() { $("tip").hidden = true; }
  window.addEventListener("scroll", hideTip, { passive: true });

  /* 1日の動き（分単位） */
  const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
  const minOf = (c) => Number(c.time.slice(0, 2)) * 60 + Number(c.time.slice(3, 5));
  const stepMin = () => Number($("dayStep").value);
  const slotName = (i) => (stepMin() === 1 ? hhmm(i) : hhmm(i * stepMin()) + "〜" + hhmm((i + 1) * stepMin()));

  let dayReq = 0;
  async function openDay(date, quiet) {
    if (!date || !data) return;
    const req = ++dayReq;
    $("dayDate").value = date;
    $("dayNext").disabled = date >= today();
    if (!quiet) { pick = null; $("dayChart").style.opacity = 0.4; $("dayLead").textContent = "読み込み中…"; }
    try {
      const d = demo ? demoDay(date) : await callGas({ action: "getDay", pin: currentPin, date });
      if (req !== dayReq || !data) return; // 待っている間に別の日へ移った
      if (!d.calls) throw new Error("payload が指定");
      day = d;
      day.calls.forEach((c) => { c.calls = 1; });
      $("dayMsg").textContent = "";
      renderDay(quiet);
    } catch (err) {
      if (req !== dayReq) return;
      if (!quiet) { day = { date: "", calls: [] }; $("dayLead").textContent = ""; $("dayChart").replaceChildren(); $("dayTables").hidden = true; $("dayLegend").replaceChildren(); }
      $("dayMsg").textContent = /payload が指定/.test(err.message)
        ? "分単位の表示には、新しい Code.gs が必要です。GAS を貼り替えて、新バージョンでデプロイしてください。" : err.message;
    } finally { if (req === dayReq) $("dayChart").style.opacity = ""; }
  }

  function renderDay(keepScroll) {
    if (!data || !day.date) return;
    const only = $("fSite").value;
    const calls = day.calls.filter((c) => !only || c.site === only);
    const step = stepMin();
    const box = $("dayChart");
    const n = 1440 / step;
    $("dayTables").hidden = !calls.length;
    if (!calls.length) {
      $("dayLead").textContent = jp(day.date) + "の記録はありません。";
      $("dayLegend").replaceChildren();
      box.replaceChildren();
      return;
    }

    const slotsOf = Array.from({ length: n }, () => ({ by: new Map(), calls: [] }));
    const present = new Set();
    calls.forEach((c) => {
      const s = only || (slots[c.site] ? c.site : OTHER);
      const b = slotsOf[Math.floor(minOf(c) / step)];
      b.by.set(s, (b.by.get(s) || 0) + val(c));
      b.calls.push(c);
      present.add(s);
    });
    const series = [...present].sort((a, b) => (slots[a] || 99) - (slots[b] || 99));
    $("dayLegend").replaceChildren(...(series.length > 1 ? series.map((s) => el("span", {}, el("i", { class: "sw", style: "background:" + color(s) }), s)) : []));
    const totals = slotsOf.map((b) => sum(b.calls, val));
    const peak = totals.indexOf(Math.max(...totals));
    $("dayLead").textContent = jp(day.date) + "は " + fmtNum(calls.length) + "回で " + fmt(sum(calls, (c) => c.usd * data.usdJpy), "jpy") +
      "。いちばん多かったのは " + slotName(peak) + " の " + fmt(totals[peak]) + "（" + slotsOf[peak].calls.length + "回）です。" +
      (day.total > day.calls.length ? "件数が多いため、新しい " + fmtNum(day.calls.length) + "件だけを表示しています。" : "");

    drawDay(box, slotsOf, totals, series, peak, keepScroll);
    renderDayTables(slotsOf, totals, series, calls);
  }

  // 目盛りは左に固定し、細かい間隔のときはグラフだけ横に動かす
  function drawDay(box, list, totals, series, peak, keepScroll) {
    const H = 280, T = 24, B = 26, n = list.length, step = stepMin();
    const { max, step: tickStep } = niceMax(Math.max(...totals));
    const ticks = [];
    for (let i = 0; i * tickStep <= max + tickStep / 1e6; i++) ticks.push(i * tickStep);
    const L = Math.max(...ticks.map((t) => fmtAxis(t, tickStep).length)) * 9 + 14;
    const y = (v) => T + (H - T - B) * (1 - v / max);
    const view = Math.max(200, box.clientWidth - L);
    const W = Math.max(view, n * 6);
    const band = W / n, bw = Math.min(24, Math.max(3, band * 0.7));

    const axis = svg("svg", { width: L, height: H, "aria-hidden": "true" });
    const root = svg("svg", { width: W, height: H, role: "group", "aria-label": jp(day.date) + "の時刻ごとのグラフ" });
    ticks.forEach((t) => {
      axis.append(svg("text", { x: L - 8, y: y(t) + 4, "text-anchor": "end" }, fmtAxis(t, tickStep)));
      root.append(svg("line", { x1: 0, x2: W, y1: y(t), y2: y(t), class: t ? "grid-l" : "base" }));
    });
    const every = [10, 15, 30, 60, 120, 180, 240, 360].find((m) => (m / step) * band >= 52 && m % step === 0) || 360;
    for (let m = 0; m < 1440; m += every) {
      const x = (m / step) * band;
      root.append(svg("line", { x1: x, x2: x, y1: H - B, y2: H - B + 5, class: "base" }),
        svg("text", { x: x + (m ? 0 : 1), y: H - 6, "text-anchor": m ? "middle" : "start" }, hhmm(m)));
    }
    list.forEach((b, i) => {
      if (!b.calls.length) return;
      const x = band * i + (band - bw) / 2;
      const g = svg("g", { class: "col" + (pick === i ? " on" : ""), tabindex: 0, role: "button", "aria-pressed": pick === i, "aria-label": slotName(i) + " " + fmt(totals[i]) + " " + b.calls.length + "回" });
      // 棒が細くても押しやすいように、反応する幅を広げる
      const hw = Math.max(band, 14);
      g.append(svg("rect", { class: "hit", x: band * i + (band - hw) / 2, y: T, width: hw, height: H - T - B }));
      stack(g, series.filter((s) => b.by.get(s) > 0), b.by, x, bw, y);
      if (i === peak) {
        const cx = Math.min(W - 34, Math.max(34, x + bw / 2));
        g.append(svg("text", { x: cx, y: y(totals[i]) - 7, "text-anchor": "middle", style: "fill:var(--ink);font-weight:700" }, fmt(totals[i])));
      }
      const show = (e) => showTip(e, g, slotName(i) + "　" + b.calls.length + "回", totals[i], series.slice().reverse().filter((s) => b.by.get(s) > 0).map((s) => [s, b.by.get(s)]));
      const choose = () => { pick = pick === i ? null : i; hideTip(); renderDay(true); };
      g.addEventListener("pointermove", show);
      g.addEventListener("focus", show);
      g.addEventListener("pointerleave", hideTip);
      g.addEventListener("blur", hideTip);
      g.addEventListener("click", choose);
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
      root.append(g);
    });
    const old = box.querySelector(".day-scroll");
    const left = keepScroll && old ? old.scrollLeft : null;
    const wrap = el("div", { class: "day-scroll", tabindex: W > view ? 0 : -1, role: "region", "aria-label": "横に動かせるグラフ" }, root);
    wrap.addEventListener("scroll", hideTip, { passive: true });
    box.replaceChildren(axis, wrap);
    wrap.scrollLeft = left !== null ? left : band * peak - view / 2;
  }

  function renderDayTables(list, totals, series, calls) {
    if (pick !== null && (!list[pick] || !list[pick].calls.length)) pick = null;
    $("dayPick").hidden = pick === null;
    if (pick !== null) $("dayPick").firstElementChild.textContent = slotName(pick) + " だけを表示しています。";

    const names = [...group(calls, (c) => c.site)].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const act = list.map((b, i) => i).filter((i) => list[i].calls.length && (pick === null || pick === i)).reverse();
    $("daySumTitle").textContent = $("dayStep").selectedOptions[0].text + "の合計（記録のある時間だけ）";
    $("daySum").replaceChildren(
      el("thead", {}, el("tr", {}, ...["時刻", "合計", "呼び出し", ...names].map((h, i) => el("th", { class: i ? "num" : "" }, h)))),
      el("tbody", {}, ...act.map((i) => {
        const by = group(list[i].calls, (c) => c.site);
        return el("tr", {}, el("td", {}, slotName(i)), el("td", { class: "num" }, el("b", {}, fmt(totals[i]))),
          el("td", { class: "num" }, list[i].calls.length + "回"), ...names.map((s) => el("td", { class: "num" }, by.has(s) ? fmt(by.get(s)) : "—")));
      })));

    const shown = (pick === null ? calls : list[pick].calls).slice().reverse();
    const LIMIT = 300;
    $("dayCallsTitle").textContent = "呼び出し1回ごとの一覧（" + (shown.length > LIMIT ? "新しい" + LIMIT + "件／全" + fmtNum(shown.length) + "件" : shown.length + "件") + "）";
    $("dayCalls").replaceChildren(
      el("thead", {}, el("tr", {}, ...["時刻", "サイト", "処理", "モデル", "利用料", "入力", "出力", "検索", "かかった時間", "結果"].map((h, i) => el("th", { class: i > 3 && i < 9 ? "num" : "" }, h)))),
      el("tbody", {}, ...shown.slice(0, LIMIT).map((c) => {
        const p = processName(c.process);
        return el("tr", {}, el("td", {}, c.time),
          el("td", {}, el("i", { class: "sw", style: "margin-right:8px;background:" + color(c.site) }), el("b", {}, c.site)),
          el("td", { title: p.sub }, p.main), el("td", {}, c.model),
          el("td", { class: "num" }, c.unpriced ? "単価未登録" : fmt(metric() === "usd" ? c.usd : c.usd * data.usdJpy, metric() === "usd" ? "usd" : "jpy")),
          el("td", { class: "num" }, fmtNum(c.input)), el("td", { class: "num" }, fmtNum(c.output)),
          el("td", { class: "num" }, c.searches ? c.searches + "回" : "—"),
          el("td", { class: "num" }, fmtNum(c.ms / 1000, 1) + "秒"),
          c.ok ? el("td", {}, "成功") : el("td", { class: "ng", title: c.message }, "失敗 " + (c.status || "")));
      })));
  }

  $("dayDate").addEventListener("change", () => openDay($("dayDate").value));
  $("dayPrev").addEventListener("click", () => openDay(addDays($("dayDate").value || today(), -1)));
  $("dayNext").addEventListener("click", () => openDay(addDays($("dayDate").value || today(), 1)));
  $("dayStep").addEventListener("change", () => { pick = null; renderDay(); });
  $("dayClear").addEventListener("click", () => { pick = null; renderDay(true); });
  setInterval(() => {
    if ($("dayAuto").checked && data && !demo && !document.hidden && !$("p-dash").hidden && $("dayDate").value === today()) openDay(today(), true);
  }, 60000);
  $("dayCsv").addEventListener("click", () => {
    const only = $("fSite").value;
    const rows = day.calls.filter((c) => (!only || c.site === only) && (pick === null || Math.floor(minOf(c) / stepMin()) === pick));
    saveCsv([["日付", "時刻", "サイト", "処理", "モデル", "利用料(円)", "入力トークン", "出力トークン", "検索回数", "処理時間(ミリ秒)", "結果", "エラー内容"],
      ...rows.map((c) => [day.date, c.time, c.site, c.process, c.model, c.usd * data.usdJpy, c.input, c.output, c.searches, c.ms, c.ok ? "成功" : "失敗", c.message])], "gemini-calls-" + day.date);
  });

  function demoDay(date) {
    const calls = [];
    let seed = Number(date.replace(/-/g, "")) % 9973 + 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    data.rows.filter((r) => r.date === date).forEach((r) => {
      const auto = r.process.startsWith("auto");
      for (let i = 0; i < r.calls; i++) {
        const m = auto ? 120 + i * 7 : Math.floor(480 + rnd() * 780);
        calls.push({ time: hhmm(m % 1440) + ":" + String(Math.floor(rnd() * 60)).padStart(2, "0"), site: r.site, model: r.model, process: r.process, ok: true, status: 200, message: "",
          ms: 1500 + rnd() * 6000, searches: 0, input: Math.round(r.input / r.calls), output: Math.round(r.output / r.calls), usd: r.usd / r.calls, unpriced: false });
      }
    });
    calls.sort((a, b) => a.time.localeCompare(b.time));
    return { ok: true, date, total: calls.length, calls };
  }

  /* 増えた原因 */
  // 直近14日で、いちばん利用料が高かった日
  function peakDay() {
    const t = today();
    const days = group14(data.rows.filter((r) => r.date > addDays(t, -14) && r.date <= t));
    return days.length ? days[0][0] : t;
  }
  function group14(rows) {
    const m = new Map();
    rows.forEach((r) => m.set(r.date, (m.get(r.date) || 0) + r.usd));
    return [...m].sort((a, b) => b[1] - a[1]);
  }
  function processName(p) {
    if (!p) return { main: "（記録なし）", sub: "" };
    const list = p.split(" > ");
    if (list[0] === "doPost" || list[0] === "doGet") {
      const own = list.slice(1).filter((x) => !/^(route_?|handle_?|dispatch_?|main_?)$/i.test(x));
      return { main: own[0] || list[0], sub: "画面からの操作：" + p };
    }
    return { main: list[0], sub: list.length > 1 ? "自動実行または手動実行：" + p : "" };
  }
  function renderCause() {
    if (!data) return;
    const day = $("causeDay").value;
    const site = $("fSite").value;
    const mine = data.rows.filter((r) => !site || r.site === site);
    const on = mine.filter((r) => r.date === day);
    if (!day || !on.length) {
      $("causeLead").textContent = "この日の記録はありません。";
      $("causeTable").replaceChildren();
      return;
    }
    const first = mine.reduce((m, r) => (r.date < m ? r.date : m), day);
    const from = first > addDays(day, -14) ? first : addDays(day, -14);
    const baseDays = Math.max(0, span(from, day) - 1);
    const base = mine.filter((r) => r.date >= from && r.date < day);
    const keyOf = (r) => [r.site, r.process || "", r.model].join("\n");
    const nowBy = group(on, keyOf), baseBy = group(base, keyOf);
    const list = [...nowBy].map(([k, v]) => {
      const [s, p, m] = k.split("\n");
      const usual = baseDays ? (baseBy.get(k) || 0) / baseDays : null;
      const rs = on.filter((r) => keyOf(r) === k);
      return { s, p, m, v, usual, diff: usual === null ? v : v - usual, calls: sum(rs, (r) => r.calls), searches: sum(rs, (r) => r.searches || 0) };
    }).sort((a, b) => b.diff - a.diff);
    const total = sum(on, val);
    const top = list[0];
    const usualAll = baseDays ? sum(base, val) / baseDays : null;
    const lead = [jp(day) + "は合計 " + fmt(total) + "。"];
    if (usualAll === null) lead.push("前の日の記録がないので、ふだんとの比較はまだできません。");
    else lead.push("ふだんは1日 " + fmt(usualAll) + "です。");
    if (top.diff > 0) lead.push((usualAll === null ? "いちばん多いのは " : "いちばん増えたのは ") + top.s + " の「" + processName(top.p).main + "」で、" + (usualAll === null ? "" : "+") + fmt(top.diff) + "です。");
    $("causeLead").textContent = lead.join("");
    $("causeTable").replaceChildren(
      el("thead", {}, el("tr", {}, ...["サイト", "処理", "モデル", "この日", "ふだん", "増えた分", "呼び出し", "検索"].map((h, i) => el("th", { class: i > 2 ? "num" : "" }, h)))),
      el("tbody", {}, ...list.slice(0, 15).map((x) => {
        const p = processName(x.p);
        return el("tr", {},
          el("td", {}, el("i", { class: "sw", style: "margin-right:8px;background:" + color(x.s) }), el("b", {}, x.s)),
          el("td", { title: p.sub }, p.main, p.sub ? el("div", { class: "muted path" }, p.sub) : null),
          el("td", {}, x.m),
          el("td", { class: "num" }, el("b", {}, fmt(x.v))),
          el("td", { class: "num" }, x.usual === null ? "—" : fmt(x.usual)),
          el("td", { class: "num" }, x.usual === null ? "—" : (x.diff > 0 ? "+" : x.diff < 0 ? "−" : "") + fmt(Math.abs(x.diff))),
          el("td", { class: "num" }, fmtNum(x.calls) + "回"),
          el("td", { class: "num" }, x.searches ? fmtNum(x.searches) + "回" : "—"));
      })));
  }
  $("causeDay").addEventListener("change", renderCause);

  /* 請求額との照合 */
  function renderBilling() {
    if (!$("billMonth").value) $("billMonth").value = today().slice(0, 7);
    const m = $("billMonth").value;
    const saved = (data.billing || {})[m];
    const logged = sum(data.rows.filter((r) => r.date.slice(0, 7) === m), (r) => r.usd) * data.usdJpy;
    if (document.activeElement !== $("billAmount")) $("billAmount").value = saved === undefined ? "" : saved;
    $("billForm").hidden = demo;
    const bar = $("billBar");
    bar.hidden = !(saved > 0);
    if (!(saved > 0)) {
      $("billLead").textContent = "Google の画面の総費用を入れると、記録できている割合が分かります。残りは、記録用コードを入れていないサイトや、サイト以外での利用分です。";
      return;
    }
    const p = Math.round((logged / saved) * 100);
    bar.firstElementChild.style.width = Math.min(100, p) + "%";
    $("billLead").textContent = "請求額 " + fmt(saved, "jpy") + " のうち、記録できたのは " + fmt(logged, "jpy") + "（" + p + "%）。" +
      (saved > logged ? "残り " + fmt(saved - logged, "jpy") + "は、まだどこで使われたか分かりません。" : "推定のほうが大きいのは、割引や無料枠の分です。");
  }
  $("billMonth").addEventListener("change", () => { $("billAmount").blur(); renderBilling(); });
  $("billForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("billMsg");
    if ($("billAmount").value === "") { msg.className = "msg ng"; msg.textContent = "請求額を入力してください。"; return; }
    msg.className = "msg"; msg.textContent = "保存中…";
    try {
      const d = await callGas({ action: "setBilling", pin: currentPin, month: $("billMonth").value, amount: Number($("billAmount").value) });
      if (!d.billing) throw new Error("GAS が古いバージョンのままです。新しい Code.gs でデプロイし直してください。");
      data.billing = d.billing;
      document.activeElement.blur();
      renderBilling();
      msg.className = "msg ok"; msg.textContent = "保存しました。";
    } catch (err) { msg.className = "msg ng"; msg.textContent = err.message; }
  });

  /* 記録の設置状況 */
  function renderCover() {
    const last = new Map();
    if (data && !demo) data.rows.forEach((r) => { if (r.process !== "送信テスト・中継" && r.process && (!last.has(r.site) || last.get(r.site) < r.date)) last.set(r.site, r.date); });
    const sites = window.GEMINI_SITES || [];
    const done = sites.filter((s) => last.has(s.name)).length;
    $("coverLead").textContent = data && !demo ? sites.length + "サイト中 " + done + "サイトで記録を確認" : "「利用料」にログインすると、設置済みかどうかが分かります";
    const list = sites.slice().sort((a, b) => last.has(a.name) - last.has(b.name) || (a.first ? 0 : 1) - (b.first ? 0 : 1) || b.updated.localeCompare(a.updated));
    $("coverTable").replaceChildren(
      el("thead", {}, el("tr", {}, ...["サイト", "記録", "コードの更新日", "メモ", ""].map((h) => el("th", {}, h)))),
      el("tbody", {}, ...list.map((s) => el("tr", {},
        el("td", {}, el("b", {}, s.name)),
        el("td", {}, last.has(s.name) ? "記録あり（最終 " + md(last.get(s.name)) + "）" : data && !demo ? "まだ記録なし" : "—"),
        el("td", {}, s.updated),
        el("td", { class: "wrapcell" }, [s.first ? "先に設置" : "", s.note || ""].filter(Boolean).join("。")),
        el("td", {}, el("button", { type: "button", class: "link", onclick: () => { $("siteName").value = s.name; $("copyCode").click(); $("siteName").scrollIntoView({ block: "center" }); } }, "コードを作る"))))));
  }

  /* サイトごとの推移 */
  function renderSites(rows, mine, bs, unit, from, days) {
    const totals = [...group(rows, (r) => r.site)].sort((a, b) => b[1] - a[1]);
    const all = totals.reduce((t, x) => t + x[1], 0);
    const prev = previous(mine, from, days);
    const prevBy = prev && group(prev, (r) => r.site);
    const body = totals.map(([s, v]) => {
      const rs = rows.filter((r) => r.site === s);
      const by = group(rs, (r) => bucketOf(r.date, unit));
      const calls = sum(rs, (r) => r.calls), ng = sum(rs, (r) => r.errors);
      const link = /^[A-Za-z0-9._-]+$/.test(s) && cfg.SITE_BASE_URL && !demo
        ? el("a", { href: cfg.SITE_BASE_URL + s + "/", target: "_blank", rel: "noopener", "aria-label": s + " を開く" }, "開く") : "";
      return el("tr", {},
        el("td", {}, el("button", { class: "site-btn", type: "button", title: "このサイトだけ表示", onclick: () => { $("fSite").value = $("fSite").value === s ? "" : s; render(); } },
          el("i", { class: "sw", style: "background:" + color(s) }), s)),
        el("td", { class: "num" }, el("b", {}, fmt(v))),
        el("td", {}, spark(bs.map((b) => by.get(b) || 0), color(s), s)),
        el("td", { class: "num" }, all ? Math.round((v / all) * 100) + "%" : "—"),
        el("td", { class: "num" }, (prevBy && change(v, prevBy.get(s))) || "—"),
        el("td", { class: "num" }, fmtNum(calls) + "回" + (ng ? "（失敗" + ng + "）" : "")),
        el("td", {}, link));
    });
    $("sites").replaceChildren(
      el("thead", {}, el("tr", {}, ...["サイト", "合計", "推移", "割合", "前の期間比", "呼び出し", ""].map((h, i) => el("th", { class: h && i && i !== 2 ? "num" : "" }, h)))),
      el("tbody", {}, ...(body.length ? body : [el("tr", {}, el("td", { colspan: 7, class: "muted" }, "この期間の記録はありません。"))])));
  }

  function spark(vs, c, name) {
    const W = innerWidth < 760 ? 96 : 190, H = 34, max = Math.max(...vs) || 1;
    const x = (i) => (vs.length < 2 ? W / 2 : 4 + ((W - 8) * i) / (vs.length - 1));
    const y = (v) => H - 3 - (H - 9) * (v / max);
    const pts = vs.map((v, i) => x(i).toFixed(1) + "," + y(v).toFixed(1));
    const g = svg("svg", { width: W, height: H, class: "spark", role: "img", "aria-label": name + "の推移。最大 " + fmt(max) + "、直近 " + fmt(vs[vs.length - 1]) });
    g.append(
      svg("polygon", { points: `${x(0)},${H - 3} ${pts.join(" ")} ${x(vs.length - 1)},${H - 3}`, style: "fill:" + c, "fill-opacity": 0.12 }),
      svg("polyline", { points: pts.join(" "), fill: "none", style: "stroke:" + c, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }),
      svg("circle", { cx: x(vs.length - 1), cy: y(vs[vs.length - 1]), r: 4, style: "fill:" + c + ";stroke:var(--surface);stroke-width:2" }));
    return g;
  }

  function renderModels(rows) {
    const list = [...group(rows, (r) => r.model)].sort((a, b) => b[1] - a[1]);
    const max = list.length ? list[0][1] || 1 : 1;
    $("models").replaceChildren(...(list.length ? list.map(([m, v]) => el("div", { class: "bar-row" },
      el("div", { class: "t" }, el("span", {}, m), el("b", {}, fmt(v))),
      el("div", { class: "b" }, el("i", { style: "width:" + (v / max) * 100 + "%" })))) : [el("p", { class: "muted" }, "この期間の記録はありません。")]));
  }

  function renderErrors(site) {
    const list = (data.recentErrors || []).filter((e) => !site || e.site === site).slice(0, 6);
    $("errors").replaceChildren(...(list.length ? list.map((e) => el("div", { class: "err" },
      el("div", {}, el("b", {}, e.site), " ", el("span", { class: "muted" }, e.time + "　" + e.model)),
      el("div", {}, (e.status ? e.status + "：" : "") + e.message))) : [el("p", { class: "muted" }, "エラーの記録はありません。")]));
  }

  /* 表・CSV */
  function renderTables(rows, bs, unit) {
    const sites = [...group(rows, (r) => r.site)].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const cell = new Map();
    rows.forEach((r) => { const k = bucketOf(r.date, unit) + "\n" + r.site; cell.set(k, (cell.get(k) || 0) + val(r)); });
    const lines = bs.slice().reverse().map((b) => {
      const vs = sites.map((s) => cell.get(b + "\n" + s) || 0);
      return [b, vs.reduce((a, v) => a + v, 0), ...vs];
    });
    view = { head: [{ day: "日付", week: "週の開始日", month: "月" }[unit], "合計", ...sites], lines };
    $("dataTable").replaceChildren(
      el("thead", {}, el("tr", {}, ...view.head.map((h, i) => el("th", { class: i ? "num" : "" }, h)))),
      el("tbody", {}, ...lines.map((l) => el("tr", {}, el("td", {}, unit === "month" ? bucketName(l[0], unit) : l[0]), ...l.slice(1).map((v) => el("td", { class: "num" }, v ? fmt(v) : "0"))))));

    $("sheetLink").href = data.spreadsheetUrl || "#";
    const p = (v) => "$" + v;
    $("priceTable").replaceChildren(
      el("thead", {}, el("tr", {}, ...["モデル名", "適用開始日", "入力", "キャッシュ入力", "出力（思考含む）", "メモ"].map((h, i) => el("th", { class: i > 1 && i < 5 ? "num" : "" }, h)))),
      el("tbody", {}, ...(data.prices || []).map((r) => el("tr", {}, el("td", {}, r.model), el("td", {}, r.from),
        el("td", { class: "num" }, p(r.input)), el("td", { class: "num" }, p(r.cached)), el("td", { class: "num" }, p(r.output)), el("td", {}, r.note)))));
  }

  function saveCsv(lines, name) {
    const q = (v) => {
      let t = String(typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
      if (typeof v === "string" && /^[=+\-@]/.test(t)) t = "'" + t;
      return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    const csv = "\ufeff" + lines.map((l) => l.map(q).join(",")).join("\r\n");
    const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: (demo ? "sample-" : "") + name + ".csv" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $("csv").addEventListener("click", () => { if (view) saveCsv([view.head, ...view.lines], "gemini-usage-" + today()); });

  let timer;
  let lastW = innerWidth;
  window.addEventListener("resize", () => {
    if (innerWidth === lastW) return; // スマホのアドレスバー伸縮では描き直さない
    lastW = innerWidth;
    clearTimeout(timer);
    timer = setTimeout(render, 150);
  });

  /* ---------- サンプルデータ ---------- */

  $("demoBtn").addEventListener("click", () => {
    demo = true;
    access = null; demoStore = null;
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const P = { "gemini-3.8-flash": [0.75, 3.75], "gemini-helium": [1.5, 7.5], "gemini-3.5-flash-lite": [0.3, 2.5], "gemini-3.8-flash-tts": [0.5, 9] };
    const sites = [["sample-recipe", 14, "gemini-3.8-flash", 1.0], ["sample-radio", 9, "gemini-3.8-flash-tts", 1.7], ["sample-novel", 5, "gemini-helium", 2.2],
      ["sample-haiku", 11, "gemini-3.5-flash-lite", 1.0], ["sample-travel", 6, "gemini-3.8-flash", 1.1], ["sample-memo", 8, "gemini-3.5-flash-lite", 0.9],
      ["sample-quiz", 4, "gemini-3.8-flash", 0.8], ["sample-diary", 3, "gemini-3.8-flash", 0.7], ["sample-map", 2, "gemini-3.5-flash-lite", 0.6]];
    const rows = [];
    for (let d = 0; d < 150; d++) {
      const date = addDays("2026-12-31", d - 149);
      sites.forEach(([site, n, model, size], i) => {
        if (d < i * 9) return;
        const calls = Math.round(n * (0.3 + rnd()) * (0.6 + d / 200) * (site === "sample-novel" && d > 125 ? 2.4 : 1));
        if (!calls) return;
        const input = Math.round(calls * 1900 * size), output = Math.round(calls * 1500 * size * (0.7 + rnd() * 0.6));
        rows.push({ date, site, model, process: i % 3 === 2 ? "autoCreate > callGemini_" : "doPost > " + (model.includes("tts") ? "speak_" : "generate_") + " > callGemini_", searches: 0, calls, errors: rnd() > 0.93 ? 1 : 0, input, output, usd: (input * P[model][0] + output * P[model][1]) / 1e6, unpriced: 0 });
      });
    }
    setData({
      ok: true, generatedAt: "サンプル", usdJpy: 162.5, rows,
      recentErrors: [{ time: "2026-12-30 21:14", site: "sample-radio", model: "gemini-3.8-flash-tts", status: 429, message: "（サンプル）利用回数の上限に達しました" }],
      prices: Object.entries(P).map(([model, p]) => ({ model, from: "2026-01-01", input: p[0], cached: p[0] / 10, output: p[1], note: "サンプル" })),
    });
  });

  /* ---------- 許可の管理 ---------- */

  let access = null; // { members, limits }
  let editing = null; // 編集中の人（null なら新規）
  const STATE_CLASS = { "許可": "st-ok", "申請中": "st-wait", "拒否": "st-ng" };
  const siteText = (list) => (list.length ? list.join("、") : "全サイト");
  const sayAccess = (text, ok) => { $("accessMsg").className = "msg " + (ok ? "ok" : "ng"); $("accessMsg").textContent = text; };

  async function accessCall(body) {
    if (demo) return demoAccess(body);
    let d;
    try { d = await callGas({ ...body, pin: currentPin }); }
    catch (err) {
      if (/payload が指定/.test(err.message)) throw new Error("GAS が古いバージョンのままです。新しい Code.gs を貼り付け、新バージョンでデプロイしてください。");
      throw err;
    }
    if (!d.members || (d.members[0] && !d.members[0].issued)) throw new Error("GAS が古いバージョンのままです。新しい Code.gs でデプロイし直してください。");
    return d;
  }

  async function loadAccess(quiet) {
    $("accessReload").disabled = true;
    if (!quiet) sayAccess("");
    try { access = await accessCall({ action: "getAccess" }); renderAccess(); }
    catch (err) { sayAccess(err.message); }
    finally { $("accessReload").disabled = false; }
  }

  function openAccess() {
    const ready = !!data;
    $("accessLogin").hidden = ready;
    $("access").hidden = !ready;
    if (ready && !access) loadAccess();
    else if (ready) renderAccess();
  }
  $("accessGo").addEventListener("click", () => { showTab("dash", true); if (!$("login").hidden) $("pin").focus(); });
  $("accessReload").addEventListener("click", () => loadAccess());

  // 保存中はボタンを止め、終わったら最新の一覧で描き直す
  async function saveAccess(body, done, buttons) {
    buttons.forEach((b) => { b.disabled = true; });
    $("accessMsg").className = "msg"; $("accessMsg").textContent = "処理しています…";
    try {
      access = await accessCall(body);
      renderAccess();
      const r = access.results || [];
      sayAccess([done, ...r.map(resultText)].join("\n"), r.every((x) => x.mailed && !x.error));
      return "";
    }
    catch (err) { sayAccess(""); return err.message; }
    finally { buttons.forEach((b) => { b.disabled = false; }); }
  }

  // 許可したあと、本人に何が届いたか
  function resultText(r) {
    if (!r.mailed) return r.site + "：本人へのメールを送れませんでした。「変更」から送り直してください。";
    if (r.state === "sent") return r.site + "：仮パスワードを発行し、本人に知らせました。";
    if (r.state === "already") return r.site + "：すでに会員登録が済んでいます。";
    return r.site + "：本人に「もう一度登録してください」とメールしました。" + (r.error ? "（自動で発行できなかった理由：" + r.error + "）" : "");
  }

  // 許可を待っているサイト（許可済みの人が、許可していない別のサイトに申し込んだ分も含む）
  const waitingSites = (m) => (m.state === "拒否" ? [] : m.state === "申請中" ? m.asked : m.sites.length ? m.asked.filter((s) => !m.sites.includes(s)) : []);

  function renderBadge() {
    const n = access ? access.members.filter((m) => m.state === "申請中" || waitingSites(m).length).length : 0;
    $("accessBadge").hidden = !n;
    $("accessBadge").textContent = n;
    $("accessBadge").setAttribute("aria-label", "申請中 " + n + "件");
  }

  function renderAccess() {
    renderBadge();
    if (!access) return;
    const wait = access.members.filter((m) => waitingSites(m).length || m.state === "申請中").sort((a, b) => b.at.localeCompare(a.at));
    $("waitCard").hidden = !wait.length;
    $("waitLead").textContent = wait.length + "件";
    $("waitList").replaceChildren(...wait.map((m) => {
      const extra = m.state === "許可"; // 許可済みの人が、別のサイトにも申し込んだ
      const sites = waitingSites(m);
      const who = m.name || m.email;
      const act = (label, cls, body, done) => el("button", { type: "button", class: cls, onclick: async () => {
        const err = await saveAccess({ email: m.email, ...body }, done, [...row.querySelectorAll("button")]);
        if (err) sayAccess(err);
      } }, label);
      const save = (state, list) => ({ action: "saveMember", name: m.name, memo: m.memo, state, sites: list });
      const row = el("div", { class: "wait" },
        el("div", { class: "who" }, el("b", {}, m.name || "（名前なし）"), el("div", {}, m.email),
          el("div", { class: "muted" }, (sites.length ? sites.join("、") + (extra ? " にも申し込み（" + m.sites.join("、") + " は許可済み）" : " に申し込み　") : "") + (extra ? "" : m.at))),
        el("div", { class: "acts" },
          act("全サイトで許可", extra ? "ghost" : "primary", save("許可", []), who + " さんを許可しました。"),
          sites.length ? act(extra ? "このサイトも許可" : "申し込んだサイトだけ許可", extra ? "primary" : "ghost", save("許可", extra ? m.sites.concat(sites) : sites), who + " さんを許可しました。") : null,
          extra ? act("見送る", "ghost", { action: "dismissSite", site: sites[0] }, sites[0] + " への申し込みを見送りました。")
            : act("拒否", "ghost", save("拒否", m.sites), m.email + " を拒否しました。")));
      return row;
    }));

    const q = $("accessQ").value.trim().toLowerCase();
    const st = $("accessState").value;
    const list = access.members.filter((m) => (!st || m.state === st) &&
      (!q || [m.email, m.name, m.memo, ...m.sites, ...m.asked].join(" ").toLowerCase().includes(q)))
      .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "ja"));
    const ok = access.members.filter((m) => m.state === "許可").length;
    $("memberLead").textContent = "許可 " + ok + "人 / 全 " + access.members.length + "人";
    $("memberTable").replaceChildren(
      el("thead", {}, el("tr", {}, ...["名前・メールアドレス", "状態", "使えるサイト", "メモ", ""].map((h) => el("th", {}, h)))),
      el("tbody", {}, ...(list.length ? list.map((m) => el("tr", {},
        el("td", {}, el("b", {}, m.name || "（名前なし）"), el("div", { class: "mail" }, m.email),
          m.state === "許可" && m.issued.length ? el("div", { class: "mail" }, "案内済み：" + m.issued.join("、")) : null),
        el("td", {}, el("span", { class: "state " + STATE_CLASS[m.state] }, m.state)),
        el("td", { class: "wrapcell" }, m.state === "許可" ? siteText(m.sites) : "—"),
        el("td", { class: "wrapcell memo" }, m.memo),
        el("td", {}, el("button", { type: "button", class: "ghost small", "aria-label": m.email + " を変更", onclick: () => openMember(m) }, "変更"))))
        : [el("tr", {}, el("td", { colspan: 5, class: "muted" }, access.members.length ? "条件に合う人はいません。" : "まだ誰も登録されていません。「人を追加」から家族や知人を入れてください。"))])));

    // 今日の利用（上限と並べて見る）
    const used = new Map();
    data.rows.filter((r) => r.date === today()).forEach((r) => {
      const u = used.get(r.site) || { calls: 0, jpy: 0 };
      u.calls += r.calls; u.jpy += r.usd * data.usdJpy; used.set(r.site, u);
    });
    const limits = access.limits.slice().sort((a, b) => (b.site === "*") - (a.site === "*") || a.site.localeCompare(b.site));
    $("limitTable").replaceChildren(
      el("thead", {}, el("tr", {}, el("th", {}, "サイト"), el("th", { class: "num" }, "1日の回数"), el("th", { class: "num" }, "1日の金額"), el("th", { class: "num" }, "今日の利用"), el("th", {}, "メモ"), el("th", {}))),
      el("tbody", {}, ...limits.map((l) => {
        const u = used.get(l.site);
        return el("tr", {},
          el("td", {}, el("b", {}, l.site === "*" ? "ほかの全サイト" : l.site)),
          el("td", { class: "num" }, l.calls === null ? "—" : fmtNum(l.calls) + "回"),
          el("td", { class: "num" }, l.yen === null ? "—" : fmtNum(l.yen) + "円"),
          el("td", { class: "num" }, l.site === "*" ? "" : u ? fmtNum(u.calls) + "回・" + fmt(u.jpy, "jpy") : "なし"),
          el("td", { class: "wrapcell memo" }, l.memo),
          el("td", {}, el("button", { type: "button", class: "ghost small", "aria-label": (l.site === "*" ? "ほかの全サイト" : l.site) + " の上限を変更", onclick: () => openLimit(l) }, "変更")));
      })));
  }
  $("accessQ").addEventListener("input", renderAccess);
  $("accessState").addEventListener("change", renderAccess);

  const allSites = () => [...new Set([...(window.GEMINI_SITES || []).map((s) => s.name), ...(access ? access.members.flatMap((m) => m.sites.concat(m.asked)) : [])])]
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

  /* 人の追加・変更 */
  function openMember(m) {
    editing = m || null;
    $("mTitle").textContent = m ? "許可の変更" : "人を追加";
    $("mEmail").value = m ? m.email : "";
    $("mEmail").readOnly = !!m;
    $("mName").value = m ? m.name : "";
    $("mMemo").value = m ? m.memo : "";
    $("mState").value = m ? m.state : "許可";
    const some = !!(m && m.sites.length);
    $(some ? "mSome" : "mAll").checked = true;
    $("mFilter").value = "";
    $("mSites").replaceChildren(...allSites().map((s) => {
      const c = el("input", { type: "checkbox", value: s });
      c.checked = !!m && m.sites.includes(s);
      return el("label", {}, c, " " + s);
    }));
    const resend = m && m.state === "許可" ? m.asked.filter((s) => !m.sites.length || m.sites.includes(s)) : [];
    $("mGuide").hidden = !resend.length;
    $("mGuideList").replaceChildren(...resend.map((s) => {
      const b = el("button", { type: "button", class: "ghost small", onclick: async () => {
        $("mMsg").textContent = "";
        const err = await saveAccess({ action: "resendGuide", email: m.email, site: s }, (m.name || m.email) + " さんに案内を送り直しました。", [b, $("mSave"), $("mDelete")]);
        if (err) $("mMsg").textContent = err; else $("memberDlg").close();
      } }, "送り直す");
      return el("div", { class: "guide" }, el("span", {}, s), b);
    }));
    $("mDelete").hidden = !m;
    $("mDelete").textContent = "一覧から削除";
    delete $("mDelete").dataset.sure;
    $("mMsg").textContent = "";
    syncSites();
    $("memberDlg").showModal();
    if (!m) $("mEmail").focus();
  }
  function syncSites() {
    $("mMsg").textContent = "";
    $("mPick").hidden = !$("mSome").checked;
    const q = $("mFilter").value.trim().toLowerCase();
    let n = 0;
    $("mSites").querySelectorAll("label").forEach((l) => {
      const c = l.firstChild;
      if (c.checked) n++;
      l.hidden = !!q && !c.value.toLowerCase().includes(q) && !c.checked;
    });
    $("mCount").textContent = n + "サイトを選択中";
  }
  ["mAll", "mSome"].forEach((id) => $(id).addEventListener("change", syncSites));
  $("mFilter").addEventListener("input", syncSites);
  $("mSites").addEventListener("change", syncSites);
  $("addMember").addEventListener("click", () => openMember(null));
  $("mCancel").addEventListener("click", () => $("memberDlg").close());
  $("memberForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("mEmail").value.trim();
    const sites = $("mSome").checked ? [...$("mSites").querySelectorAll("input:checked")].map((c) => c.value) : [];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $("mMsg").textContent = "メールアドレスを正しく入力してください。"; return; }
    if ($("mSome").checked && !sites.length) { $("mMsg").textContent = "使えるサイトを1つ以上選んでください。"; return; }
    $("mMsg").textContent = "";
    const err = await saveAccess({ action: "saveMember", isNew: !editing, email, name: $("mName").value.trim(), memo: $("mMemo").value.trim(), state: $("mState").value, sites },
      ($("mName").value.trim() || email) + " さんを保存しました。", [$("mSave"), $("mDelete")]);
    if (err) $("mMsg").textContent = err; else $("memberDlg").close();
  });
  // 1回目で確認、2回目で実行
  async function sureDelete(btn, body, done, dlg, msg, save) {
    if (!btn.dataset.sure) { btn.dataset.sure = "1"; btn.textContent = "本当に削除する"; return; }
    const err = await saveAccess(body, done, [btn, save]);
    if (err) msg.textContent = err; else dlg.close();
  }
  $("mDelete").addEventListener("click", () => sureDelete($("mDelete"), { action: "deleteMember", email: editing.email }, editing.email + " を一覧から削除しました。", $("memberDlg"), $("mMsg"), $("mSave")));

  /* 上限の追加・変更 */
  let editLimit = null;
  function openLimit(l) {
    editLimit = l || null;
    const have = new Set(access.limits.map((x) => x.site));
    const names = l ? [l.site] : allSites().filter((s) => !have.has(s));
    $("lTitle").textContent = l ? "1日の上限の変更" : "サイト別の上限を追加";
    $("lSite").replaceChildren(...names.map((s) => el("option", { value: s }, s === "*" ? "ほかの全サイト" : s)));
    $("lSite").disabled = !!l;
    const base = l || access.limits.find((x) => x.site === "*") || {};
    $("lCalls").value = base.calls ?? "";
    $("lYen").value = base.yen ?? "";
    $("lMemo").value = l ? l.memo : "";
    $("lDelete").hidden = !l || l.site === "*";
    $("lDelete").textContent = "この上限を削除";
    delete $("lDelete").dataset.sure;
    $("lMsg").textContent = "";
    $("limitDlg").showModal();
  }
  $("addLimit").addEventListener("click", () => openLimit(null));
  $("lCancel").addEventListener("click", () => $("limitDlg").close());
  $("limitForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("lCalls").value === "" || $("lYen").value === "") { $("lMsg").textContent = "回数と金額を入力してください。"; return; }
    $("lMsg").textContent = "";
    const site = $("lSite").value;
    const err = await saveAccess({ action: "saveLimit", isNew: !editLimit, site, calls: Number($("lCalls").value), yen: Number($("lYen").value), memo: $("lMemo").value.trim() },
      (site === "*" ? "ほかの全サイト" : site) + " の上限を保存しました。反映まで最大5分かかります。", [$("lSave"), $("lDelete")]);
    if (err) $("lMsg").textContent = err; else $("limitDlg").close();
  });
  $("lDelete").addEventListener("click", () => sureDelete($("lDelete"), { action: "deleteLimit", site: editLimit.site }, editLimit.site + " は「ほかの全サイト」の上限に戻りました。", $("limitDlg"), $("lMsg"), $("lSave")));

  /* サンプル表示中は、画面の中だけで動かす */
  let demoStore = null;
  function demoAccess(b) {
    if (!demoStore) demoStore = {
      members: [
        { email: "hanako@example.com", state: "許可", sites: [], name: "花子（サンプル）", asked: [], issued: [], at: "2026-12-20 10:00", memo: "家族" },
        { email: "taro@example.com", state: "許可", sites: ["camp-shiori", "kumap"], name: "太郎（サンプル）", asked: ["camp-shiori"], issued: ["camp-shiori"], at: "2026-12-22 18:30", memo: "キャンプ仲間" },
        { email: "jiro@example.com", state: "申請中", sites: [], name: "次郎（サンプル）", asked: ["nokori-mono2"], issued: [], at: "2026-12-31 09:12", memo: "" },
      ],
      limits: [{ site: "*", calls: 300, yen: 200, memo: "ほかのすべてのサイト" }, { site: "shosetsu-kobo", calls: 500, yen: 500, memo: "長い小説を作るため多め" }],
    };
    const put = (list, key, item) => { const i = list.findIndex((x) => x[key] === item[key]); if (i < 0) list.push(item); else list[i] = { ...list[i], ...item }; };
    if (b.action === "saveMember") put(demoStore.members, "email", { asked: [], issued: [], at: "2026-12-31 12:00", ...(demoStore.members.find((m) => m.email === b.email) || {}), email: b.email, state: b.state, sites: b.sites, name: b.name, memo: b.memo });
    let results = [];
    if (b.action === "saveMember") {
      const m = demoStore.members.find((x) => x.email === b.email);
      const todo = m.state === "許可" ? m.asked.filter((s) => !m.issued.includes(s) && (!m.sites.length || m.sites.includes(s))) : [];
      m.issued = m.issued.concat(todo);
      results = todo.map((site) => ({ site, state: "sent", mailed: true }));
    }
    if (b.action === "resendGuide") results = [{ site: b.site, state: "already", mailed: true }];
    if (b.action === "dismissSite") { const m = demoStore.members.find((x) => x.email === b.email); m.asked = m.asked.filter((x) => x !== b.site); }
    if (b.action === "deleteMember") demoStore.members = demoStore.members.filter((m) => m.email !== b.email);
    if (b.action === "saveLimit") put(demoStore.limits, "site", { site: b.site, calls: b.calls, yen: b.yen, memo: b.memo });
    if (b.action === "deleteLimit") demoStore.limits = demoStore.limits.filter((l) => l.site !== b.site);
    return { ...demoStore, results };
  }

  /* ---------- サイトを追加 ---------- */

  $("copyCode").addEventListener("click", async () => {
    const msg = $("copyMsg");
    const site = $("siteName").value.trim();
    const id = ($("sheetId").value.match(/\/d\/([\w-]+)/) || [null, $("sheetId").value.trim()])[1];
    const fail = (t) => { msg.className = "msg ng"; msg.textContent = t; };
    if (!/^[A-Za-z0-9._-]+$/.test(site)) return fail("サイト名を、リポジトリ名（半角英数字とハイフンなど）で入力してください。");
    if (!/^[\w-]{20,}$/.test(id)) return fail("スプレッドシートIDを入力してください。先に「利用料」を開くと自動で入ります。");
    let code;
    try {
      const res = await fetch("./gas/GeminiUsageReporter.gs", { cache: "no-cache" });
      if (!res.ok) throw new Error();
      code = (await res.text()).replace("__SITE_NAME__", site).replace("__SPREADSHEET_ID__", id)
        .replace("__SHEET_NAME__", ((data && data.logSheetName) || "gemini_usage_log").replace(/[\\']/g, "\\$&"));
    } catch (e) { return fail("gas/GeminiUsageReporter.gs を読み込めませんでした。GitHub にアップロードされているか確認してください。"); }
    $("codeOut").value = code;
    $("codeOut").hidden = false;
    msg.className = "msg ok";
    try { await navigator.clipboard.writeText(code); msg.textContent = site + " 用のコードをコピーしました。"; }
    catch (e) { $("codeOut").select(); msg.textContent = "下の欄のコードをコピーしてください。"; }
  });

  /* ---------- 送信テスト ---------- */

  $("appName").value = cfg.APP_NAME || "";
  $("projectHint").value = cfg.PROJECT_HINT || "";
  if (cfg.DEFAULT_MODEL) $("model").value = cfg.DEFAULT_MODEL;

  $("sendBtn").addEventListener("click", async () => {
    const status = $("status");
    const prompt = $("prompt").value.trim();
    if (!prompt) { status.className = "msg ng"; status.textContent = "プロンプトを入力してください。"; return; }
    $("sendBtn").disabled = true;
    status.className = "msg"; status.textContent = "送信中…";
    $("meta").textContent = $("output").textContent = "";
    try {
      const d = await callGas({
        pin: currentPin,
        appName: $("appName").value.trim() || "unknown-web",
        projectHint: $("projectHint").value.trim(),
        model: $("model").value,
        payload: { contents: [{ parts: [{ text: prompt }] }] },
      });
      const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
      const u = d.usageMetadata || {};
      status.className = "msg ok";
      status.textContent = "成功しました。スプレッドシートに記録しています。";
      $("meta").textContent = `入力 ${u.promptTokenCount || 0}／出力 ${u.candidatesTokenCount || 0}／思考 ${u.thoughtsTokenCount || 0}／合計 ${u.totalTokenCount || 0} トークン`;
      $("output").textContent = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("") || JSON.stringify(d, null, 2);
    } catch (err) {
      status.className = "msg ng";
      status.textContent = "エラー: " + err.message;
    } finally {
      $("sendBtn").disabled = false;
    }
  });

  /* ---------- バージョン情報 ---------- */

  const now = VERSIONS[0];
  $("verLine").textContent = "Gemini 検針票　v" + now.v;
  $("verWeb").textContent = "v" + now.v + "（" + now.date + "）";
  $("verLog").replaceChildren(...VERSIONS.map((x) => el("div", { class: "ver-item" },
    el("b", {}, "v" + x.v), " ", el("span", { class: "muted" }, x.date),
    el("ul", {}, ...x.notes.map((t) => el("li", {}, t))))));

  /* ---------- 開始 ---------- */

  renderCover();
  if (location.hash === "#access") showTab("access");
  if (currentPin) load(currentPin); else $("login").hidden = false;
})();

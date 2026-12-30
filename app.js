(function () {
  const cfg = window.APP_CONFIG || {};
  const appNameEl = document.getElementById("appName");
  const projectHintEl = document.getElementById("projectHint");
  const modelEl = document.getElementById("model");
  const promptEl = document.getElementById("prompt");
  const sendBtn = document.getElementById("sendBtn");
  const statusEl = document.getElementById("status");
  const metaEl = document.getElementById("meta");
  const outputEl = document.getElementById("output");

  appNameEl.value = cfg.APP_NAME || "nokori-mono2";
  projectHintEl.value = cfg.PROJECT_HINT || "nokori-mono";
  if (cfg.DEFAULT_MODEL) {
    modelEl.value = cfg.DEFAULT_MODEL;
  }

  sendBtn.addEventListener("click", async () => {
    const url = (cfg.GAS_WEB_APP_URL || "").trim();
    if (!url || url.includes("YOUR_DEPLOYMENT_ID")) {
      statusEl.className = "status ng";
      statusEl.textContent = "config.js の GAS_WEB_APP_URL を設定してください。";
      return;
    }

    const prompt = promptEl.value.trim();
    if (!prompt) {
      statusEl.className = "status ng";
      statusEl.textContent = "プロンプトを入力してください。";
      return;
    }

    const requestBody = {
      appName: appNameEl.value.trim() || "unknown-web",
      projectHint: projectHintEl.value.trim() || "nokori-mono",
      model: modelEl.value,
      payload: {
        contents: [{ parts: [{ text: prompt }] }],
      },
    };

    sendBtn.disabled = true;
    statusEl.className = "status";
    statusEl.textContent = "送信中...";
    metaEl.textContent = "";
    outputEl.textContent = "";

    try {
      // GAS の CORS プリフライト回避のため text/plain で JSON 文字列を送信
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
        },
        body: JSON.stringify(requestBody),
      });

      const rawText = await res.text();
      let data;
      try {
        data = JSON.parse(rawText);
      } catch (e) {
        throw new Error("JSON 以外のレスポンスを受信しました: " + rawText.slice(0, 200));
      }

      if (!res.ok || data.error) {
        const msg = (data.error && (data.error.message || data.error)) || `HTTP ${res.status}`;
        throw new Error(msg);
      }

      const text =
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts[0] &&
        data.candidates[0].content.parts[0].text;

      const usage = data.usageMetadata || {};
      statusEl.className = "status ok";
      statusEl.textContent = "成功（スプレッドシートへログ記録済み）";
      metaEl.textContent =
        `入力: ${usage.promptTokenCount || 0} / 出力: ${usage.candidatesTokenCount || 0} / 合計: ${usage.totalTokenCount || 0} トークン`;
      outputEl.textContent = text || JSON.stringify(data, null, 2);
    } catch (err) {
      statusEl.className = "status ng";
      statusEl.textContent = "エラー: " + (err && err.message ? err.message : String(err));
      outputEl.textContent = "エラーが発生しました。スプレッドシートのログ（エラー内容列）も確認してください。";
    } finally {
      sendBtn.disabled = false;
    }
  });
})();

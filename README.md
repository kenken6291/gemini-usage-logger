# gemini-usage-logger

GitHub Pages（フロントエンド）から GAS Webアプリ（`doPost`）経由で Gemini API を呼び出し、**日時・アプリ名・プロジェクト目安・モデル名・入出力トークン・HTTPステータス・APIキー末尾4桁・エラー内容** を Google スプレッドシートに自動記録するテンプレート一式です。

## フォルダ構成

```text
gemini-usage-logger/
├── index.html          # 動作確認・テスト送信用のWeb画面（GitHub Pages用）
├── config.js           # GAS WebアプリURL・アプリ名・デフォルトモデル設定
├── app.js              # フロントエンド送信ロジック
├── README.md           # セットアップ手順
└── gas/
    └── Code.gs         # GAS本体（doPost + callGeminiWithLog + スプレッドシート記録）
```

## セットアップ手順

### 1. GAS 側の準備
1. 記録用の Google スプレッドシートを新規作成し、URL の `/d/` と `/edit` の間にある **スプレッドシートID** を控えます。
2. スプレッドシートの「拡張機能」→「Apps Script」を開き、`gas/Code.gs` の内容を貼り付けて保存します。
3. GAS エディタ左メニュー「プロジェクトの設定（歯車アイコン）」→「スクリプト プロパティ」に以下を設定します。
   - `GEMINI_API_KEY`: ご自身の Gemini API キー（例: `nokori-mono` のキー）
   - `LOG_SPREADSHEET_ID`: 手順1で控えたスプレッドシートID（紐づきGASなら省略可）
   - `LOG_SHEET_NAME`: `gemini_usage_log`（省略時は自動でこの名前になります）
4. エディタ上部の関数プルダウンから `test_callGeminiWithLog` を選び「実行」して、権限承認とスプレッドシートへの記録を確認します。
5. 右上の「デプロイ」→「新しいデプロイ」→ 種類の選択で **「ウェブアプリ」** を選び、以下でデプロイします。
   - 次のユーザーとして実行: **自分**
   - アクセスできるユーザー: **全員**
6. 発行された WebアプリURL（`https://script.google.com/macros/s/.../exec`）をコピーします。

### 2. GitHub Pages 側の準備
1. `config.js` の `GAS_WEB_APP_URL` には、すでに発行済みの WebアプリURL が設定されています。
2. `APP_NAME`（例: `nokori-mono2`）、`PROJECT_HINT`（例: `nokori-mono`）、`DEFAULT_MODEL`（例: `gemini-3.8-flash`）を用途に合わせて調整します。
3. このフォルダ内のファイル一式を GitHub リポジトリ（例: `kenken6291/gemini-usage-logger`）にアップロードし、Settings → Pages で公開します。

## CORS（ブラウザ通信）について
GAS の `doPost(e)` は `Content-Type: application/json` での POST 時にプリフライト（OPTIONS）で弾かれることがあるため、`app.js` では `Content-Type: text/plain;charset=utf-8` で JSON 文字列を送信し、GAS 側で `JSON.parse(e.postData.contents)` する構成にしています。

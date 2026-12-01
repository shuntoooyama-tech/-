# 自然と慈善：GitHub + Render 対戦サーバーの準備

## このセットでできること

- Render上でNode.jsの待ち合わせサーバーを動かす
- 待機中のプレイヤーを先着順に2人ずつ組み合わせる
- 接続、待機、対戦相手決定、準備完了、召喚、降参、切断を通知する

サーバーのソースは server/ にあります。**Renderのサーバーはまだゲーム画面へ接続していません。**対戦画面のボタンやゲーム進行をつなぐ作業は、RenderのURLができてから行います。現状はマッチングとイベント中継の試作サーバーで、試合結果やXPをサーバー側で検証する処理はありません。

## 1. GitHubにゲームとサーバーを置く

このフォルダをGitHubリポジトリにアップロードします。リポジトリの一番上が次の形になるようにします。

    index.html
    server/
      package.json
      server.js
    README_RENDER_SETUP.md

ゲーム画面をGitHub Pagesで公開するなら、GitHubリポジトリの **Settings → Pages** で公開元を設定します。公開後のURLを控えます。例：

    https://ユーザー名.github.io/リポジトリ名/

## 2. RenderでWeb Serviceを作る

1. Renderにサインインして **New → Web Service**
2. GitHubを接続し、ゲームのリポジトリを選ぶ
3. 次のように設定する

| 項目 | 設定 |
| --- | --- |
| Root Directory | server |
| Runtime | Node |
| Build Command | npm install |
| Start Command | npm start |

4. Environment Variables に次を追加する

| Key | Value |
| --- | --- |
| ALLOWED_ORIGINS | GitHub PagesのOrigin（最後のスラッシュなし） |

例：ページが https://sample.github.io/nature-game/ なら、Originは https://sample.github.io です。独自ドメインを使う場合はそのOriginも追加します。複数ある場合はカンマで区切ります。

5. **Create Web Service** を押してデプロイを待つ

Renderが発行するURL（例： https://nature-match.onrender.com ）を開き、 {"ok":true,...} が表示されればサーバーは起動しています。

## 3. ゲームから接続するURL

RenderのURLが https://nature-match.onrender.com なら、WebSocket接続先は次の通りです。

    wss://nature-match.onrender.com/ws

URLを設定し、ゲームの「対戦相手を探す」から {"type":"join_queue"} を送るよう接続します。**URLを作っただけでは、今のゲーム画面の対戦ボタンはまだつながりません。**

## サーバーが受け取るメッセージ

- {"type":"join_queue"}：自動マッチング待機
- {"type":"cancel_queue"}：待機をキャンセル
- {"type":"ready"}：対戦準備完了
- {"type":"summon","unitId":"sprout"}：キャラクター召喚を相手へ通知
- {"type":"concede"}：降参

サーバーから queued、match_found、ready_update、start、summon、game_over などの通知が届きます。

## 無料プランで試すとき

Renderの無料Web Serviceは、15分間通信がないと停止し、次の接続時に起動に約1分かかることがあります。最初の対戦では起動待ちが出る可能性があります。詳細：https://render.com/docs/free

## 注意

このサーバーは試作用です。待機列はメモリで管理するため、Renderのインスタンスは1台で使います。サーバー再起動時には待機列から外れます。勝敗やXPを改ざんできないようにするには、将来は戦闘判定もサーバー側に移す必要があります。

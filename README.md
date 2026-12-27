# 書類スキャナ

書類を撮ると、端を見つけて歪みを直し、1つのPDFにまとめるWebアプリです。

https://shuntaka.github.io/scana/

- 書類の検出、自動シャッター、補正、PDF作成は、すべて端末の中で行います。写真はどこにも送りません。
- 撮影中のセットは、そのブラウザの中だけに保存されます。
- iPhoneでは、Safariで開いて「共有」→「ホーム画面に追加」を選ぶと、アプリのように使えます。

## 開発

ビルドは不要で、外部ライブラリも使っていません（文字のフォントだけGoogle Fontsから読み込みます）。
`main` に変更が入るたびに、その内容がそのままGitHub Pagesで公開されます。反映の状況は[Actions](https://github.com/shuntaka/scana/actions)で確認できます。

```sh
npm test                      # テスト
python3 -m http.server 8000   # http://localhost:8000/ で開く
```

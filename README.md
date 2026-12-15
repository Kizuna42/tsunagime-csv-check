# 10行ずつなのに、1件足りない。 / Same count, missing ID

フォームの回答は10件。転記先も10件。ところが転記先では `C005` が抜け、`C004` が2回入っています。左右の件数だけを見ると見逃す例です。

| | 3行目 | 4行目 | 5行目 | 6行目 |
| --- | --- | --- | --- | --- |
| 転記元 | C003 | C004 | **C005** | C006 |
| 転記先 | C003 | C004 | **C004** | C006 |

**[Excelの表を貼り付ける・CSVを開く](https://tsunagime-check.pages.dev/?via=github)**　無料のツナギメを使うと、タブ内で照合して対象IDを確認できます。登録なしで使えます。表をサーバーに送信しません。

## このフォルダで試す

`check.mjs` は、IDを1行ずつ並べたテキストファイルを2つ読み、照合結果を件数だけで出力する小さなコマンドです。通信もパッケージの追加も不要です。Node.js 24 以降を推奨します。

```sh
node check.mjs before.txt after.txt
```

```json
{"sourceRows":10,"destinationRows":10,"onlySource":1,"onlyDestination":0,"duplicatesInSource":0,"duplicatesInDestination":1}
```

この例では終了コードが `2` になります。最初の2項目は行数です。続く4項目は該当するIDの種類を数えます。例えば、同じIDが3行あっても重複は1種類です。

| 終了コード | 意味 | 次に取る行動 |
| --- | --- | --- |
| `0` | 両方に同じIDが1回ずつ登場 | 必要なら金額や状態は別に確認 |
| `2` | 片方だけのID、または重複あり | 元の記録と履歴を確認。すぐに再送しない |
| `1` | 読み込み失敗・書式の問題 | ファイル形式や空行を確認 |

実データはリポジトリの外に置きます。空ファイル、空行、空白だけのIDや不正なUTF-8はエラーです。各ファイルは2 MiBまで。文字列は完全一致で、先頭の0、大文字と小文字、前後の空白は区別します。行の順序は問いません。見出しや引用符を解釈するCSVリーダーではありません。CSVは上の無料ツールで列を選んでください。

試験は `node --test check.test.mjs` で実行できます。2つの入力は練習用の架空データです。問い合わせに実際の顧客情報やファイルを添付しないでください。

## A two-file check for recurring imports

An export and its destination can both contain ten records while one ID is missing and another is duplicated. Here `C005` disappears and `C004` appears twice. For spreadsheets, use our free [Tsunagime CSV checker](https://tsunagime-check.pages.dev/en/?via=github), which can also show the affected IDs directly in your browser.

For the command above, supply two UTF-8 text files, one ID per line, no header. A leading BOM and LF or CRLF line endings are supported. Empty files, blank lines, whitespace-only IDs, invalid UTF-8, NUL, lone CR and files larger than 2 MiB are rejected. IDs are compared exactly. Order does not matter. Counts refer to distinct IDs, except for the two row totals. No network calls or file writes. Node.js 24+ recommended.

Exit code `0` means the same IDs appear once on each side. `2` means a mismatch or duplicate. `1` means an input error. This only compares IDs. Verify the cause before retrying an import.

[毎月の列設定を使い回す方法と導入相談（日本語）](https://tsunagime-check.pages.dev/kit/?via=github)

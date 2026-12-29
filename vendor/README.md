# 外部の部品

どちらもMITライセンスです。アプリと一緒に配り、端末の中だけで動かします。

## uvdoc.onnx

曲がった紙を平らにするモデル [UVDoc](https://github.com/tanguymagne/UVDoc) (Verhoeven, Magne, Sorkine-Hornung, "UVDoc: Neural Grid-based Document Unwarping", SIGGRAPH Asia 2023)。
PyPIの `docuwarp` 1.0.2 に入っているONNX版から、使わない立体形状の出力を外し、重みを8ビットに縮めたもの (16MB → 8MB)。学習はし直していない。

- 入力 `input`: float32 [1, 3, 712, 488]、RGB、0〜1
- 出力 `output`: float32 [1, 2, 45, 31]、平らな紙の各点が入力画像のどこにあるか (x, y、-1〜1)

Copyright (c) 2023 Tanguy MAGNE

## ort.wasm.min.mjs / ort-wasm-simd-threaded.mjs / ort-wasm-simd-threaded.wasm

モデルを動かす [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 (npmの `onnxruntime-web` のまま)。

Copyright (c) Microsoft Corporation

## MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

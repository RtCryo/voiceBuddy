# Attributions of the speech service

This image contains the following works. Their license texts and further attributions lie beside this file in
`/licenses` and beside the models in `/models`.

## Recognition

- **Parakeet TDT 0.6b v3** by NVIDIA, <https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3>, licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: the sherpa-onnx project exported it to ONNX and
  quantized it to 8 bits (`/models/parakeet/README.md`). NVIDIA does not endorse this service.
- **sherpa-onnx** by the k2-fsa project, <https://github.com/k2-fsa/sherpa-onnx>, licensed under the Apache License 2.0.
- **ONNX Runtime** by Microsoft, <https://github.com/microsoft/onnxruntime>, part of the package `sherpa-onnx-core`,
  licensed under the MIT License (below).

## Speech

- **Pokka** and the model **Pokka Mini 1.1** by Ben Gubler, <https://github.com/bgub/pokka> and
  <https://huggingface.co/bgub/pokka>, licensed under the Apache License 2.0.
- **The voices**, licensed under CC BY 4.0, CC0 1.0, or the Apache License 2.0; the sources of each are named in
  `/models/pokka/voices/ATTRIBUTION.md`. The image contains `en-us-f`, `en-us-m`, `ru-f`, `ru`, `uk`, `de`, and `fr`.
- **The pronunciation dictionaries**, see `/models/pokka/assets/LICENSES.md` and `READINGS-LICENSES.txt`.

## Libraries

- **NumPy**, <https://numpy.org>, licensed under the BSD 3-Clause License and those of its bundled parts.
- **Python** and **Debian**: see `/usr/local/lib/python3.13/LICENSE.txt` and `/usr/share/doc`.

## MIT License of ONNX Runtime

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

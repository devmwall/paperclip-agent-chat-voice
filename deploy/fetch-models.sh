#!/bin/bash
set -eu
manifest="$(cd "$(dirname "$0")" && pwd)/models.sha256"
mkdir -p "$1/whisper"
cd "$1"
repo=https://huggingface.co/Systran/faster-whisper-base.en/resolve/3d3d5dee26484f91867d81cb899cfcf72b96be6c
for f in config.json model.bin tokenizer.json vocabulary.txt; do
  curl -fLsS --retry 2 "$repo/$f" -o "whisper/$f"
done
for f in kokoro-v1.0.int8.onnx voices-v1.0.bin; do
  curl -fLsS --retry 2 "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f" -o "$f"
done
sha256sum -c "$manifest"

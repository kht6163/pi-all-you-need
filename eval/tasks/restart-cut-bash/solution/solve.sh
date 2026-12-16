#!/usr/bin/env bash
set -euo pipefail
mkdir -p out && sha256sum data/input.txt | cut -c1-16 > out/sum.txt

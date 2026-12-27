#!/usr/bin/env bash
# ZIP проєкту: усе з Git плюс зібрана гра (dist). Без node_modules, секретів і тимчасових файлів.
set -euo pipefail
cd "$(dirname "$0")/.."
name="ukraina-velyka-mandrivka-$(node -p "require('./package.json').version")"
out="$PWD/release/$name.zip"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p release "$tmp/$name"
git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' f; do if [ -f "$f" ]; then printf '%s\0' "$f"; fi; done | tar --null -T - -cf - | tar -xf - -C "$tmp/$name"
cp -r dist "$tmp/$name/dist"
rm -f "$out"
(cd "$tmp" && zip -qr -9 "$out" "$name")
echo "$out"

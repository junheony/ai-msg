#!/usr/bin/env bash
set -euo pipefail
src="$1"; out="$2"; evidence="${3:-}"; secs="${4:-23.5}"
total=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$src")
start=$(awk -v t="$total" -v s="$secs" 'BEGIN{printf "%.3f", (t>s)?t-s:0}')
ffmpeg -v error -y -ss "$start" -i "$src" -t "$secs" \
  -vf "scale=1080:1920:flags=lanczos,fps=30" -c:v libx264 -crf 22 -pix_fmt yuv420p -an -movflags +faststart "$out"
report=$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height:format=duration,size -of default=nw=1 "$out")
echo "$report"
[ -z "$evidence" ] || echo "$report" >> "$evidence"

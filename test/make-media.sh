#!/usr/bin/env bash
# Generates small test streams in test/.media:
#   hls/        H.264/AAC HLS whose segments are PNG-wrapped MPEG-TS, like NOVA's
#   clip.mp4    progressive H.264/AAC
#   clip.webm   progressive VP8/Vorbis (open-source Chromium builds lack H.264)
#   multi/      multi-audio HLS: video plus Hindi (DEFAULT=YES) and English renditions
set -euo pipefail
cd "$(dirname "$0")"
OUT=.media

wrap_png() {
  node -e '
const fs = require("fs"), dir = process.argv[1];
const header = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(300, 0x11)]);
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
  fs.writeFileSync(dir + "/" + f.replace(".ts", ".png"), Buffer.concat([header, fs.readFileSync(dir + "/" + f)]));
  fs.unlinkSync(dir + "/" + f);
}
fs.writeFileSync(dir + "/index.m3u8", fs.readFileSync(dir + "/raw.m3u8", "utf8").replace(/\.ts/g, ".png"));
' "$1"
}

make_multi() {
  local M="$OUT/multi"
  rm -rf "$M" && mkdir -p "$M/video" "$M/hin" "$M/eng"
  local HLS=(-f hls -hls_time 4 -hls_playlist_type vod)
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=640x360:rate=25:duration=24" -c:v libx264 -preset veryfast \
    -pix_fmt yuv420p -g 50 "${HLS[@]}" -hls_segment_filename "$M/video/seg%02d.ts" "$M/video/raw.m3u8"
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=330:duration=24" -c:a aac -b:a 64k \
    "${HLS[@]}" -hls_segment_filename "$M/hin/seg%02d.ts" "$M/hin/raw.m3u8"
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=660:duration=24" -c:a aac -b:a 64k \
    "${HLS[@]}" -hls_segment_filename "$M/eng/seg%02d.ts" "$M/eng/raw.m3u8"
  for d in video hin eng; do wrap_png "$M/$d"; done
  cat > "$M/master.m3u8" <<'EOF'
#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",LANGUAGE="hin",DEFAULT=YES,AUTOSELECT=YES,URI="hin/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="eng",DEFAULT=NO,AUTOSELECT=YES,URI="eng/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.64001e,mp4a.40.2",AUDIO="aud"
video/index.m3u8
EOF
  touch "$M/.done"
}

if [ -f "$OUT/.done" ]; then
  [ -f "$OUT/multi/.done" ] || make_multi
  exit 0
fi
rm -rf "$OUT" && mkdir -p "$OUT/hls"
SRC=(-f lavfi -i "testsrc2=size=640x360:rate=25:duration=24" -f lavfi -i "sine=frequency=440:duration=24")

ffmpeg -hide_banner -loglevel error -y "${SRC[@]}" -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 50 \
  -c:a aac -b:a 96k -f hls -hls_time 4 -hls_playlist_type vod -hls_segment_filename "$OUT/hls/seg%02d.ts" "$OUT/hls/raw.m3u8"
ffmpeg -hide_banner -loglevel error -y "${SRC[@]}" -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -movflags +faststart "$OUT/clip.mp4"
ffmpeg -hide_banner -loglevel error -y "${SRC[@]}" -c:v libvpx -b:v 600k -c:a libvorbis "$OUT/clip.webm"

# Wrap each segment: PNG signature + fake chunk bytes, then the TS packets.
wrap_png "$OUT/hls"
make_multi
touch "$OUT/.done"
echo "test media ready in test/$OUT"

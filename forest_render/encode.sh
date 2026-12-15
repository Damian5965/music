#!/bin/bash
# encode frames to mp4
set -e
FF=$(python3 -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())")
cd "$(dirname "$0")"
"$FF" -y -framerate 24 -i frames/f_%04d.ppm \
  -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p \
  -movflags +faststart drive_forest_sunset.mp4
echo "encoded: drive_forest_sunset.mp4"

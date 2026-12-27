// 온챗 동영상 압축 도구: mediabunny(MPL-2.0, https://github.com/Vanilagy/mediabunny) 를 묶은 파일.
// 동영상을 보낼 때만 불러와요. 원본: tools/video-tool.src.js
import { Input, Output, Conversion, BlobSource, Mp4OutputFormat, BufferTarget, QTFF, MP4, WEBM, MATROSKA, canEncodeVideo } from "mediabunny";

// file → H.264 mp4. o = { maxSec, edge(짧은 쪽 픽셀), vbps(초당 비트), onPct, onStart(cancel) }
export async function compress(file, o) {
  if (typeof VideoEncoder === "undefined") throw new Error("빠른 압축을 지원하지 않는 기기");
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] });
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error("영상이 들어 있지 않아요");
    const at = await input.getPrimaryAudioTrack();
    const W = vt.displayWidth, H = vt.displayHeight;
    if (o.fps === undefined) { // 원래 1초에 몇 장인지 (33장이 넘으면 30장으로)
      let rate = 0;
      try { rate = (await vt.computePacketStats(60)).averagePacketRate; } catch (e) { rate = 0; }
      o.fps = rate > 33 ? 30 : 0;
    }
    const k = Math.min(1, o.edge / Math.min(W, H));
    const width = Math.max(2, Math.round((W * k) / 2) * 2), height = Math.max(2, Math.round((H * k) / 2) * 2);
    if (!(await canEncodeVideo("avc", { width, height, bitrate: o.vbps }))) throw new Error("H.264 압축을 지원하지 않는 기기");
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    // 폰의 영상 칩(하드웨어)으로 압축 → 훨씬 빠름. 1초에 30장이 넘는 영상만 30장으로 줄임
    const conv = await Conversion.init({
      input, output,
      trim: { start: 0, end: o.maxSec },
      video: { width, height, fit: "fill", codec: "avc", bitrate: o.vbps, ...(o.fps ? { frameRate: o.fps } : {}), allowRotationMetadata: false,
        hardwareAcceleration: o.soft ? "no-preference" : "prefer-hardware", keyFrameInterval: 3 },
    });
    if (!conv.isValid || !conv.utilizedTracks.some((t) => t.type === "video")) throw new Error("이 영상은 빠른 압축을 못 해요");
    if (at && !conv.utilizedTracks.some((t) => t.type === "audio")) throw new Error("소리를 같이 압축하지 못해요"); // 소리 없는 영상을 몰래 보내지 않게
    conv.onProgress = (p) => o.onPct && o.onPct(Math.min(99, Math.round(p * 100)));
    if (o.onStart) o.onStart(() => conv.cancel());
    await conv.execute();
    return { blob: new Blob([target.buffer], { type: "video/mp4" }), width, height };
  } finally {
    input.dispose();
  }
}

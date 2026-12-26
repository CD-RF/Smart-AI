"use client";

import { useEffect, useRef, useState } from "react";
import { Film } from "lucide-react";

/** 原视频不离开浏览器。用户逐帧选取需要的画面，再随普通图片一起确认。 */
export function VideoFrame({ onPick, disabled }: { onPick: (file: File) => void; disabled: boolean }) {
  const [source, setSource] = useState("");
  const [problem, setProblem] = useState("");
  const [ready, setReady] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);

  function capture() {
    const video = player.current;
    if (!video || video.readyState < 2 || video.seeking || !video.videoWidth) {
      setProblem("画面尚未就绪，请暂停后再截取。");
      return;
    }
    video.pause();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1800 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) { setProblem("请改用截图上传。"); return; }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const seconds = video.currentTime.toFixed(2);
    canvas.toBlob(blob => {
      if (!blob) { setProblem("截取失败，请改用截图上传。"); return; }
      onPick(new File([blob], `视频截图-${seconds}秒.jpg`, { type: "image/jpeg" }));
      setSource("");
    }, "image/jpeg", 0.92);
  }

  return <details className="video-frame">
    <summary><Film size={17} aria-hidden="true" /> 从通知视频截取一页</summary>
    <p>视频只在本机播放。暂停在文字清晰的一帧，截取后仅上传所选图片。</p>
    <input type="file" accept="video/mp4,video/webm,video/quicktime" aria-label="选择本机视频" disabled={disabled} onChange={event => {
      const file = event.target.files?.[0];
      if (!file) return;
      setReady(false); setProblem(""); setSource(URL.createObjectURL(file));
      event.target.value = "";
    }} />
    {source && <><video ref={player} controls muted playsInline src={source} aria-label="本机视频预览" onLoadedData={() => setReady(true)}
      onError={() => setProblem("浏览器无法播放此视频，请改用截图上传。")} />
      <button type="button" className="small-action" disabled={!ready || disabled} onClick={capture}>截取当前画面</button></>}
    {problem && <p role="alert">{problem}</p>}
  </details>;
}

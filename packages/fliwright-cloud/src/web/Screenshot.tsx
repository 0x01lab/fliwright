import React, { useLayoutEffect, useRef, useState } from 'react';
import type { ReplayScreenshot } from './replay-model.js';

export function Screenshot({ url, title, overlay }: { url: string; title: string; overlay?: ReplayScreenshot['overlay'] }) {
  const [failed, setFailed] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState<{ width: number; height: number; scale: number; left: number; top: number }>();
  const pixelRatio = overlay?.pixelRatio;
  useLayoutEffect(() => {
    const image = imageRef.current;
    if (!image || !pixelRatio) return;
    const measure = () => {
      const { width, height } = image.getBoundingClientRect();
      if (!image.naturalWidth || !image.naturalHeight || !width || !height) return;
      const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      const imageWidth = image.naturalWidth * fit;
      const imageHeight = image.naturalHeight * fit;
      setFrame({ width: imageWidth, height: imageHeight, scale: fit * pixelRatio,
        left: (width - imageWidth) / 2, top: (height - imageHeight) / 2 });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(image);
    image.addEventListener('load', measure);
    measure();
    return () => {
      observer.disconnect();
      image.removeEventListener('load', measure);
    };
  }, [pixelRatio, failed]);
  const target = frame && overlay?.interaction;
  const marker = frame && target && {
    left: target.x * frame.scale,
    top: target.y * frame.scale,
    ...(target.kind === 'input' ? { width: target.width * frame.scale, height: target.height * frame.scale } : {}),
  };
  return failed ? (
    <div role="alert" className="grid justify-items-center gap-2 px-4 py-7 text-center text-muted-foreground [&_svg]:size-6 [&_h3]:text-sm [&_p]:max-w-[44ch] [&_p]:text-xs" data-ui="empty">
      截图无法读取。
      <a href={url} target="_blank" rel="noreferrer">
        打开原始产物
      </a>
    </div>
  ) : (
    <a
      className="relative block h-full min-h-0 max-w-full"
      href={url}
      target="_blank"
      rel="noreferrer"
      title="打开原始截图" data-ui="screenshot-link"
    >
      <img
        ref={imageRef}
        className="block h-auto max-h-full w-auto max-w-full rounded-lg object-contain shadow-xl"
        src={url}
        alt={`${title} · 原始测试截图`}
        onError={() => setFailed(true)} data-ui="replay-screenshot"
      />
      {frame && target && marker && (
        <span
          className="pointer-events-none absolute overflow-hidden rounded-lg"
          style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
          data-ui="screenshot-overlay"
        >
          <span
            role="img"
            aria-label={target.kind === 'click' ? '点击位置' : '输入框范围'}
            className={target.kind === 'click'
              ? 'absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#c93214] shadow-[0_0_0_5px_rgb(201_50_20_/_30%),0_0_0_10px_rgb(201_50_20_/_15%)]'
              : 'absolute rounded-sm border-[3px] border-[#c93214] bg-[#ff5b32]/15 shadow-[0_0_0_1px_white]'}
            style={marker}
          />
        </span>
      )}
    </a>
  );
}

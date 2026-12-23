import { useEffect, useRef } from 'react';

interface LiveMicVisualizerProps {
  stream: MediaStream | null;
  active: boolean;
  dark?: boolean;
  height?: number;
}

export function LiveMicVisualizer({
  stream,
  active,
  dark = true,
  height = 88,
}: LiveMicVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawIdle = () => {
      const { width, height: h } = canvas;
      ctx.clearRect(0, 0, width, h);
      const mid = h / 2;
      ctx.strokeStyle = dark ? '#2E3440' : '#D4D9E2';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(width, mid);
      ctx.stroke();
    };

    if (!active || !stream) {
      drawIdle();
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.78;
    source.connect(analyser);

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    let rafId = 0;

    const render = () => {
      rafId = requestAnimationFrame(render);
      analyser.getByteTimeDomainData(dataArray);

      const { width, height: h } = canvas;
      ctx.clearRect(0, 0, width, h);

      // Subtle center guide
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(18,20,23,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(width, h / 2);
      ctx.stroke();

      // Live waveform trace
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#C93528';
      ctx.beginPath();

      const sliceWidth = width / bufferLength;
      let x = 0;
      let sumSq = 0;

      for (let i = 0; i < bufferLength; i++) {
        const v = (dataArray[i] - 128) / 128;
        sumSq += v * v;
        const y = h / 2 + v * (h * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
      }

      ctx.stroke();

      // Live level bar along bottom edge
      const rms = Math.min(1, Math.sqrt(sumSq / bufferLength) * 3.4);
      ctx.fillStyle = rms > 0.85 ? '#C93528' : '#0E7A56';
      ctx.fillRect(0, h - 3, width * rms, 3);
    };

    render();

    return () => {
      cancelAnimationFrame(rafId);
      source.disconnect();
      analyser.disconnect();
      audioCtx.close().catch(() => {});
    };
  }, [stream, active, dark]);

  return (
    <canvas
      ref={canvasRef}
      width={720}
      height={height}
      className="w-full rounded-lg"
      style={{ height }}
      aria-label="Live microphone waveform"
    />
  );
}

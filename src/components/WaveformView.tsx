interface WaveformViewProps {
  peaks: number[];
  progress?: number; // 0..1
  onSeek?: (ratio: number) => void;
  height?: number;
  dark?: boolean;
  accentColor?: string;
}

export function WaveformView({
  peaks,
  progress = 0,
  onSeek,
  height = 48,
  dark = false,
  accentColor = '#C93528',
}: WaveformViewProps) {
  const safePeaks = peaks.length > 0 ? peaks : Array.from({ length: 64 }, () => 0.14);
  const clampedProgress = Math.max(0, Math.min(1, progress));

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    onSeek(Math.max(0, Math.min(1, ratio)));
  };

  return (
    <div
      role={onSeek ? 'slider' : undefined}
      aria-label={onSeek ? 'Audio waveform seek bar' : undefined}
      aria-valuemin={onSeek ? 0 : undefined}
      aria-valuemax={onSeek ? 100 : undefined}
      aria-valuenow={onSeek ? Math.round(clampedProgress * 100) : undefined}
      tabIndex={onSeek ? 0 : undefined}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (!onSeek) return;
        if (e.key === 'ArrowRight') onSeek(Math.min(1, clampedProgress + 0.05));
        if (e.key === 'ArrowLeft') onSeek(Math.max(0, clampedProgress - 0.05));
      }}
      style={{ height }}
      className={`flex items-center gap-[2px] w-full select-none ${onSeek ? 'cursor-pointer' : ''}`}
    >
      {safePeaks.map((peak, index) => {
        const barRatio = index / Math.max(1, safePeaks.length - 1);
        const isPlayed = progress > 0 && barRatio <= clampedProgress;
        const barHeightPct = Math.max(12, Math.min(100, Math.round(peak * 100)));

        return (
          <div
            key={index}
            className="flex-1 rounded-full transition-colors duration-100"
            style={{
              height: `${barHeightPct}%`,
              backgroundColor: isPlayed
                ? accentColor
                : dark
                  ? '#3E4554'
                  : '#D1D6E0',
            }}
          />
        );
      })}
    </div>
  );
}

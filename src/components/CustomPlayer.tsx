import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FastForward,
  Link2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CustomStreamSource, StreamAudio } from '../types/anime';
import { formatTimecode } from '../services/storage';

interface CustomPlayerProps {
  title: string;
  episode: number;
  poster?: string | null;
  source: CustomStreamSource;
  initialTime?: number;
  audio: StreamAudio;
  theaterMode: boolean;
  autoNext: boolean;
  hasNextEpisode: boolean;
  onAudioChange: (audio: StreamAudio) => void;
  onToggleTheater: () => void;
  onToggleAutoNext: () => void;
  onNextEpisode: () => void;
  onOpenStreamModal: () => void;
  onProgress: (currentTime: number, duration: number) => void;
}

function detectStreamKind(url: string, declared: CustomStreamSource['type']): 'hls' | 'mp4' | 'embed' {
  if (declared === 'hls' || declared === 'mp4' || declared === 'embed') return declared;
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8')) return 'hls';
  if (/\.(mp4|webm|ogg|mov)(\?|$)/.test(lower)) return 'mp4';
  return 'embed';
}

export function CustomPlayer({
  title,
  episode,
  poster,
  source,
  initialTime = 0,
  audio,
  theaterMode,
  autoNext,
  hasNextEpisode,
  onAudioChange,
  onToggleTheater,
  onToggleAutoNext,
  onNextEpisode,
  onOpenStreamModal,
  onProgress,
}: CustomPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<number>(0);

  const kind = detectStreamKind(source.url, source.type);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [qualityLevels, setQualityLevels] = useState<{ index: number; label: string }[]>([]);
  const [activeQuality, setActiveQuality] = useState(-1); // -1 Auto
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [seekFeedback, setSeekFeedback] = useState<{ dir: 'back' | 'fwd'; key: number } | null>(null);
  const [resumePromptTime, setResumePromptTime] = useState<number | null>(
    initialTime > 12 ? initialTime : null
  );

  // Sync resume prompt when episode changes
  useEffect(() => {
    setResumePromptTime(initialTime > 12 ? initialTime : null);
    setErrorMsg(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    lastSavedRef.current = 0;
  }, [source.url, episode, initialTime]);

  // Attach HLS / MP4 source
  useEffect(() => {
    if (kind === 'embed') {
      setIsBuffering(false);
      return;
    }
    const video = videoRef.current;
    if (!video) return;

    setIsBuffering(true);
    setErrorMsg(null);
    setQualityLevels([]);
    setActiveQuality(-1);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (kind === 'hls') {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
        });
        hlsRef.current = hls;
        hls.loadSource(source.url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          setIsBuffering(false);
          const levels = data.levels.map((lvl, idx) => ({
            index: idx,
            label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
          }));
          setQualityLevels(levels);
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) {
            setIsBuffering(false);
            setErrorMsg(
              'This stream link could not be loaded (CORS or invalid URL). Try switching to Embed mode or pasting another source link.'
            );
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = source.url;
      } else {
        setErrorMsg('HLS playback is not supported in this browser.');
      }
    } else {
      video.src = source.url;
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [source.url, kind]);

  // Keep controls auto-hiding smoothly while playing
  const wakeControls = useCallback(() => {
    setShowControls(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    if (isPlaying && !showSettings) {
      controlsTimerRef.current = window.setTimeout(() => {
        setShowControls(false);
      }, 2800);
    }
  }, [isPlaying, showSettings]);

  useEffect(() => {
    return () => {
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    };
  }, []);

  // Listen to fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || kind === 'embed') return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    wakeControls();
  }, [kind, wakeControls]);

  const seekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video || kind === 'embed') return;
      const next = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
      video.currentTime = next;
      setCurrentTime(next);
      setSeekFeedback({ dir: delta < 0 ? 'back' : 'fwd', key: Date.now() });
      wakeControls();
    },
    [kind, wakeControls]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const next = !isMuted;
    video.muted = next;
    setIsMuted(next);
  }, [isMuted]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    if (kind === 'embed') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [kind, togglePlay, seekBy, toggleFullscreen, toggleMute]);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    const ct = video.currentTime;
    const dur = video.duration || 0;
    setCurrentTime(ct);
    if (video.buffered.length > 0) {
      setBufferedEnd(video.buffered.end(video.buffered.length - 1));
    }
    if (dur > 0 && Math.abs(ct - lastSavedRef.current) >= 4) {
      lastSavedRef.current = ct;
      onProgress(ct, dur);
    }
  };

  const handleQualityChange = (idx: number) => {
    setActiveQuality(idx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = idx;
    }
  };

  const handleRateChange = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  const handleResumeNow = () => {
    const video = videoRef.current;
    if (video && resumePromptTime) {
      video.currentTime = resumePromptTime;
      video.play().catch(() => {});
    }
    setResumePromptTime(null);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={wakeControls}
      onMouseLeave={() => isPlaying && !showSettings && setShowControls(false)}
      className={`group relative w-full overflow-hidden rounded-3xl bg-black shadow-2xl shadow-black/40 ring-1 ring-white/10 select-none ${
        theaterMode ? 'aspect-[21/9] max-h-[76vh]' : 'aspect-video'
      }`}
    >
      {kind === 'embed' ? (
        <div className="relative h-full w-full bg-black">
          <iframe
            src={source.url}
            title={`${title} Episode ${episode}`}
            className="h-full w-full border-0"
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            sandbox="allow-scripts allow-same-origin allow-presentation allow-forms"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent p-4">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-white">
                {title} · Episode {episode}
              </p>
              <p className="text-xs text-white/70">External embed stream</p>
            </div>
            <button
              type="button"
              onClick={onOpenStreamModal}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/25"
            >
              <Link2 className="h-3.5 w-3.5" />
              Change Link
            </button>
          </div>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            poster={poster || undefined}
            playsInline
            preload="metadata"
            onClick={togglePlay}
            onDoubleClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const isLeft = e.clientX - rect.left < rect.width / 2;
              seekBy(isLeft ? -10 : 10);
            }}
            onPlay={() => {
              setIsPlaying(true);
              wakeControls();
            }}
            onPause={() => {
              setIsPlaying(false);
              setShowControls(true);
              if (videoRef.current && videoRef.current.duration > 0) {
                onProgress(videoRef.current.currentTime, videoRef.current.duration);
              }
            }}
            onWaiting={() => setIsBuffering(true)}
            onCanPlay={() => setIsBuffering(false)}
            onLoadedMetadata={() => {
              if (videoRef.current) {
                setDuration(videoRef.current.duration || 0);
                videoRef.current.volume = volume;
                videoRef.current.playbackRate = playbackRate;
              }
            }}
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => {
              setIsPlaying(false);
              setShowControls(true);
              if (videoRef.current && videoRef.current.duration > 0) {
                onProgress(videoRef.current.duration, videoRef.current.duration);
              }
              if (autoNext && hasNextEpisode) {
                onNextEpisode();
              }
            }}
            onError={() => {
              setIsBuffering(false);
              setErrorMsg(
                'Unable to decode this stream directly. Try another link or switch stream mode to Embed.'
              );
            }}
            className="h-full w-full cursor-pointer object-contain"
          />

          {/* Buffering Spinner */}
          <AnimatePresence>
            {isBuffering && !errorMsg && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 backdrop-blur-[1px]"
              >
                <div className="h-11 w-11 animate-spin rounded-full border-2 border-white/25 border-t-[#FF5A5F]" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Double-tap seek feedback */}
          <AnimatePresence>
            {seekFeedback && (
              <motion.div
                key={seekFeedback.key}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.15 }}
                transition={{ duration: 0.28 }}
                onAnimationComplete={() => setSeekFeedback(null)}
                className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex h-16 w-16 flex-col items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md ${
                  seekFeedback.dir === 'back' ? 'left-10' : 'right-10'
                }`}
              >
                {seekFeedback.dir === 'back' ? (
                  <RotateCcw className="h-5 w-5" />
                ) : (
                  <RotateCw className="h-5 w-5" />
                )}
                <span className="mt-0.5 text-[10px] font-semibold tabular-nums">10s</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Resume Prompt Toast */}
          <AnimatePresence>
            {resumePromptTime && !errorMsg && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="absolute left-4 top-16 z-20 flex items-center gap-3 rounded-2xl border border-white/15 bg-black/75 px-4 py-2.5 text-white shadow-xl backdrop-blur-xl"
              >
                <span className="text-xs font-medium tabular-nums">
                  Stopped at {formatTimecode(resumePromptTime)}
                </span>
                <button
                  type="button"
                  onClick={handleResumeNow}
                  className="rounded-full bg-[#FF5A5F] px-3 py-1 text-xs font-semibold text-white transition-transform active:scale-95"
                >
                  Resume
                </button>
                <button
                  type="button"
                  onClick={() => setResumePromptTime(null)}
                  className="text-xs text-white/70 hover:text-white"
                >
                  Dismiss
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Error overlay */}
          {errorMsg && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-black/85 p-6 text-center backdrop-blur-md">
              <p className="max-w-md text-sm text-white/90">{errorMsg}</p>
              <button
                type="button"
                onClick={onOpenStreamModal}
                className="inline-flex items-center gap-2 rounded-full bg-[#FF5A5F] px-5 py-2.5 text-xs font-semibold text-white transition-transform active:scale-95"
              >
                <Link2 className="h-4 w-4" />
                Change Stream Link
              </button>
            </div>
          )}

          {/* Top glass bar inside player */}
          <AnimatePresence>
            {showControls && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-4 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-4 py-3.5 sm:px-5"
              >
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-semibold text-white">
                    {title} · Ep {episode}
                  </p>
                  <p className="truncate text-[11px] text-white/70">
                    {source.label} · {kind.toUpperCase()} · {audio.toUpperCase()}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <div className="flex items-center rounded-full bg-white/15 p-0.5 backdrop-blur-md">
                    {(['sub', 'dub'] as StreamAudio[]).map((track) => (
                      <button
                        key={track}
                        type="button"
                        onClick={() => onAudioChange(track)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase transition-colors ${
                          audio === track
                            ? 'bg-white text-black'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        {track}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={onOpenStreamModal}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-white/25"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Stream Link</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Center play pulse when paused */}
          <AnimatePresence>
            {!isPlaying && !isBuffering && !errorMsg && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                whileTap={{ scale: 0.92 }}
                onClick={togglePlay}
                aria-label="Play video"
                className="absolute left-1/2 top-1/2 z-10 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#FF5A5F]/95 text-white shadow-2xl shadow-[#FF5A5F]/40 backdrop-blur-md"
              >
                <Play className="ml-1 h-7 w-7" fill="currentColor" />
              </motion.button>
            )}
          </AnimatePresence>

          {/* Bottom glass control bar */}
          <AnimatePresence>
            {showControls && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.18 }}
                className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pb-3.5 pt-10 sm:px-5"
              >
                {/* Scrub bar */}
                <div className="relative mb-2.5 flex h-5 items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/25">
                    <div
                      className="h-full bg-white/35"
                      style={{ width: `${bufferedPct}%` }}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute left-0 h-1 rounded-full bg-[#FF5A5F]"
                    style={{ width: `${progressPct}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={duration || 1}
                    step={0.5}
                    value={Math.min(currentTime, duration || 1)}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      if (videoRef.current) videoRef.current.currentTime = next;
                      setCurrentTime(next);
                      wakeControls();
                    }}
                    aria-label="Seek timeline"
                    className="player-slider relative z-10 w-full"
                  />
                </div>

                {/* Controls row */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-white">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90"
                    >
                      {isPlaying ? (
                        <Pause className="h-4.5 w-4.5" fill="currentColor" />
                      ) : (
                        <Play className="ml-0.5 h-4.5 w-4.5" fill="currentColor" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => seekBy(-10)}
                      aria-label="Back 10 seconds"
                      className="hidden h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90 sm:flex"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => seekBy(10)}
                      aria-label="Forward 10 seconds"
                      className="hidden h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90 sm:flex"
                    >
                      <RotateCw className="h-4 w-4" />
                    </button>

                    {hasNextEpisode && (
                      <button
                        type="button"
                        onClick={onNextEpisode}
                        aria-label="Next episode"
                        className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90"
                      >
                        <SkipForward className="h-4 w-4" />
                      </button>
                    )}

                    {/* Volume */}
                    <div className="group/vol flex items-center gap-1">
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={isMuted ? 'Unmute' : 'Mute'}
                        className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90"
                      >
                        {isMuted || volume === 0 ? (
                          <VolumeX className="h-4 w-4" />
                        ) : (
                          <Volume2 className="h-4 w-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={isMuted ? 0 : volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setVolume(v);
                          setIsMuted(v === 0);
                          if (videoRef.current) {
                            videoRef.current.volume = v;
                            videoRef.current.muted = v === 0;
                          }
                        }}
                        aria-label="Volume"
                        className="player-slider hidden w-16 sm:block"
                      />
                    </div>

                    <span className="ml-1 font-mono text-xs text-white/85 tabular-nums">
                      {formatTimecode(currentTime)} / {formatTimecode(duration)}
                    </span>
                  </div>

                  <div className="relative flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => seekBy(85)}
                      className="hidden items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/25 sm:inline-flex"
                    >
                      <FastForward className="h-3 w-3" />
                      Skip Intro
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowSettings((prev) => !prev)}
                      aria-label="Playback settings"
                      className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90"
                    >
                      <Settings className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={onToggleTheater}
                      aria-label="Toggle theater mode"
                      className={`hidden h-9 items-center rounded-full px-2.5 text-[11px] font-medium transition-colors lg:flex ${
                        theaterMode ? 'bg-white/25 text-white' : 'text-white/80 hover:bg-white/15'
                      }`}
                    >
                      Theater
                    </button>

                    <button
                      type="button"
                      onClick={togglePiP}
                      aria-label="Picture in picture"
                      className="hidden h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90 sm:flex"
                    >
                      <PictureInPicture2 className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={toggleFullscreen}
                      aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                      className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90"
                    >
                      {isFullscreen ? (
                        <Minimize className="h-4 w-4" />
                      ) : (
                        <Maximize className="h-4 w-4" />
                      )}
                    </button>

                    {/* Settings glass popover */}
                    <AnimatePresence>
                      {showSettings && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 8, scale: 0.96 }}
                          className="absolute bottom-11 right-0 z-30 w-56 rounded-2xl border border-white/15 bg-[#12141c]/95 p-3.5 text-xs text-white shadow-2xl backdrop-blur-2xl"
                        >
                          <div className="mb-3">
                            <p className="mb-1.5 font-medium text-white/60">Speed</p>
                            <div className="grid grid-cols-5 gap-1">
                              {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => handleRateChange(r)}
                                  className={`rounded-lg py-1 font-mono text-[11px] transition-colors ${
                                    playbackRate === r
                                      ? 'bg-[#FF5A5F] text-white'
                                      : 'bg-white/10 text-white/80 hover:bg-white/20'
                                  }`}
                                >
                                  {r}x
                                </button>
                              ))}
                            </div>
                          </div>

                          {qualityLevels.length > 0 && (
                            <div className="mb-3">
                              <p className="mb-1.5 font-medium text-white/60">Quality</p>
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleQualityChange(-1)}
                                  className={`rounded-lg px-2 py-1 text-[11px] ${
                                    activeQuality === -1
                                      ? 'bg-[#FF5A5F] text-white'
                                      : 'bg-white/10 text-white/80 hover:bg-white/20'
                                  }`}
                                >
                                  Auto
                                </button>
                                {qualityLevels.map((lvl) => (
                                  <button
                                    key={lvl.index}
                                    type="button"
                                    onClick={() => handleQualityChange(lvl.index)}
                                    className={`rounded-lg px-2 py-1 text-[11px] tabular-nums ${
                                      activeQuality === lvl.index
                                        ? 'bg-[#FF5A5F] text-white'
                                        : 'bg-white/10 text-white/80 hover:bg-white/20'
                                    }`}
                                  >
                                    {lvl.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={onToggleAutoNext}
                            className="flex w-full items-center justify-between rounded-xl bg-white/10 px-3 py-2 text-[11px] font-medium hover:bg-white/15"
                          >
                            <span>Auto-next episode</span>
                            <span
                              className={autoNext ? 'text-[#FF7074]' : 'text-white/50'}
                            >
                              {autoNext ? 'On' : 'Off'}
                            </span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}

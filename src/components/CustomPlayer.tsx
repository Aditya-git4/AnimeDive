import { useCallback, useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Captions,
  FastForward,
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
import type { CustomStreamSource, SiteMode, StreamAudio, StreamServerId } from '../types/anime';
import { formatTimecode } from '../services/storage';
import { STREAM_SERVERS } from '../services/streamApi';

interface CustomPlayerProps {
  title: string;
  episode: number;
  poster?: string | null;
  source: CustomStreamSource;
  initialTime?: number;
  audio: StreamAudio;
  subtitles?: { url: string; label: string; default?: boolean }[];
  intro?: { start: number; end: number } | null;
  subAvailable?: boolean;
  dubAvailable?: boolean;
  siteMode?: SiteMode;
  theaterMode: boolean;
  autoNext: boolean;
  hasNextEpisode: boolean;
  serverSwitching?: boolean;
  onAudioChange: (audio: StreamAudio) => void;
  onServerChange?: (server: StreamServerId) => void;
  onSwitchToFasterServer?: () => void;
  onToggleTheater: () => void;
  onToggleAutoNext: () => void;
  onNextEpisode: () => void;
  onProgress: (currentTime: number, duration: number) => void;
}

function detectStreamKind(url: string, declared: CustomStreamSource['type']): 'hls' | 'mp4' | 'embed' {
  if (declared === 'hls' || declared === 'mp4' || declared === 'embed') return declared;
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8')) return 'hls';
  if (/\.(mp4|webm|ogg|mov)(\?|$)/.test(lower)) return 'mp4';
  return 'embed';
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function getNativeFullscreenElement(): Element | null {
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

async function tryEnterNativeFullscreen(el: HTMLElement): Promise<boolean> {
  const request =
    el.requestFullscreen?.bind(el) ??
    (el as FullscreenElement).webkitRequestFullscreen?.bind(el);
  if (!request) return false;

  let timer: number | undefined;
  try {
    await Promise.race([
      Promise.resolve(request()),
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, 450);
      }),
    ]);
  } catch {
    return false;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
  return getNativeFullscreenElement() === el;
}

export function CustomPlayer({
  title,
  episode,
  poster,
  source,
  initialTime = 0,
  audio,
  subtitles = [],
  intro = null,
  subAvailable = true,
  dubAvailable = true,
  siteMode = 'en',
  theaterMode,
  autoNext,
  hasNextEpisode,
  serverSwitching = false,
  onAudioChange,
  onServerChange,
  onSwitchToFasterServer,
  onToggleTheater,
  onToggleAutoNext,
  onNextEpisode,
  onProgress,
}: CustomPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<number>(0);
  // Tracks in-place stream swaps (server switches) so playback can resume at the
  // same spot instead of resetting the timeline.
  const previousStreamRef = useRef<{ episode: number; url: string } | null>(null);
  const pendingResumeRef = useRef<{ time: number; play: boolean } | null>(null);
  const [containerHeight, setContainerHeight] = useState(0);

  const kind = detectStreamKind(source.url, source.type);
  const isHindi = siteMode === 'hi';
  const selectedServer: StreamServerId = source.server?.requested ?? 'auto';

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [bufferSlow, setBufferSlow] = useState(false);
  const [hasSwitchedServer, setHasSwitchedServer] = useState(false);
  const prevServerRef = useRef(selectedServer);
  const prevEpisodeRef = useRef(episode);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [qualityLevels, setQualityLevels] = useState<{ index: number; label: string }[]>([]);
  const [activeQuality, setActiveQuality] = useState(-1); // -1 Auto
  const [activeSubtitle, setActiveSubtitle] = useState(-1); // -1 Off by default
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [seekFeedback, setSeekFeedback] = useState<{ dir: 'back' | 'fwd'; key: number } | null>(null);
  const [resumePromptTime, setResumePromptTime] = useState<number | null>(
    initialTime > 12 ? initialTime : null
  );
  const [retryNonce, setRetryNonce] = useState(0);
  const hlsMediaRecoveredRef = useRef(false);
  const hlsNetworkRetriedRef = useRef(false);

  // Measure the player so the settings popover can scroll inside small/phone players.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setContainerHeight(el.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Reset per-playback state when the stream or episode actually changes.
  // `initialTime` comes from watch history and updates every few seconds while
  // playing; depending on it here would reset the timeline back to 0:00.
  useEffect(() => {
    const previous = previousStreamRef.current;
    previousStreamRef.current = { episode, url: source.url };
    // Same episode but a different stream (server switch): keep the timeline and
    // remember where to continue once the new stream is ready.
    if (previous && previous.episode === episode) {
      const video = videoRef.current;
      const resumeTime =
        video && Number.isFinite(video.currentTime) && video.currentTime > 0
          ? video.currentTime
          : currentTime;
      const wasPlaying = video ? !video.paused && !video.ended : isPlaying;
      pendingResumeRef.current = resumeTime > 1 ? { time: resumeTime, play: wasPlaying } : null;
      // If autoplay is blocked after the switch, reflect the real paused state in the UI.
      if (!wasPlaying) setIsPlaying(false);
      setErrorMsg(null);
      return;
    }
    pendingResumeRef.current = null;
    setResumePromptTime(initialTime > 12 ? initialTime : null);
    setErrorMsg(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIsPlaying(false);
    setActiveSubtitle(-1);
    setBufferSlow(false);
    lastSavedRef.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.url, episode, source.server?.requested]);

  // Seek the freshly attached stream back to where the previous server left off.
  const applyPendingResume = useCallback(() => {
    const video = videoRef.current;
    const pending = pendingResumeRef.current;
    if (!video || !pending) return;
    if (video.readyState < 1 || !Number.isFinite(video.duration) || video.duration <= 0) return;
    pendingResumeRef.current = null;
    const target = Math.min(pending.time, Math.max(0, video.duration - 0.5));
    if (target > 0) {
      try {
        video.currentTime = target;
      } catch {
        // ignore seek failures while the new stream is still opening
      }
    }
    setCurrentTime(target);
    lastSavedRef.current = target;
    if (pending.play) {
      video.play().catch(() => {
        // Autoplay was blocked after the switch; keep the resumed position and show controls.
        setIsPlaying(false);
        setShowControls(true);
      });
    }
  }, []);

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
    hlsMediaRecoveredRef.current = false;
    hlsNetworkRetriedRef.current = false;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let cancelled = false;
    if (kind === 'hls') {
      void import('hls.js').then(({ default: HlsLib }) => {
        if (cancelled) return;
        if (HlsLib.isSupported()) {
          const hls = new HlsLib({
            enableWorker: true,
            lowLatencyMode: false,
            startLevel: 0,
            capLevelToPlayerSize: true,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 30,
            manifestLoadingTimeOut: 20000,
            manifestLoadingMaxRetry: 2,
            fragLoadingTimeOut: 25000,
            fragLoadingMaxRetry: 4,
            fragLoadingRetryDelay: 1000,
          });
          hlsRef.current = hls;
          hls.loadSource(source.url);
          hls.attachMedia(video);
          hls.on(HlsLib.Events.MANIFEST_PARSED, (_e, data) => {
            setIsBuffering(false);
            const levels = data.levels.map((lvl, idx) => ({
              index: idx,
              label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
            }));
            setQualityLevels(levels);
          });
          hls.on(HlsLib.Events.ERROR, (_e, data) => {
            if (!data.fatal) return;
            // Transient network hiccup: try reloading the stream once before surfacing an error.
            if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR && !hlsNetworkRetriedRef.current) {
              hlsNetworkRetriedRef.current = true;
              try {
                hls.startLoad();
                return;
              } catch {
                // fall through to the error state
              }
            }
            if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR && !hlsMediaRecoveredRef.current) {
              hlsMediaRecoveredRef.current = true;
              try {
                hls.recoverMediaError();
                return;
              } catch {
                // fall through to the error state
              }
            }
            setIsBuffering(false);
            setErrorMsg('Unable to load playback right now. Please try again in a moment.');
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = source.url;
        } else {
          setErrorMsg('HLS playback is not supported in this browser.');
        }
      });
    } else {
      video.src = source.url;
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [source.url, kind, retryNonce, source.server?.requested]);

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

  // Track whether the user switched servers during the current episode
  useEffect(() => {
    if (prevEpisodeRef.current !== episode) {
      prevEpisodeRef.current = episode;
      prevServerRef.current = selectedServer;
      setHasSwitchedServer(false);
      return;
    }
    if (prevServerRef.current !== selectedServer) {
      prevServerRef.current = selectedServer;
      setHasSwitchedServer(true);
    }
  }, [episode, selectedServer]);

  // Show a helpful server-switch or VPN hint when buffering persists
  useEffect(() => {
    if (!isBuffering || errorMsg) {
      setBufferSlow(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setBufferSlow(true);
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [isBuffering, errorMsg, source.url, selectedServer]);

  // Keep native HTML5 textTracks synced with user subtitle choice (default Off)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = i === activeSubtitle ? 'showing' : 'disabled';
    }
  }, [activeSubtitle, subtitles, source.url]);

  // Listen to native fullscreen changes (including vendor-prefixed Safari events)
  useEffect(() => {
    const onFsChange = () => {
      const nativeActive = getNativeFullscreenElement() === containerRef.current;
      setIsFullscreen(nativeActive);
      if (getNativeFullscreenElement()) {
        setIsPseudoFullscreen(false);
      } else {
        try {
          screen.orientation?.unlock?.();
        } catch {
          // ignore browsers that do not support orientation unlock
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Lock page scrolling while the fallback fullscreen overlay is active
  useEffect(() => {
    if (!isPseudoFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isPseudoFullscreen]);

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

  const skipIntro = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (intro && intro.end > 0) {
      video.currentTime = intro.end;
      setCurrentTime(intro.end);
      wakeControls();
    } else {
      seekBy(85);
    }
  }, [intro, seekBy, wakeControls]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const next = !isMuted;
    video.muted = next;
    setIsMuted(next);
  }, [isMuted]);

  const exitNativeFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    try {
      if (doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;

    const unlockOrientation = () => {
      try {
        screen.orientation?.unlock?.();
      } catch {
        // ignore unsupported browsers
      }
    };

    const lockLandscape = () => {
      try {
        const orientation = screen.orientation as ScreenOrientation & {
          lock?: (mode: 'landscape') => Promise<void>;
        };
        void orientation?.lock?.('landscape')?.catch(() => {
          // ignore rejection on desktop / iOS Safari
        });
      } catch {
        // ignore unsupported browsers
      }
    };

    if (isPseudoFullscreen) {
      setIsPseudoFullscreen(false);
      unlockOrientation();
      return;
    }
    if (getNativeFullscreenElement()) {
      await exitNativeFullscreen();
      unlockOrientation();
      return;
    }

    // Try the native Fullscreen API first, then fall back to a fixed in-app
    // fullscreen overlay for browsers/webviews that deny or lack it.
    if (await tryEnterNativeFullscreen(el)) {
      setIsFullscreen(true);
      setIsPseudoFullscreen(false);
      lockLandscape();
      return;
    }
    setIsPseudoFullscreen(true);
    lockLandscape();
  }, [exitNativeFullscreen, isPseudoFullscreen]);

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
      if (e.key === 'Escape' && isPseudoFullscreen) {
        e.preventDefault();
        setIsPseudoFullscreen(false);
        return;
      }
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
  }, [kind, isPseudoFullscreen, togglePlay, seekBy, toggleFullscreen, toggleMute]);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    // While switching to another server, ignore the temporary 0:00 from the new
    // media element until applyPendingResume has moved it back into place.
    if (pendingResumeRef.current) return;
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
  const showSkipIntro = !intro || (currentTime >= intro.start - 1 && currentTime < intro.end - 2);
  const fullscreenActive = isFullscreen || isPseudoFullscreen;

  return (
    <div
      ref={containerRef}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') wakeControls();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse' && isPlaying && !showSettings) setShowControls(false);
      }}
      className={`player-shell group w-full select-none overflow-hidden bg-black ${
        fullscreenActive
          ? 'fixed inset-0 z-[100] h-[100dvh] w-screen rounded-none'
          : `relative rounded-3xl shadow-2xl shadow-black/40 ring-1 ring-white/10 ${
              theaterMode ? 'aspect-[21/9] max-h-[76vh]' : 'aspect-video'
            }`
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
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-forms"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent p-4">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-white">
                {title} · Episode {episode}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            poster={poster || undefined}
            playsInline
            preload="metadata"
            onClick={() => {
              setShowControls((prev) => {
                const next = !prev;
                if (next) {
                  wakeControls();
                } else {
                  if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
                  setShowSettings(false);
                }
                return next;
              });
            }}
            onDoubleClick={(e) => {
              setShowSettings(false);
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / rect.width;
              if (ratio < 0.3) {
                seekBy(-10);
              } else if (ratio > 0.7) {
                seekBy(10);
              } else {
                togglePlay();
                wakeControls();
              }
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
                videoRef.current.muted = isMuted;
                videoRef.current.playbackRate = playbackRate;
                applyPendingResume();
              }
            }}
            onDurationChange={() => {
              const nextDuration = videoRef.current?.duration;
              if (typeof nextDuration === 'number' && Number.isFinite(nextDuration) && nextDuration > 0) {
                setDuration(nextDuration);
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
              setErrorMsg('Unable to play this video right now. Please try again.');
            }}
            className="h-full w-full cursor-pointer object-contain"
          >
            {subtitles.map((track, idx) => (
              <track
                key={`${track.url}-${idx}`}
                kind="subtitles"
                label={track.label}
                src={track.url}
              />
            ))}
          </video>

          {/* Buffering Spinner + Smart Server / VPN Hint */}
          <AnimatePresence>
            {isBuffering && !errorMsg && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/25 p-4 backdrop-blur-[1px]"
              >
                <div className="h-11 w-11 animate-spin rounded-full border-2 border-white/25 border-t-[#FF5A5F]" />

                <AnimatePresence>
                  {bufferSlow && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.96 }}
                      className="pointer-events-auto flex max-w-sm flex-col items-center gap-2 rounded-2xl border border-white/15 bg-black/75 px-4 py-3 text-center text-white shadow-xl backdrop-blur-md"
                    >
                      <p className="text-xs font-medium leading-snug text-white/95">
                        {isHindi
                          ? onSwitchToFasterServer
                            ? 'Buffering slowly — switch to faster server.'
                            : 'Buffering slowly — please wait a moment.'
                          : hasSwitchedServer
                          ? 'Still buffering — try changing VPN, your ISP is blocking our server.'
                          : 'Buffering slowly — try a different server.'}
                      </p>
                      {isHindi && onSwitchToFasterServer && (
                        <button
                          type="button"
                          onClick={onSwitchToFasterServer}
                          className="rounded-full bg-[#FF5A5F] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-transform hover:bg-[#FF7074] active:scale-95"
                        >
                          Switch to Faster Server
                        </button>
                      )}
                      {!isHindi && onServerChange && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          {STREAM_SERVERS.filter((option) => option.id !== 'auto').map((option) => {
                            const selected = selectedServer === option.id;
                            return (
                              <button
                                key={option.id}
                                type="button"
                                disabled={selected || serverSwitching}
                                onClick={() => {
                                  setHasSwitchedServer(true);
                                  onServerChange(option.id);
                                }}
                                className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition-colors active:scale-95 ${
                                  selected
                                    ? 'bg-[#FF5A5F] text-white'
                                    : 'bg-white/12 text-white/85 hover:bg-white/25'
                                }`}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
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
                className="absolute inset-x-3 bottom-14 z-20 flex items-center justify-between gap-2 rounded-2xl border border-white/15 bg-black/80 px-3.5 py-2 text-white shadow-xl backdrop-blur-xl sm:inset-x-auto sm:bottom-auto sm:left-4 sm:top-16 sm:justify-start sm:gap-3 sm:px-4 sm:py-2.5"
              >
                <span className="truncate text-xs font-medium tabular-nums">
                  Stopped at {formatTimecode(resumePromptTime)}
                </span>
                <div className="flex shrink-0 items-center gap-2">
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
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Error overlay */}
          {errorMsg && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-black/85 p-4 text-center backdrop-blur-md">
              <p className="max-w-md text-sm text-white/90">{errorMsg}</p>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#FF5A5F] px-4 py-2 text-xs font-semibold text-white transition-transform active:scale-95 hover:bg-[#FF7074]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Try again
              </button>
              {!isHindi && onServerChange && (
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-white/45">
                    Server
                  </span>
                  {STREAM_SERVERS.map((option) => {
                    const selected = selectedServer === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        disabled={selected || serverSwitching}
                        onClick={() => onServerChange(option.id)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors active:scale-95 ${
                          selected
                            ? 'bg-white text-black'
                            : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              )}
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
                className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-3 py-2.5 sm:gap-4 sm:px-5 sm:py-3.5"
              >
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-semibold text-white">
                    {title} · Ep {episode}
                  </p>
                  <p className="truncate text-[11px] text-white/70">
                    {source.label} · {kind.toUpperCase()}
                    {serverSwitching ? ' · switching server…' : ''}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isHindi ? (
                    <div className="flex items-center rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                      Hindi Dub
                    </div>
                  ) : (
                    <div className="flex items-center rounded-full bg-white/15 p-0.5 backdrop-blur-md">
                      {(['sub', 'dub'] as StreamAudio[]).map((track) => {
                        const unavailable = track === 'sub' ? !subAvailable : !dubAvailable;
                        return (
                          <button
                            key={track}
                            type="button"
                            disabled={unavailable}
                            title={
                              unavailable
                                ? `${track.toUpperCase()} is not available for this episode`
                                : undefined
                            }
                            onClick={() => {
                              if (!unavailable && audio !== track) onAudioChange(track);
                            }}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase transition-colors ${
                              unavailable
                                ? 'cursor-not-allowed text-white/30'
                                : audio === track
                                ? 'bg-white text-black'
                                : 'text-white/80 hover:text-white'
                            }`}
                          >
                            {track}
                          </button>
                        );
                      })}
                    </div>
                  )}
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
                className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-2.5 pt-8 sm:px-5 sm:pb-3.5 sm:pt-10"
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
                <div className="flex flex-nowrap items-center justify-between gap-1 text-white sm:gap-2">
                  <div className="flex min-w-0 items-center gap-1 sm:gap-2">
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
                        style={{
                          background: `linear-gradient(to right, ${
                            isHindi ? '#F08C2E' : '#FF5A5F'
                          } ${(isMuted ? 0 : volume) * 100}%, rgba(255,255,255,0.28) ${
                            (isMuted ? 0 : volume) * 100
                          }%)`,
                        }}
                        className="player-slider hidden w-20 sm:block"
                      />
                    </div>

                    <span className="ml-0.5 whitespace-nowrap font-mono text-[10px] text-white/85 tabular-nums sm:ml-1 sm:text-xs">
                      {formatTimecode(currentTime)}
                      <span className="hidden min-[400px]:inline"> / {formatTimecode(duration)}</span>
                    </span>
                  </div>

                  <div className="relative flex items-center gap-1">
                    {showSkipIntro && (
                      <button
                        type="button"
                        onClick={skipIntro}
                        className="hidden items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/25 sm:inline-flex"
                      >
                        <FastForward className="h-3 w-3" />
                        Skip Intro
                      </button>
                    )}

                    {subtitles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSubtitle((prev) => {
                            if (prev >= 0) return -1;
                            const preferred = subtitles.findIndex((t) => t.default);
                            return preferred >= 0 ? preferred : 0;
                          });
                        }}
                        aria-label={activeSubtitle >= 0 ? 'Turn subtitles off' : 'Turn subtitles on'}
                        title={
                          activeSubtitle >= 0
                            ? `Subtitles: ${subtitles[activeSubtitle]?.label || 'On'}`
                            : 'Subtitles: Off'
                        }
                        className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors active:scale-90 ${
                          activeSubtitle >= 0
                            ? 'bg-[#FF5A5F]/25 text-[#FF7074] ring-1 ring-[#FF5A5F]/60'
                            : 'text-white/80 hover:bg-white/15'
                        }`}
                      >
                        <Captions className="h-4 w-4" />
                      </button>
                    )}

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
                      aria-label={fullscreenActive ? 'Exit fullscreen' : 'Fullscreen'}
                      className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90"
                    >
                      {fullscreenActive ? (
                        <Minimize className="h-4 w-4" />
                      ) : (
                        <Maximize className="h-4 w-4" />
                      )}
                    </button>

                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      {/* Settings glass popover — anchored to the player so it can be height-limited and scroll */}
      <AnimatePresence>
        {showSettings && kind !== 'embed' && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            style={{
              maxHeight: containerHeight > 0 ? Math.max(140, containerHeight - 76) : undefined,
            }}
            className="no-scrollbar absolute bottom-[3.75rem] right-3 z-40 w-64 overflow-y-auto rounded-2xl border border-white/15 bg-[#12141c]/95 p-3.5 text-xs text-white shadow-2xl backdrop-blur-2xl sm:right-4"
          >
            {!isHindi && (
              <div className="mb-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="font-medium text-white/60">Server</p>
                  {serverSwitching && (
                    <span className="flex items-center gap-1 text-[10px] text-[#FF7074]">
                      <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border border-[#FF7074]/40 border-t-[#FF7074]" />
                      Switching
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {STREAM_SERVERS.map((option) => {
                    const selected = selectedServer === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        title={option.hint}
                        aria-pressed={selected}
                        disabled={!onServerChange}
                        onClick={() => {
                          if (!selected && onServerChange) onServerChange(option.id);
                        }}
                        className={`min-w-0 rounded-lg px-2 py-1.5 text-left transition-colors active:scale-95 ${
                          selected
                            ? 'bg-[#FF5A5F] text-white'
                            : 'bg-white/10 text-white/80 hover:bg-white/20'
                        }`}
                      >
                        <span className="block truncate text-[11px] font-medium">
                          {option.label}
                        </span>
                        <span
                          className={`block truncate text-[10px] ${
                            selected ? 'text-white/80' : 'text-white/45'
                          }`}
                        >
                          {selected && source.server && option.id === 'auto'
                            ? `Using ${source.server.label}`
                            : option.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-white/40">
                  Switch servers if playback buffers or stalls.
                </p>
              </div>
            )}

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

            {subtitles.length > 0 && (
              <div className="mb-3">
                <p className="mb-1.5 font-medium text-white/60">Subtitles</p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveSubtitle(-1)}
                    className={`rounded-lg px-2 py-1 text-[11px] ${
                      activeSubtitle === -1
                        ? 'bg-[#FF5A5F] text-white'
                        : 'bg-white/10 text-white/80 hover:bg-white/20'
                    }`}
                  >
                    Off
                  </button>
                  {subtitles.map((track, idx) => (
                    <button
                      key={`${track.url}-${idx}`}
                      type="button"
                      onClick={() => setActiveSubtitle(idx)}
                      className={`rounded-lg px-2 py-1 text-[11px] ${
                        activeSubtitle === idx
                          ? 'bg-[#FF5A5F] text-white'
                          : 'bg-white/10 text-white/80 hover:bg-white/20'
                      }`}
                    >
                      {track.label}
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
              <span className={autoNext ? 'text-[#FF7074]' : 'text-white/50'}>
                {autoNext ? 'On' : 'Off'}
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

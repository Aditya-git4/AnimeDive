import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link2, Trash2, X } from 'lucide-react';
import {
  DEMO_PREVIEW_STREAMS,
  type CustomStreamSource,
  type StreamAudio,
} from '../types/anime';

interface StreamSourceModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  episode: number;
  currentSource: CustomStreamSource | null;
  onSaveSource: (source: CustomStreamSource) => void;
  onClearSource: () => void;
}

export function StreamSourceModal({
  open,
  onClose,
  title,
  episode,
  currentSource,
  onSaveSource,
  onClearSource,
}: StreamSourceModalProps) {
  const [url, setUrl] = useState(currentSource?.url || '');
  const [type, setType] = useState<CustomStreamSource['type']>(currentSource?.type || 'auto');
  const [audio, setAudio] = useState<StreamAudio>(currentSource?.audio || 'sub');
  const [label, setLabel] = useState(currentSource?.label || 'Custom Stream');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUrl(currentSource?.url || '');
      setType(currentSource?.type || 'auto');
      setAudio(currentSource?.audio || 'sub');
      setLabel(currentSource?.label || 'Custom Stream');
      setValidationError(null);
    }
  }, [open, currentSource, episode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setValidationError('Paste a stream URL (.m3u8, .mp4, or embed link).');
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('protocol');
      }
    } catch {
      setValidationError('Enter a valid http:// or https:// stream URL.');
      return;
    }
    onSaveSource({
      url: trimmed,
      type,
      audio,
      label: label.trim() || 'Custom Stream',
      updatedAt: Date.now(),
    });
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, y: 36, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="glass-strong relative z-10 w-full max-w-lg rounded-t-3xl p-6 shadow-2xl sm:rounded-3xl"
            role="dialog"
            aria-modal="true"
            aria-label="Set Custom Stream Link"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#0E1117] dark:text-white">
                  Stream Link · Episode {episode}
                </h2>
                <p className="mt-0.5 text-xs text-[#525B70] dark:text-[#9AA3B5]">{title}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close stream link modal"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/[0.06] text-[#0E1117] active:scale-90 dark:bg-white/10 dark:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#0E1117] dark:text-white">
                  Streamable URL (.m3u8, .mp4, .webm, or embed page)
                </label>
                <input
                  type="url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setValidationError(null);
                  }}
                  placeholder="https://example.com/stream/episode-1.m3u8"
                  className="w-full rounded-xl border border-black/10 bg-white/75 px-3.5 py-2.5 text-sm text-[#0E1117] placeholder:text-[#525B70]/60 focus:border-[#FF5A5F] focus:outline-none dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:placeholder:text-[#9AA3B5]/60"
                />
                {validationError && (
                  <p className="mt-1.5 text-xs font-medium text-[#D93841] dark:text-[#FF7074]">
                    {validationError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#0E1117] dark:text-white">
                    Stream Format
                  </label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as CustomStreamSource['type'])}
                    className="w-full rounded-xl border border-black/10 bg-white/75 px-3 py-2.5 text-xs font-medium text-[#0E1117] focus:border-[#FF5A5F] focus:outline-none dark:border-white/10 dark:bg-[#1A1D27] dark:text-white"
                  >
                    <option value="auto">Auto-detect</option>
                    <option value="hls">HLS (.m3u8)</option>
                    <option value="mp4">Direct Video (.mp4)</option>
                    <option value="embed">Embed Iframe</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#0E1117] dark:text-white">
                    Audio Track
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/[0.05] p-1 dark:bg-white/[0.07]">
                    {(['sub', 'dub'] as StreamAudio[]).map((track) => (
                      <button
                        key={track}
                        type="button"
                        onClick={() => setAudio(track)}
                        className={`rounded-lg py-1.5 text-xs font-semibold uppercase transition-colors ${
                          audio === track
                            ? 'bg-white text-[#0E1117] shadow-sm dark:bg-[#252A38] dark:text-white'
                            : 'text-[#525B70] dark:text-[#9AA3B5]'
                        }`}
                      >
                        {track}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#0E1117] dark:text-white">
                  Source Label
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Server 1 · HD"
                  maxLength={32}
                  className="w-full rounded-xl border border-black/10 bg-white/75 px-3.5 py-2 text-xs text-[#0E1117] focus:border-[#FF5A5F] focus:outline-none dark:border-white/10 dark:bg-white/[0.06] dark:text-white"
                />
              </div>

              <div className="border-t border-black/[0.08] pt-4 dark:border-white/[0.09]">
                <p className="mb-2 text-xs font-medium text-[#525B70] dark:text-[#9AA3B5]">
                  Quick test streams
                </p>
                <div className="flex flex-wrap gap-2">
                  {DEMO_PREVIEW_STREAMS.map((demo) => (
                    <button
                      key={demo.url}
                      type="button"
                      onClick={() => {
                        setUrl(demo.url);
                        setType(demo.type);
                        setLabel(demo.label);
                        setValidationError(null);
                      }}
                      className="rounded-full bg-black/[0.05] px-3 py-1.5 text-[11px] font-medium text-[#0E1117] transition-colors hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-[#E2E6F0] dark:hover:bg-white/[0.14]"
                    >
                      {demo.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                {currentSource ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClearSource();
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#D93841] hover:bg-[#FF5A5F]/10 dark:text-[#FF7074]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Reset
                  </button>
                ) : (
                  <span />
                )}

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-full bg-[#FF5A5F] px-5 py-2.5 text-xs font-semibold text-white shadow-md shadow-[#FF5A5F]/25 transition-transform active:scale-95"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Save & Play Stream
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

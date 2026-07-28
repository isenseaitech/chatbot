import { VoiceState } from './useVoiceSession';

interface VoiceUIProps {
  state: VoiceState;
  /** Current mic input level (0..1) — drives the pulsing "listening" bubble. */
  inputLevel: number;
  /** Called when the user ends the session. */
  onStop: () => void;
  /** Optional live partial transcript / bot text if you want to show captions. */
  partialTranscript?: string;
  botText?: string;
}

/**
 * Full-screen overlay with an animated speaking bubble.
 *
 * Bubble states:
 *  - listening  → gradient orb that scales with the user's mic level
 *  - speaking   → steady gradient orb while the bot talks
 *  - thinking   → bouncing dots
 *  - idle       → dashed outline
 *
 * Styling uses Tailwind utility classes. If you don't use Tailwind, see the
 * README for a plain-CSS version.
 */
export function VoiceUI({ state, inputLevel, onStop, partialTranscript, botText }: VoiceUIProps) {
  // Ease the raw level so quiet speech still visibly moves the orb.
  const listeningScale = 1 + Math.min(1, Math.pow(inputLevel, 0.5)) * 0.6;

  return (
    <div className="fixed inset-0 z-[1000] flex flex-col items-center justify-center bg-white/80 backdrop-blur-xl px-6 py-10">
      <div className="flex w-full max-w-3xl flex-col items-center gap-8 rounded-3xl border border-gray-200 bg-white/60 p-10 shadow-2xl">
        <div className="relative h-48 w-48">
          {state === 'listening' && (
            <div
              className="absolute inset-0 rounded-full bg-gradient-to-br from-indigo-300 via-purple-300 to-pink-200 transition-transform duration-150 ease-out"
              style={{ transform: `scale(${listeningScale.toFixed(3)})` }}
            />
          )}
          {state === 'speaking' && (
            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-purple-300 to-gray-200 animate-pulse" />
          )}
          {state === 'thinking' && (
            <div className="absolute inset-0 flex items-center justify-center rounded-full bg-gradient-to-br from-slate-200 to-slate-100">
              <div className="flex items-center gap-2 text-2xl text-slate-500">
                <span className="animate-bounce" style={{ animationDelay: '0ms' }}>•</span>
                <span className="animate-bounce" style={{ animationDelay: '120ms' }}>•</span>
                <span className="animate-bounce" style={{ animationDelay: '240ms' }}>•</span>
              </div>
            </div>
          )}
          {state === 'idle' && (
            <div className="absolute inset-0 rounded-full border border-dashed border-gray-300" />
          )}
        </div>

        {/* Optional captions — remove if you want a pure orb. */}
        {(partialTranscript || botText) && (
          <div className="w-full max-w-xl text-center text-gray-600">
            {partialTranscript && <p className="italic text-gray-400">{partialTranscript}</p>}
            {botText && <p>{botText}</p>}
          </div>
        )}

        <button
          type="button"
          onClick={onStop}
          className="flex items-center gap-2 rounded-full border border-gray-300 px-5 py-3 text-gray-700 transition-colors hover:bg-gray-100"
        >
          <svg
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
          End Voice Session
        </button>
      </div>
    </div>
  );
}

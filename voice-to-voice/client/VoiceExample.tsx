// Minimal end-to-end example of how to wire the voice session into an app.
// Copy this pattern into your own component/page.

import { useVoiceSession } from './useVoiceSession';
import { VoiceUI } from './VoiceUI';

export function VoiceExample() {
  const voice = useVoiceSession({
    // Point this at your running relay server (server/index.js).
    serverUrl: 'ws://localhost:8787/voice',
    // Optional: override the assistant's behavior and voice at runtime.
    instructions: 'You are a friendly assistant. Keep answers short.',
    voice: 'verse',
  });

  return (
    <div>
      {!voice.isActive && (
        <button type="button" onClick={() => voice.start()}>
          Start talking
        </button>
      )}

      {voice.error && <p style={{ color: 'crimson' }}>{voice.error}</p>}

      {voice.isActive && (
        <VoiceUI
          state={voice.state}
          inputLevel={voice.inputLevel}
          onStop={voice.stop}
          partialTranscript={voice.partialTranscript}
          botText={voice.botText}
        />
      )}
    </div>
  );
}

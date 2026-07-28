# Voice-to-Voice (drop-in)

Real-time, barge-in voice conversation for a React app, powered by OpenAI's
Realtime API. The browser streams mic audio to a small Node relay, the relay
talks to OpenAI, and spoken audio + live transcripts stream back. Includes an
animated "speaking bubble" UI.

```
voice-to-voice/
├── client/                     # React + browser code (TypeScript)
│   ├── audioInput.ts           # mic capture → 16kHz PCM16 base64 chunks + VAD level
│   ├── audioOutput.ts          # gap-free PCM16 playback (24kHz) + level/state
│   ├── voiceSocket.ts          # WebSocket client for the relay
│   ├── useVoiceSession.ts      # the hook that ties it all together (start/stop/interrupt)
│   ├── VoiceUI.tsx             # full-screen overlay with the animated bubble
│   ├── VoiceExample.tsx        # minimal wiring example
│   └── index.ts                # barrel exports
└── server/                     # Node WebSocket relay to OpenAI Realtime
    ├── index.js
    ├── package.json
    └── .env.example
```

## How it works

```
🎤 mic ─▶ audioInput ─▶ voiceSocket ─▶  [ relay server ]  ─▶ OpenAI Realtime
                                              │
🔊 speaker ◀ audioOutput ◀ voiceSocket ◀──────┘  (audio + transcripts stream back)
```

Turn-taking is handled **client-side** by default: the hook watches the mic
level, marks speech when it crosses a threshold, and commits the utterance after
~900 ms of silence. If the user speaks while the bot is talking, the bot is cut
off (barge-in).

## Setup

### 1. Server

```bash
cd voice-to-voice/server
npm install
cp .env.example .env      # then put your OPENAI_API_KEY in .env
npm start                 # listens on ws://localhost:8787/voice
```

### 2. Client

The client code is plain React + TypeScript. Copy `voice-to-voice/client` into
your project's `src` (e.g. `src/voice/`) and import from it:

```tsx
import { useVoiceSession, VoiceUI } from './voice';

function Talk() {
  const voice = useVoiceSession({
    serverUrl: 'ws://localhost:8787/voice',
    instructions: 'You are a friendly assistant. Keep answers short.',
    voice: 'verse',
  });

  return (
    <>
      {!voice.isActive && <button onClick={() => voice.start()}>Start talking</button>}
      {voice.isActive && (
        <VoiceUI
          state={voice.state}
          inputLevel={voice.inputLevel}
          onStop={voice.stop}
          partialTranscript={voice.partialTranscript}
          botText={voice.botText}
        />
      )}
    </>
  );
}
```

See `client/VoiceExample.tsx` for the same thing as a ready component.

## Requirements

- **Client:** React 18+, TypeScript. The browser needs microphone permission and
  a secure context (`https://` or `localhost`).
- **UI:** `VoiceUI.tsx` uses **Tailwind CSS** utility classes. If you don't use
  Tailwind, either add it, or replace the `className`s with your own styles —
  the only value the component needs from the hook is `state` and `inputLevel`.
- **Server:** Node 18+ (uses ESM + built-in `fetch`/`WebSocket` upstream via the
  `ws` package). Dependencies: `ws`, `dotenv`.

## The hook API

`useVoiceSession({ serverUrl, instructions?, voice? })` returns:

| field               | type                     | meaning                                        |
|---------------------|--------------------------|------------------------------------------------|
| `state`             | `idle\|listening\|thinking\|speaking` | current session state             |
| `isActive`          | `boolean`                | whether a session is running                   |
| `inputLevel`        | `number` (0..1)          | live mic level — drives the bubble animation   |
| `outputLevel`       | `number` (0..1)          | live bot-audio level                           |
| `partialTranscript` | `string`                 | live (in-progress) transcript of the user      |
| `transcript`        | `string`                 | finalized user transcript (accumulated)        |
| `botText`           | `string`                 | streaming text of the bot's current reply      |
| `error`             | `string \| null`         | last error, if any                             |
| `start()`           | `() => Promise<void>`    | request mic + connect + begin listening        |
| `stop()`            | `() => void`             | end the session and release the mic            |
| `interrupt()`       | `() => void`             | cut off the bot mid-reply                      |

`instructions` and `voice` are applied live — change them between renders and the
running session updates.

## Configuration

All model/voice/prompt/turn-detection settings live in `server/.env`
(see `.env.example`). To use OpenAI's server-side VAD instead of the client-side
detector, set `VOICE_TURN_DETECTION=server_vad`.

## Notes

- Audio formats are fixed to what the Realtime API expects: **16 kHz** PCM16 in,
  **24 kHz** PCM16 out. Don't change these unless you also change the resamplers.
- The relay never exposes your OpenAI key to the browser — keep it server-side.
- For production, run the relay behind `wss://` and point `serverUrl` at it.

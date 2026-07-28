import 'dotenv/config';
import http from 'http';
import { WebSocketServer } from 'ws';
import { GoogleGenAI, Modality } from '@google/genai';

// Gemini Live relay. Speaks the SAME client protocol as the OpenAI relay
// (index.js) — the browser is provider-agnostic — but proxies to Google's
// Gemini Live API instead of OpenAI Realtime. The API key stays on the server.

const PORT = Number.parseInt(process.env.VOICE_SERVER_PORT ?? '8787', 10);
const LIVE_MODEL = (process.env.GEMINI_LIVE_MODEL ?? 'gemini-2.5-flash-native-audio-latest').trim()
  || 'gemini-2.5-flash-native-audio-latest';
const OUTPUT_VOICE = (process.env.GEMINI_VOICE ?? 'Aoede').trim() || 'Aoede';
const BASE_SYSTEM_PROMPT = process.env.VOICE_SYSTEM_PROMPT
  ?? 'You are the UBL Helpdesk Chatbot, a helpful, friendly HR helpdesk voice agent for United Bank Limited employees. You answer questions about HR policies, employee benefits, and leave. Keep responses short and conversational.';
const LANGUAGE_DIRECTIVE = (process.env.VOICE_LANGUAGE_DIRECTIVE
  ?? 'Respond in the language the user speaks.').trim()
  || 'Respond in the language the user speaks.';
const SYSTEM_PROMPT = `${BASE_SYSTEM_PROMPT}\n\n${LANGUAGE_DIRECTIVE}`.trim();
const INPUT_SAMPLE_RATE = 16000;
const DEBUG_LOGS = (process.env.VOICE_DEBUG_LOGS ?? 'true').toLowerCase() !== 'false';

const log = (...args) => {
  if (DEBUG_LOGS) {
    console.log('[GeminiVoice]', ...args);
  }
};

function pcm16PeakLevel(base64Audio, sampleSize = 32768) {
  if (!base64Audio) return 0;
  const buffer = Buffer.from(base64Audio, 'base64');
  if (!buffer.length) return 0;

  let peak = 0;
  const limit = buffer.length - (buffer.length % 2);
  for (let i = 0; i < limit; i += 2) {
    const value = buffer.readInt16LE(i) / sampleSize;
    const abs = Math.abs(value);
    if (abs > peak) {
      peak = abs;
    }
  }
  return peak;
}

function createGenAI() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required to start the voice server');
  }
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

async function wireConnection(clientSocket) {
  const ai = createGenAI();
  const send = payload => {
    if (clientSocket.readyState === clientSocket.OPEN) {
      clientSocket.send(JSON.stringify(payload));
    }
  };

  let session = null;
  let closedByClient = false;

  // Gemini streams input/output transcription incrementally; accumulate until
  // the turn completes so the client gets clean partial/final text.
  let inputTranscript = '';

  const handleServerMessage = message => {
    if (message.setupComplete) {
      log('Gemini setup complete');
      send({ type: 'upstream-ready' });
      return;
    }

    const content = message.serverContent;
    if (!content) return;

    // The user's own words (input transcription).
    if (content.inputTranscription?.text) {
      inputTranscript += content.inputTranscription.text;
      send({ type: 'transcript-partial', text: inputTranscript });
    }

    // The assistant's spoken words as text (output transcription).
    if (content.outputTranscription?.text) {
      send({ type: 'bot-text-delta', text: content.outputTranscription.text });
    }

    // Streamed assistant audio (base64 PCM16 @ 24 kHz).
    const parts = content.modelTurn?.parts ?? [];
    for (const part of parts) {
      const audio = part.inlineData?.data;
      if (audio) {
        const peak = pcm16PeakLevel(audio);
        send({ type: 'bot-audio-chunk', audio, peak });
      }
    }

    if (content.interrupted) {
      // Gemini detected the user genuinely talking over the model. Tell the
      // browser to stop playback — this is the authoritative barge-in signal
      // (the client no longer guesses from mic level, which false-fires on noise).
      log('Model interrupted by user');
      send({ type: 'bot-interrupted' });
    }

    if (content.turnComplete) {
      if (inputTranscript.trim()) {
        send({ type: 'transcript-final', text: inputTranscript.trim() });
      }
      inputTranscript = '';
      send({ type: 'bot-response-complete' });
    }
  };

  try {
    session = await ai.live.connect({
      model: LIVE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: SYSTEM_PROMPT,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: OUTPUT_VOICE } },
        },
        // Turns are controlled by the CLIENT's VAD (activityStart/activityEnd),
        // not Gemini's. With a continuous, possibly noisy mic stream, Gemini's
        // own VAD never sees a clean end-of-turn and would never reply — leaving
        // the UI stuck "thinking". Client-driven turns keep the two in sync.
        realtimeInputConfig: {
          automaticActivityDetection: { disabled: true },
        },
      },
      callbacks: {
        onopen: () => log('Gemini socket open'),
        onmessage: handleServerMessage,
        onerror: e => {
          log('Gemini error', e?.message ?? e);
          send({ type: 'upstream-error', error: e?.message ?? 'Gemini live error' });
        },
        onclose: e => {
          log('Gemini socket closed', e?.reason ?? '');
          if (!closedByClient) {
            send({ type: 'upstream-closed' });
            if (clientSocket.readyState === clientSocket.OPEN) {
              clientSocket.close(1011, 'Upstream closed');
            }
          }
        },
      },
    });
    log('Connected to Gemini Live model', LIVE_MODEL);
  } catch (error) {
    log('Failed to connect to Gemini', error);
    send({ type: 'upstream-error', error: error instanceof Error ? error.message : 'Gemini connect failed' });
    if (clientSocket.readyState === clientSocket.OPEN) {
      clientSocket.close(1011, 'Upstream connect failed');
    }
    return;
  }

  // Manual turn control: the client brackets each utterance with audio-start /
  // audio-stop. We only forward mic audio to Gemini while a turn is active, so
  // between-turn background noise is dropped instead of confusing the model.
  let userActive = false;

  const startActivity = () => {
    if (userActive) return;
    userActive = true;
    session.sendRealtimeInput({ activityStart: {} });
  };
  const endActivity = () => {
    if (!userActive) return;
    userActive = false;
    session.sendRealtimeInput({ activityEnd: {} });
  };

  clientSocket.on('message', (data, isBinary) => {
    if (!session) return;

    // Raw binary mic frames (some clients stream binary instead of JSON).
    if (isBinary) {
      if (!userActive) return;
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      session.sendRealtimeInput({
        audio: { data: buffer.toString('base64'), mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}` },
      });
      return;
    }

    const text = typeof data === 'string' ? data : data.toString('utf-8');
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      log('Invalid JSON from client');
      return;
    }

    switch (parsed.type) {
      case 'client-ready':
        inputTranscript = '';
        userActive = false;
        break;
      case 'audio-start':
        startActivity();
        break;
      case 'audio-chunk': {
        // Only meaningful inside an active turn; ignore stray noise otherwise.
        if (!userActive) break;
        const audio = typeof parsed.audio === 'string' ? parsed.audio : '';
        if (audio) {
          session.sendRealtimeInput({
            audio: { data: audio, mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}` },
          });
        }
        break;
      }
      case 'audio-stop':
        endActivity();
        break;
      case 'interrupt':
      case 'session-update':
        break;
      case 'prompt':
        if (parsed.text) {
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: String(parsed.text) }] }],
            turnComplete: true,
          });
        }
        break;
      default:
        break;
    }
  });

  clientSocket.on('close', () => {
    log('Client socket closed');
    closedByClient = true;
    try {
      session?.close();
    } catch {
      /* noop */
    }
  });
}

const httpServer = http.createServer();
const wsServer = new WebSocketServer({ server: httpServer, path: '/voice' });

wsServer.on('connection', (socket, request) => {
  console.log('Voice client connected', request.socket.remoteAddress);
  wireConnection(socket).catch(error => {
    console.error('Unable to wire Gemini connection', error);
    if (socket.readyState === socket.OPEN) {
      socket.close(1011, 'Server error');
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Gemini voice server listening on ws://localhost:${PORT}/voice`);
});

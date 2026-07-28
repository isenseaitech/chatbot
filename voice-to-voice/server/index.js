import 'dotenv/config';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number.parseInt(process.env.VOICE_SERVER_PORT ?? '8787', 10);
const REALTIME_MODEL = (process.env.OPENAI_REALTIME_MODEL ?? 'gpt-realtime').trim() || 'gpt-realtime';
const OPENAI_REALTIME_URL = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(REALTIME_MODEL)}`;
const BASE_SYSTEM_PROMPT = process.env.VOICE_SYSTEM_PROMPT
  ?? 'You are a helpful, friendly voice assistant. Keep responses short and conversational. Speak in a warm, engaging, and enthusiastic tone.';
const LANGUAGE_DIRECTIVE = (process.env.VOICE_LANGUAGE_DIRECTIVE
  ?? 'Transcribe and respond in the language the user speaks.').trim()
  || 'Transcribe and respond in the language the user speaks.';
const SYSTEM_PROMPT = `${BASE_SYSTEM_PROMPT}\n\n${LANGUAGE_DIRECTIVE}`.trim();
const DEBUG_LOGS = (process.env.VOICE_DEBUG_LOGS ?? 'true').toLowerCase() !== 'false';
const DEFAULT_LANGUAGE = (process.env.VOICE_LANGUAGE ?? 'en').trim() || 'en';
const DEFAULT_INPUT_LANGUAGE = (process.env.VOICE_INPUT_LANGUAGE ?? DEFAULT_LANGUAGE).trim() || DEFAULT_LANGUAGE;
const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const MIN_COMMIT_DURATION_MS = Math.max(Number.parseInt(process.env.VOICE_MIN_COMMIT_MS ?? '120', 10) || 120, 100);
const MIN_COMMIT_AUDIO_BYTES = Math.ceil((INPUT_SAMPLE_RATE * MIN_COMMIT_DURATION_MS) / 1000) * 2;
const RESPONSE_INSTRUCTIONS = (process.env.VOICE_RESPONSE_DIRECTIVE ?? LANGUAGE_DIRECTIVE).trim() || LANGUAGE_DIRECTIVE;
const RESPONSE_PROMPT = `${SYSTEM_PROMPT}\n\n${RESPONSE_INSTRUCTIONS}`.trim();
const TRANSCRIBE_MODEL = (process.env.VOICE_TRANSCRIBE_MODEL ?? 'gpt-4o-mini-transcribe').trim() || 'gpt-4o-mini-transcribe';
const OUTPUT_VOICE = (process.env.VOICE_OUTPUT_VOICE ?? 'verse').trim() || 'verse';
const TURN_DETECTION_MODE = (process.env.VOICE_TURN_DETECTION ?? 'client').trim().toLowerCase();
const TURN_DETECTION_THRESHOLD = Number.parseFloat(process.env.VOICE_TURN_THRESHOLD ?? '0.5');

const turnDetectionConfig = (() => {
  if (TURN_DETECTION_MODE === 'server_vad') {
    const threshold = Number.isFinite(TURN_DETECTION_THRESHOLD) ? TURN_DETECTION_THRESHOLD : 0.5;
    return { type: 'server_vad', threshold };
  }
  return null;
})();

const log = (...args) => {
  if (DEBUG_LOGS) {
    console.log('[VoiceServer]', ...args);
  }
};

function createUpstreamConnection() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is required to start the voice server');
  }

  // GA Realtime API: no `OpenAI-Beta: realtime=v1` header. That Beta shape was
  // retired by OpenAI ("beta_api_shape_disabled" — use /v1/realtime GA instead).
  return new WebSocket(OPENAI_REALTIME_URL, {
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
  });
}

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

function extractTextFromContent(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(item => extractTextFromContent(item)).join('');
  }
  if (typeof content === 'object') {
    if (typeof content.text === 'string') return content.text;
    if (Array.isArray(content.content)) return extractTextFromContent(content.content);
  }
  return '';
}

function extractTextDelta(payload) {
  if (!payload) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload.text === 'string') return payload.text;
  if (payload.delta) return extractTextDelta(payload.delta);
  if (Array.isArray(payload.content)) return extractTextFromContent(payload.content);
  if (Array.isArray(payload.output)) return payload.output.map(o => extractTextFromContent(o.content)).join('');
  if (typeof payload.response === 'object' && Array.isArray(payload.response.output)) {
    return payload.response.output.map(o => extractTextFromContent(o.content)).join('');
  }
  if (typeof payload.transcript === 'string') return payload.transcript;
  return '';
}

function extractAudioDelta(payload) {
  if (!payload) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload.audio === 'string') return payload.audio;
  if (payload.delta) return extractAudioDelta(payload.delta);
  return '';
}

function sendSessionUpdate(ws) {
  // GA Realtime session shape: `type: 'realtime'`, `output_modalities`, and all
  // audio config nested under `audio.input` / `audio.output`. Requesting
  // ['audio'] yields both spoken audio and its streamed transcript.
  const payload = {
    type: 'session.update',
    session: {
      type: 'realtime',
      instructions: SYSTEM_PROMPT,
      output_modalities: ['audio'],
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: INPUT_SAMPLE_RATE },
          transcription: {
            model: TRANSCRIBE_MODEL,
            language: DEFAULT_INPUT_LANGUAGE,
            prompt: LANGUAGE_DIRECTIVE,
          },
          turn_detection: turnDetectionConfig,
        },
        output: {
          format: { type: 'audio/pcm', rate: OUTPUT_SAMPLE_RATE },
          voice: OUTPUT_VOICE,
        },
      },
    },
  };
  log('Sending session.update with prompt length', SYSTEM_PROMPT.length);
  log('Language directive:', LANGUAGE_DIRECTIVE);
  ws.send(JSON.stringify(payload));
}

// Convert a flat client session patch ({ instructions?, voice? }) into the GA
// nested session shape before relaying it upstream.
function toGaSessionPatch(partial) {
  if (!partial || typeof partial !== 'object') return { type: 'realtime' };
  const { voice, instructions, ...rest } = partial;
  const session = { type: 'realtime', ...rest };
  if (typeof instructions === 'string') {
    session.instructions = instructions;
  }
  if (typeof voice === 'string' && voice.trim()) {
    session.audio = { output: { voice: voice.trim() } };
  }
  return session;
}

function relayUpstreamToClient(upstream, client, state) {
  let loggedAudioShape = false;
  const decrementActiveResponses = () => {
    if (!state) return;
    state.activeResponses = Math.max(0, state.activeResponses - 1);
  };
  const handleTextPayload = raw => {
    try {
      const data = JSON.parse(raw);
      const { type } = data;
      log('Upstream event', type);
      switch (type) {
        case 'response.output_text.delta':
          client.send(JSON.stringify({ type: 'bot-text-delta', text: extractTextDelta(data.delta) }));
          break;
        case 'response.output_text.done':
          client.send(JSON.stringify({ type: 'bot-text-complete', text: extractTextDelta(data) }));
          break;
        case 'response.output_audio_transcript.delta': // GA
        case 'response.audio_transcript.delta': // legacy
          client.send(JSON.stringify({ type: 'bot-text-delta', text: extractTextDelta(data.delta ?? data) }));
          break;
        case 'response.output_audio_transcript.done': // GA
        case 'response.audio_transcript.done': // legacy
          client.send(JSON.stringify({ type: 'bot-text-complete', text: extractTextDelta(data) }));
          break;
        case 'response.output_audio.delta': {
          const audio = extractAudioDelta(data.delta);
          const peak = pcm16PeakLevel(audio);
          log('Forwarding output_audio chunk', { chars: audio?.length ?? 0, peak: peak.toFixed(3) });
          client.send(JSON.stringify({ type: 'bot-audio-chunk', audio, peak }));
          break;
        }
        case 'response.audio.delta': {
          const audio = extractAudioDelta(data.delta ?? data);
          if (!audio) {
            log('response.audio.delta missing audio field', data);
            break;
          }
          if (!loggedAudioShape) {
            loggedAudioShape = true;
            log('response.audio.delta keys', Object.keys(data));
            if (data.delta && typeof data.delta === 'object') {
              log('response.audio.delta.delta keys', Object.keys(data.delta));
            }
            log('response.audio.delta sample preview', audio.slice(0, 32));
          }
          const peak = pcm16PeakLevel(audio);
          log('Forwarding audio chunk', { chars: audio.length, peak: peak.toFixed(3) });
          client.send(JSON.stringify({ type: 'bot-audio-chunk', audio, peak }));
          break;
        }
        case 'response.audio.done':
          decrementActiveResponses();
          client.send(JSON.stringify({ type: 'bot-response-complete', id: data.response?.id }));
          break;
        case 'response.output_audio.done':
          decrementActiveResponses();
          client.send(JSON.stringify({ type: 'bot-response-complete', id: data.response?.id }));
          break;
        case 'response.done': // GA
        case 'response.completed': // legacy
          decrementActiveResponses();
          client.send(JSON.stringify({ type: 'bot-response-complete', id: data.response?.id }));
          break;
        case 'response.canceled':
        case 'response.cancelled':
        case 'response.error':
          decrementActiveResponses();
          client.send(JSON.stringify({ type: 'bot-response-complete', id: data.response?.id, error: data.error }));
          break;
        case 'conversation.item.input_audio_transcription.delta': // GA
        case 'input_audio_buffer.speech_transcription.delta': // legacy
          client.send(JSON.stringify({ type: 'transcript-partial', text: extractTextDelta(data.delta ?? data) }));
          break;
        case 'conversation.item.input_audio_transcription.completed': // GA
        case 'input_audio_buffer.speech_transcription.completed': // legacy
          client.send(JSON.stringify({ type: 'transcript-final', text: extractTextDelta(data) }));
          break;
        case 'error': {
          const errorCode = data?.error?.code ?? data?.code;
          log('ERROR DETAILS:', JSON.stringify(data, null, 2));
          if (errorCode === 'input_audio_buffer_commit_empty') {
            decrementActiveResponses();
            client.send(JSON.stringify({ type: 'input-commit-rejected', reason: 'insufficient-audio' }));
            break;
          }
          if (errorCode === 'response_cancel_not_active') {
            decrementActiveResponses();
            log('No active response to cancel. Ignoring.');
            break;
          }
          client.send(JSON.stringify({ type: 'upstream-error', error: data }));
          break;
        }
        default:
          client.send(JSON.stringify({ type: 'upstream-event', event: data }));
          break;
      }
    } catch (error) {
      log('Failed to parse upstream payload', error);
      client.send(JSON.stringify({ type: 'relay-error', error: (error instanceof Error ? error.message : 'Unknown parsing error') }));
    }
  };

  upstream.on('message', message => {
    if (typeof message === 'string') {
      handleTextPayload(message);
      return;
    }

    if (Buffer.isBuffer(message)) {
      const asText = message.toString('utf-8');
      if (asText.trim().startsWith('{')) {
        handleTextPayload(asText);
        return;
      }

      const evenLength = message.length - (message.length % 2);
      if (evenLength <= 0) {
        return;
      }

      const audioBuffer = evenLength === message.length ? message : message.subarray(0, evenLength);
      const audio = audioBuffer.toString('base64');
      const peak = pcm16PeakLevel(audio);
      log('Upstream binary audio chunk', { bytes: audioBuffer.length, peak: peak.toFixed(3) });
      client.send(JSON.stringify({ type: 'bot-audio-chunk', audio, peak }));
    }
  });
}

function relayClientToUpstream(client, upstream, state) {
  const pendingAudioChunks = [];
  const pendingMessages = [];
  let audioBytesSinceCommit = 0;

  const flushPending = () => {
    if (upstream.readyState !== WebSocket.OPEN) {
      return;
    }
    while (pendingAudioChunks.length) {
      const item = pendingAudioChunks.shift();
      if (!item) continue;
      upstream.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: item.audio }));
    }
    while (pendingMessages.length) {
      const payload = pendingMessages.shift();
      if (!payload) continue;
      upstream.send(JSON.stringify(payload));
    }
  };

  const queueOrSend = payload => {
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(JSON.stringify(payload));
      return;
    }
    pendingMessages.push(payload);
  };

  upstream.once('open', () => {
    log('Flushing pending upstream payloads', {
      audioChunks: pendingAudioChunks.length,
      messages: pendingMessages.length,
    });
    flushPending();
  });

  client.on('message', (data, isBinary) => {
    if (isBinary) {
      const bufferData = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const audio = bufferData.toString('base64');
      log('Client binary audio chunk', { bytes: bufferData.length });
      audioBytesSinceCommit += bufferData.length;
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(JSON.stringify({ type: 'input_audio_buffer.append', audio }));
      } else {
        pendingAudioChunks.push({ audio, bytes: bufferData.length });
      }
      return;
    }

    const text = typeof data === 'string' ? data : data.toString('utf-8');
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      log('Invalid JSON from client', error);
      upstream.send(JSON.stringify({ type: 'event', level: 'warning', message: 'Invalid JSON from client.' }));
      return;
    }

    log('Client event', parsed.type);
    switch (parsed.type) {
      case 'client-ready':
        if (state) {
          state.activeResponses = 0;
        }
        audioBytesSinceCommit = 0;
        pendingAudioChunks.length = 0;
        break;
      case 'audio-chunk': {
        const base64 = typeof parsed.audio === 'string' ? parsed.audio : '';
        const bytes = Buffer.from(base64, 'base64').length;
        audioBytesSinceCommit += bytes;
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: base64 }));
        } else {
          pendingAudioChunks.push({ audio: base64, bytes });
        }
        break;
      }
      case 'audio-stop':
        if (audioBytesSinceCommit < MIN_COMMIT_AUDIO_BYTES) {
          log('Ignoring commit with insufficient audio', { audioBytesSinceCommit, required: MIN_COMMIT_AUDIO_BYTES });
          if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({ type: 'input-commit-rejected', reason: 'insufficient-audio' }));
          }
          break;
        }
        audioBytesSinceCommit = 0;
        queueOrSend({ type: 'input_audio_buffer.commit' });
        queueOrSend({
          type: 'response.create',
          response: {
            output_modalities: ['audio'],
            instructions: RESPONSE_PROMPT,
          },
        });
        if (state) {
          state.activeResponses += 1;
        }
        break;
      case 'interrupt':
        if (state && state.activeResponses > 0) {
          queueOrSend({ type: 'response.cancel' });
        }
        queueOrSend({ type: 'input_audio_buffer.clear' });
        audioBytesSinceCommit = 0;
        pendingAudioChunks.length = 0;
        break;
      case 'prompt':
        queueOrSend({
          type: 'response.create',
          response: {
            instructions: `${SYSTEM_PROMPT}

${parsed.text ?? ''}

${RESPONSE_INSTRUCTIONS}`.trim(),
            output_modalities: ['audio'],
          },
        });
        if (state) {
          state.activeResponses += 1;
        }
        break;
      case 'session-update':
        queueOrSend({
          type: 'session.update',
          session: toGaSessionPatch(parsed.session),
        });
        break;
      default:
        break;
    }
  });
}

function wireConnection(clientSocket) {
  const upstream = createUpstreamConnection();
  const connectionState = { activeResponses: 0 };

  upstream.once('open', () => {
    log('Upstream connection open');
    sendSessionUpdate(upstream);
    clientSocket.send(JSON.stringify({ type: 'upstream-ready' }));
  });

  upstream.on('close', () => {
    log('Upstream closed');
    if (clientSocket.readyState === WebSocket.OPEN) {
      clientSocket.send(JSON.stringify({ type: 'upstream-closed' }));
      clientSocket.close(1011, 'Upstream closed');
    }
  });

  upstream.on('error', error => {
    log('Upstream error', error);
    if (clientSocket.readyState === WebSocket.OPEN) {
      clientSocket.send(JSON.stringify({ type: 'upstream-error', error: error.message }));
    }
  });

  clientSocket.on('close', () => {
    log('Client socket closed');
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      upstream.close();
    }
  });

  relayUpstreamToClient(upstream, clientSocket, connectionState);
  relayClientToUpstream(clientSocket, upstream, connectionState);
}

const httpServer = http.createServer();
const wsServer = new WebSocketServer({ server: httpServer, path: '/voice' });

wsServer.on('connection', (socket, request) => {
  console.log('Voice client connected', request.socket.remoteAddress);
  try {
    wireConnection(socket);
  } catch (error) {
    console.error('Unable to create upstream connection', error);
    socket.close(1011, 'Server error');
  }
});

httpServer.listen(PORT, () => {
  console.log(`Voice server listening on ws://localhost:${PORT}/voice`);
});

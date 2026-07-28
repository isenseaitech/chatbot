// Thin WebSocket client for the relay server. Buffers outbound messages until
// the socket is open, and normalizes the relay's event stream into callbacks.

export type VoiceSocketCallbacks = {
  onReady?: () => void;
  onClosed?: (reason?: string) => void;
  onError?: (error: string) => void;
  onPartialTranscript?: (text: string) => void;
  onFinalTranscript?: (text: string) => void;
  onBotTextDelta?: (text: string) => void;
  onBotTextComplete?: () => void;
  onBotAudioChunk?: (audio: string, peak: number) => void;
  onBotResponseComplete?: () => void;
  onCommitRejected?: (reason: string) => void;
};

export type VoiceSocketController = {
  sendAudioChunk: (audioBase64: string) => void;
  commitAudio: () => void;
  sendPrompt: (text: string) => void;
  interrupt: () => void;
  sessionUpdate: (session: Record<string, unknown>) => void;
  disconnect: () => void;
  isReady: () => boolean;
};

export function createVoiceSocket(url: string, callbacks: VoiceSocketCallbacks): VoiceSocketController {
  const socket = new WebSocket(url);
  const queue: string[] = [];
  let ready = false;

  const flush = () => {
    if (!ready || queue.length === 0) return;
    while (queue.length) {
      const item = queue.shift();
      if (item) {
        socket.send(item);
      }
    }
  };

  const safeSend = (payload: unknown) => {
    const stringified = JSON.stringify(payload);
    if (!ready) {
      queue.push(stringified);
      return;
    }
    socket.send(stringified);
  };

  socket.addEventListener('open', () => {
    ready = true;
    safeSend({ type: 'client-ready' });
    flush();
  });

  socket.addEventListener('close', event => {
    ready = false;
    callbacks.onClosed?.(event.reason);
  });

  socket.addEventListener('error', () => {
    callbacks.onError?.('Connection error');
  });

  socket.addEventListener('message', event => {
    try {
      const data = JSON.parse(event.data as string);
      switch (data.type) {
        case 'upstream-ready':
          callbacks.onReady?.();
          break;
        case 'upstream-error':
          callbacks.onError?.(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
          break;
        case 'relay-error':
          callbacks.onError?.(data.error ?? 'Relay error');
          break;
        case 'transcript-partial':
          callbacks.onPartialTranscript?.(data.text ?? '');
          break;
        case 'transcript-final':
          callbacks.onFinalTranscript?.(data.text ?? '');
          break;
        case 'bot-text-delta':
          callbacks.onBotTextDelta?.(data.text ?? '');
          break;
        case 'bot-text-complete':
          callbacks.onBotTextComplete?.();
          break;
        case 'bot-audio-chunk':
          callbacks.onBotAudioChunk?.(data.audio ?? '', data.peak ?? 0);
          break;
        case 'bot-response-complete':
          callbacks.onBotResponseComplete?.();
          break;
        case 'input-commit-rejected':
          callbacks.onCommitRejected?.(data.reason ?? '');
          break;
        default:
          break;
      }
    } catch (error) {
      callbacks.onError?.(error instanceof Error ? error.message : 'Unable to parse socket message');
    }
  });

  return {
    sendAudioChunk: (audioBase64: string) => {
      safeSend({ type: 'audio-chunk', audio: audioBase64 });
    },
    commitAudio: () => {
      safeSend({ type: 'audio-stop' });
    },
    sendPrompt: (text: string) => {
      safeSend({ type: 'prompt', text });
    },
    interrupt: () => {
      safeSend({ type: 'interrupt' });
    },
    sessionUpdate: (session: Record<string, unknown>) => {
      safeSend({ type: 'session-update', session });
    },
    disconnect: () => {
      ready = false;
      queue.length = 0;
      socket.close();
    },
    isReady: () => ready,
  };
}

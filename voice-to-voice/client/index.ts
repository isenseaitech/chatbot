// Barrel export — import everything from one place:
//   import { useVoiceSession, VoiceUI } from './voice-to-voice/client';

export { useVoiceSession } from './useVoiceSession';
export type { VoiceSession, VoiceSessionOptions, VoiceState } from './useVoiceSession';
export { VoiceUI } from './VoiceUI';
export { createAudioInput } from './audioInput';
export type { AudioInputController, AudioInputCallbacks } from './audioInput';
export { createAudioOutput } from './audioOutput';
export type { AudioOutputController, AudioOutputCallbacks, AudioChunk } from './audioOutput';
export { createVoiceSocket } from './voiceSocket';
export type { VoiceSocketController, VoiceSocketCallbacks } from './voiceSocket';

// Only public URLs and UI switches belong in a Flutter client.
const publicClientSettings = <String, String>{
  'LIVEKIT_ENABLED': String.fromEnvironment('LIVEKIT_ENABLED', defaultValue: '1'),
  'LIVEKIT_MANUAL_START': String.fromEnvironment('LIVEKIT_MANUAL_START', defaultValue: '0'),
  'LIVEKIT_URL': String.fromEnvironment('LIVEKIT_URL', defaultValue: 'wss://hauau-lybi05g3.livekit.cloud'),
  'LIVEKIT_TOKEN_URL': String.fromEnvironment('LIVEKIT_TOKEN_URL', defaultValue: 'https://romeo1971--lipsync-orchestrator-asgi.modal.run/livekit/token'),
  'LIVEKIT_API_BASE_URL': String.fromEnvironment('LIVEKIT_API_BASE_URL', defaultValue: 'https://romeo1971--lipsync-orchestrator-asgi.modal.run'),
  'ORCHESTRATOR_ENABLED': String.fromEnvironment('ORCHESTRATOR_ENABLED', defaultValue: 'true'),
  'ORCHESTRATOR_WARMUP': String.fromEnvironment('ORCHESTRATOR_WARMUP', defaultValue: 'true'),
  'TTS_ENABLED': String.fromEnvironment('TTS_ENABLED', defaultValue: '1'),
  'BITHUMAN_BASE_URL': String.fromEnvironment('BITHUMAN_BASE_URL', defaultValue: 'http://127.0.0.1:4202'),
};

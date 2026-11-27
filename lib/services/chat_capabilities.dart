/// Live provider sessions are opt-in. Stored recordings use ordinary media playback.
const liveVoiceChat = bool.fromEnvironment(
  'LIVE_VOICE_CHAT',
  defaultValue: false,
);

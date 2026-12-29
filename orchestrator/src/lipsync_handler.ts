import { WebSocketServer, WebSocket } from "ws";
import { attachSpeech } from "./speech_session.js";
import dotenv from "dotenv";

dotenv.config();

const PORT = parseInt(process.env.PORT || '3001', 10);
const wss = new WebSocketServer({ 
  port: PORT,
  host: '0.0.0.0'  // Bind auf alle Interfaces für Modal
});

wss.on("connection", (clientWs: WebSocket) => {
  if (process.env.LIVE_VOICE_CHAT !== '1') { clientWs.close(1008); return; }
  attachSpeech(clientWs, process.env.ELEVENLABS_API_KEY);
});

console.log(`🚀 Lipsync Orchestrator läuft auf Port ${PORT}`);


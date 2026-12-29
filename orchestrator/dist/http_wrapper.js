// HTTP Server mit WebSocket Upgrade für Modal.com
import { createServer } from "http";
import { WebSocketServer } from "ws";
import { attachSpeech } from "./speech_session.js";
import dotenv from "dotenv";
dotenv.config();
const PORT = parseInt(process.env.PORT || '3001', 10);
// HTTP Server für Modal
const server = createServer((req, res) => {
    // Health check
    if (req.url === '/health') {
        res.writeHead(200);
        res.end('OK');
    }
    else {
        res.writeHead(200);
        res.end('Lipsync Orchestrator');
    }
});
// WebSocket Server auf gleichem Port
const wss = new WebSocketServer({ server });
wss.on("connection", (clientWs) => {
    if (process.env.LIVE_VOICE_CHAT !== '1') {
        clientWs.close(1008);
        return;
    }
    attachSpeech(clientWs, process.env.ELEVENLABS_API_KEY);
});
server.listen(PORT, () => {
    console.log(`🚀 Lipsync Orchestrator läuft auf Port ${PORT}`);
});

import WebSocket from "ws";
/**
 * ElevenLabs WebSocket Text-to-Speech with Input Streaming
 * Official Protocol: https://elevenlabs.io/docs/websockets
 */
export function startElevenStream(opts) {
    return new Promise((resolve, reject) => {
        const base = process.env.ELEVENLABS_BASE || "api.elevenlabs.io";
        const model = process.env.ELEVENLABS_MODEL_ID || "eleven_turbo_v2";
        // Official endpoint + Header xi-api-key (REQUIRED!)
        const url = `wss://${base}/v1/text-to-speech/${opts.voice_id}/stream-input?model_id=${model}&output_format=mp3_44100_128`;
        const ws = new WebSocket(url, {
            headers: { "xi-api-key": opts.apiKey }
        });
        ws.on("open", () => {
            console.log("✅ ElevenLabs connected");
            // Init-Frame (optional settings)
            const initMessage = {
                text: " ",
                voice_settings: {
                    stability: 0.5,
                    similarity_boost: 0.8,
                    speed: 1,
                },
            };
            console.log("📤 Sending INIT");
            ws.send(JSON.stringify(initMessage));
            // TEXT SENDEN
            ws.send(JSON.stringify({ text: opts.text }));
            // EOS
            console.log("📤 Sending EOS");
            ws.send(JSON.stringify({ text: "" }));
            resolve(ws);
        });
        ws.on("message", (data) => {
            try {
                const msg = JSON.parse(data.toString());
                // Audio chunk (base64 PCM 16kHz mono)
                if (msg.audio) {
                    const audioBuffer = Buffer.from(msg.audio, "base64");
                    opts.onAudio(audioBuffer);
                }
                // Alignment data (character timestamps)
                if (msg.alignment) {
                    const chars = msg.alignment.chars || [];
                    const charStartTimesMs = msg.alignment.charStartTimesMs || [];
                    const charDurationsMs = msg.alignment.charDurationsMs || [];
                    for (let i = 0; i < chars.length; i++) {
                        opts.onTimestamp({
                            t_ms: charStartTimesMs[i] || 0,
                            phoneme: chars[i], // Character als Phoneme (wird zu Viseme gemappt)
                            word: null,
                            pitch: 0,
                            energy: 0,
                        });
                    }
                }
                // Stream complete
                if (msg.isFinal) {
                    console.log("✅ Stream complete");
                    opts.onDone();
                }
                // Errors
                if (msg.error) {
                    console.error("ElevenLabs reported a streaming error");
                }
            }
            catch (e) {
                console.error("Invalid ElevenLabs stream event");
            }
        });
        ws.on("error", (err) => {
            console.error("ElevenLabs connection failed");
            reject(err);
        });
        ws.on("close", (code) => {
            console.log(`ElevenLabs closed: ${code}`);
        });
    });
}

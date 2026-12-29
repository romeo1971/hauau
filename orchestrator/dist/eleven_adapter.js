import WebSocket from "ws";
/**
 * ElevenLabs WebSocket Text-to-Speech with Input Streaming
 * Official Protocol: https://elevenlabs.io/docs/websockets
 */
export function startElevenStream(opts, connect = (url, apiKey) => new WebSocket(url, { headers: { "xi-api-key": apiKey } })) {
    return new Promise((resolve, reject) => {
        const { signal } = opts;
        if (signal.aborted) {
            reject(signal.reason);
            return;
        }
        const base = process.env.ELEVENLABS_BASE || "api.elevenlabs.io";
        const model = process.env.ELEVENLABS_MODEL_ID || "eleven_turbo_v2";
        const url = `wss://${base}/v1/text-to-speech/${opts.voice_id}/stream-input?model_id=${model}&output_format=mp3_44100_128`;
        const ws = connect(url, opts.apiKey);
        let ended = false, receivedAudio = false;
        function finish(error) {
            if (ended)
                return;
            ended = true;
            signal.removeEventListener("abort", cancel);
            if (error === undefined)
                resolve();
            else
                reject(error);
            if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
                ws.terminate();
            }
        }
        function cancel() {
            finish(signal.reason ?? new Error("Speech cancelled"));
        }
        ws.on("open", () => {
            if (ended)
                return;
            try {
                ws.send(JSON.stringify({
                    text: " ", voice_settings: { stability: 0.5, similarity_boost: 0.8, speed: 1 },
                }));
                if (!ended)
                    ws.send(JSON.stringify({ text: opts.text }));
                if (!ended)
                    ws.send(JSON.stringify({ text: "" }));
            }
            catch {
                finish(new Error("Speech request failed"));
            }
        });
        ws.on("message", data => {
            if (ended)
                return;
            try {
                const msg = JSON.parse(data.toString());
                if (msg.error || msg.detail || msg.status === "error")
                    throw Error();
                if (msg.audio) {
                    const audio = Buffer.from(msg.audio, "base64");
                    if (!audio.length || audio.toString("base64") !== msg.audio)
                        throw Error();
                    receivedAudio = true;
                    opts.onAudio(audio);
                }
                const alignment = msg.alignment;
                if (alignment) {
                    const chars = alignment.chars || [];
                    for (let i = 0; i < chars.length && !ended; i++) {
                        opts.onTimestamp({
                            t_ms: alignment.charStartTimesMs?.[i] || 0,
                            phoneme: chars[i], word: null, pitch: 0, energy: 0,
                        });
                    }
                }
                if (msg.isFinal === true) {
                    if (!receivedAudio)
                        throw Error();
                    finish();
                }
            }
            catch {
                finish(new Error("Invalid speech stream"));
            }
        });
        ws.on("error", () => finish(new Error("Speech connection failed")));
        ws.on("close", () => finish(new Error("Speech ended before final confirmation")));
        if (signal.aborted)
            cancel();
        else
            signal.addEventListener("abort", cancel, { once: true });
    });
}

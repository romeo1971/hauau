import { WebSocket } from "ws";
import { speechVoice } from "./speech_access.js";
import { startElevenStream } from "./eleven_adapter.js";
// Both listeners use one terminal state per utterance. Stopping or replacing
// an utterance cancels its request without acknowledging it as delivered.
export function attachSpeech(client, apiKey, authorize = speechVoice, synthesize = startElevenStream) {
    let speech;
    let idle;
    function stop() {
        clearTimeout(idle);
        speech?.abort();
        speech = undefined;
    }
    function finish(success) {
        stop();
        if (client.readyState !== WebSocket.OPEN)
            return;
        try {
            client.send(JSON.stringify(success ? { type: "done", isFinal: true }
                : { type: "error", message: "Audio unavailable" }));
        }
        finally {
            client.close();
        }
    }
    function resetIdle() {
        clearTimeout(idle);
        idle = setTimeout(() => finish(false), 15000);
    }
    client.on("message", async (data) => {
        let request;
        try {
            const msg = JSON.parse(data.toString());
            if (msg.type === "stop") {
                stop();
                client.close();
                return;
            }
            if (msg.type !== "speak")
                return;
            stop();
            speech = request = new AbortController();
            const { signal } = request;
            resetIdle();
            const voiceId = await authorize(msg);
            if (signal.aborted)
                return;
            if (!voiceId || client.readyState !== WebSocket.OPEN) {
                stop();
                client.close(1008);
                return;
            }
            if (!apiKey)
                return finish(false);
            resetIdle();
            await synthesize({
                signal, voice_id: voiceId, apiKey, text: msg.text,
                onAudio: audio => {
                    resetIdle();
                    client.send(JSON.stringify({ type: "audio", data: audio.toString("base64"), format: "mp3_44100_128" }));
                },
                onTimestamp: ts => {
                    client.send(JSON.stringify({
                        type: "viseme", value: mapPhonemeToViseme(ts.phoneme ?? null),
                        pts_ms: ts.t_ms, duration_ms: 100,
                    }));
                },
            });
            if (!signal.aborted)
                finish(true);
        }
        catch {
            if (!request?.signal.aborted)
                finish(false);
        }
    });
    client.on("error", stop);
    client.on("close", stop);
}
function mapPhonemeToViseme(phoneme) {
    if (!phoneme || phoneme === " ")
        return "Rest";
    const char = phoneme.toLowerCase();
    // Character → Viseme Mapping (ElevenLabs sendet chars, nicht phonemes!)
    const map = {
        // Vokale
        a: "AI",
        e: "E",
        i: "AI",
        o: "O",
        u: "U",
        ä: "E",
        ö: "O",
        ü: "U",
        // Konsonanten
        m: "MBP",
        b: "MBP",
        p: "MBP",
        f: "FV",
        v: "FV",
        w: "FV",
        l: "L",
        r: "R",
        s: "CH",
        z: "CH",
        sch: "CH",
        ch: "CH",
        j: "CH",
        g: "CH",
        k: "CH",
        t: "TH",
        d: "TH",
        n: "TH",
        h: "Rest",
        // Satzzeichen
        ".": "Rest",
        ",": "Rest",
        "!": "Rest",
        "?": "Rest",
    };
    return map[char] || "Rest";
}

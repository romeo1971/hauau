// The unverified audience selects a fixed destination only. That project
// verifies the signed token, current grant, answer, voice and room.
export async function speechVoice(message) {
    const { authorization, ...data } = message;
    if (typeof authorization !== 'string' || !authorization.startsWith('Bearer '))
        return null;
    try {
        const { aud } = JSON.parse(Buffer.from(authorization.split('.')[1], 'base64url').toString('utf8'));
        if (aud !== 'hauau-dev' && aud !== 'hauau-prod')
            return null;
        const reply = await fetch('https://us-central1-' + aud + '.cloudfunctions.net/authorizeLiveSpeech', {
            method: 'POST', headers: { authorization, 'Content-Type': 'application/json' },
            redirect: 'error', signal: AbortSignal.timeout(10000), body: JSON.stringify({ ...data, action: 'audio' }),
        });
        if (!reply.ok)
            return null;
        const proof = await reply.json();
        return typeof proof.voice_id === 'string' && /^[a-zA-Z0-9_-]+$/.test(proof.voice_id) ? proof.voice_id : null;
    }
    catch {
        return null;
    }
}

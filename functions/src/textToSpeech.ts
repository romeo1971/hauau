/**
 * Google Cloud Text-to-Speech Integration
 * Stand: 04.09.2025 - Mit Custom Voice Support für geklonte Stimmen
 */

import { TextToSpeechClient } from '@google-cloud/text-to-speech';
import { getConfig } from './config';

export interface TTSRequest {
  text: string;
  audioEncoding?: 'LINEAR16' | 'MP3';
  languageCode?: string;
  ssmlGender?: 'NEUTRAL' | 'MALE' | 'FEMALE';
}

export interface TTSResponse {
  audioContent: Buffer;
  audioConfig: {
    audioEncoding: string;
    sampleRateHertz: number;
  };
}

/**
 * Generiert Audio aus Text mit Custom Voice Model
 * Optimiert für Live-Streaming und Vertex AI Integration
 */
export async function generateSpeech(request: TTSRequest): Promise<TTSResponse> {
  const config = await getConfig();
  const client = new TextToSpeechClient();
  const audioEncoding = request.audioEncoding ?? 'LINEAR16';

  try {

    const buildReq = (useCustom: boolean) => ({
      input: { text: request.text },
      voice: useCustom
        ? {
            languageCode: request.languageCode || 'de-DE',
            name: config.customVoiceName,
            ssmlGender: request.ssmlGender || ('NEUTRAL' as const),
          }
        : {
            languageCode: request.languageCode || 'de-DE',
            ssmlGender: request.ssmlGender || ('NEUTRAL' as const),
          },
      audioConfig: {
        // Für Lipsync/Vertex: LINEAR16 (PCM, 24 kHz)
        audioEncoding,
        sampleRateHertz: 24000,
        speakingRate: 1.0,
        pitch: 0.0,
        volumeGainDb: 0.0,
      },
    });

    const tryCustom = !!config.customVoiceName && !config.customVoiceName.includes('default-voice');
    let response;
    try {
      // The SDK treats synthesis as idempotent. A lost response can still be billed.
      [response] = await client.synthesizeSpeech(buildReq(tryCustom), {retry: null});
    } catch (e) {
      const code = (e as {code?: unknown} | null)?.code;
      if (!tryCustom || typeof code !== 'number' || ![3, 5, 7, 400, 403, 404, 422].includes(code)) throw e;
      console.warn('Custom Voice abgelehnt, wechsle auf Standardstimme');
      [response] = await client.synthesizeSpeech(buildReq(false), {retry: null});
    }
    
    if (!response.audioContent) {
      throw new Error('Kein Audio-Content von Text-to-Speech API erhalten');
    }

    const audioBuffer = Buffer.from(response.audioContent);
    
    console.log(`Audio generiert: ${audioBuffer.length} Bytes`);

    return {
      audioContent: audioBuffer,
      audioConfig: {
        audioEncoding,
        sampleRateHertz: 24000,
      },
    };

  } catch (error) {
    throw new Error('Sprachgenerierung fehlgeschlagen');
  }
}

/**
 * Generiert SSML für erweiterte Sprachsteuerung
 * Nützlich für Pausen, Betonungen und natürlichere Sprache
 */
export function generateSSML(text: string, pauseMs: number = 500): string {
  return `
    <speak>
      <prosody rate="1.0" pitch="0.0">
        ${text}
      </prosody>
      <break time="${pauseMs}ms"/>
    </speak>
  `.trim();
}

/**
 * Validiert Text-Länge für optimale Performance
 */
export function validateTextLength(text: string): { isValid: boolean; message?: string } {
  const maxLength = 5000; // Google TTS Limit
  
  if (text.length > maxLength) {
    return {
      isValid: false,
      message: `Text zu lang. Maximum: ${maxLength} Zeichen, aktuell: ${text.length}`
    };
  }
  
  if (text.trim().length === 0) {
    return {
      isValid: false,
      message: 'Text darf nicht leer sein'
    };
  }
  
  return { isValid: true };
}

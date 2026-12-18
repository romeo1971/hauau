// Web Audio Recording für STT (Speech-to-Text)
// Nutzt MediaRecorder API und exportiert Blob als Uint8Array an Flutter.

let mediaRecorder = null;
let audioChunks = [];
let audioStream = null;
let starting = false;

function releaseRecording() {
  audioStream?.getTracks().forEach(track => track.stop());
  audioStream = null;
  mediaRecorder = null;
  audioChunks = [];
}

// Startet Audio-Aufnahme (Web getUserMedia)
export async function startWebAudioRecording() {
  if (starting || mediaRecorder) {
    return { success: false, error: 'Already recording' };
  }
  starting = true;
  try {
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    
    // Prefer webm/opus for best compatibility with Whisper
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';
    
    mediaRecorder = new MediaRecorder(audioStream, { mimeType });
    
    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };
    
    // A browser-side cancellation can end the stream before the UI stops it.
    const active = mediaRecorder;
    active.onstop = () => {
      if (mediaRecorder === active) releaseRecording();
    };
    mediaRecorder.start();
    console.log('[STT] Aufnahme gestartet');
    return { success: true };
  } catch (error) {
    releaseRecording();
    console.error('[STT] Start-Fehler:', error);
    return { success: false, error: error.message };
  } finally {
    starting = false;
  }
}

// Stoppt Audio-Aufnahme und gibt Uint8Array zurück
export function stopWebAudioRecording() {
  return new Promise((resolve, reject) => {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
      console.warn('[STT] Keine aktive Aufnahme');
      resolve({ success: false, error: 'No active recording' });
      return;
    }
    
    mediaRecorder.onstop = async () => {
      try {
        const audioBlob = new Blob(audioChunks, { type: mediaRecorder.mimeType });
        const arrayBuffer = await audioBlob.arrayBuffer();
        const uint8Array = new Uint8Array(arrayBuffer);
        
        console.log(`[STT] Aufnahme gestoppt, ${uint8Array.length} bytes`);
        resolve({ success: true, data: uint8Array, mimeType: audioBlob.type });
      } catch (error) {
        console.error('[STT] Stop-Fehler:', error);
        reject({ success: false, error: error.message });
      } finally {
        releaseRecording();
      }
    };
    
    try {
      mediaRecorder.stop();
      // Release the microphone immediately, also in a backgrounded tab.
      // Keep chunks until the final dataavailable and stop events arrive.
      audioStream?.getTracks().forEach(track => track.stop());
      audioStream = null;
    } catch (error) {
      mediaRecorder.onstop = null;
      releaseRecording();
      reject(error);
    }
  });
}


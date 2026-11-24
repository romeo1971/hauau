"use strict";
/**
 * Konfiguration für Firebase Cloud Functions
 * Stand: 04.09.2025 - Optimiert für Live AI-Assistenten mit geklonter Stimme
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.activeProjectId = activeProjectId;
exports.loadConfig = loadConfig;
exports.getConfig = getConfig;
const firebase_admin_1 = require("firebase-admin");
function activeProjectId() {
    const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT ||
        (0, firebase_admin_1.app)().options.projectId || process.env.GOOGLE_CLOUD_PROJECT_ID;
    if (project !== 'hauau-dev' && project !== 'hauau-prod') {
        throw new Error('Hauau Firebase project is missing or invalid.');
    }
    return project;
}
async function loadConfig() {
    const projectId = activeProjectId();
    const location = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1';
    const customVoiceName = process.env.CUSTOM_VOICE_NAME || `projects/${projectId}/locations/${location}/voices/default-voice`;
    // Wichtig: korrektes GCS-Schema verwenden
    const bucket = (0, firebase_admin_1.app)().options.storageBucket || `${projectId}.firebasestorage.app`;
    const referenceVideoUrl = process.env.REFERENCE_VIDEO_URL || `gs://${bucket}/reference/reference.mp4`;
    return {
        projectId,
        location,
        customVoiceName,
        referenceVideoUrl,
    };
}
/**
 * Cached Konfiguration für bessere Performance
 */
let cachedConfig = null;
async function getConfig() {
    if (!cachedConfig) {
        cachedConfig = await loadConfig();
    }
    return cachedConfig;
}
//# sourceMappingURL=config.js.map
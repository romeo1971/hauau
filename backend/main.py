from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import uvicorn
import base64
import json
import os
import requests

app = FastAPI()

# CORS für Flutter
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)



class TrimVideoRequest(BaseModel):
    video_url: str
    start_time: float
    end_time: float

@app.get("/")
async def root():
    """Backend ist jetzt nur noch für andere Services da - BitHuman übernimmt Avatar-Generierung"""
    return {"message": "Backend läuft - Avatar-Generierung erfolgt über BitHuman SDK"}

@app.get("/health")
async def health():
    """Health Check für das Backend"""
    return {"status": "healthy", "service": "sunriza26-backend"}

@app.get("/api/elevenlabs/voices")
async def get_elevenlabs_voices():
    """Proxy für ElevenLabs Voices API (umgeht Flutter SSL-Problem)"""
    try:
        api_key = os.getenv("ELEVENLABS_API_KEY")
        if not api_key:
            raise HTTPException(status_code=500, detail="ELEVENLABS_API_KEY fehlt")
        
        response = requests.get(
            "https://api.elevenlabs.io/v1/voices",
            headers={"xi-api-key": api_key},
            timeout=10
        )
        response.raise_for_status()
        return response.json()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/generate-dynamics")
async def generate_dynamics(request: Request):
    from app.training_proxy import forward_training_order
    return await forward_training_order(request, "dynamics")



@app.post("/trim-video")
def trim_video(payload: TrimVideoRequest, request: Request):
    """Forward the legacy request to the project's authenticated Storage trimmer."""
    bearer = request.headers.get("Authorization", "")
    if not bearer.startswith("Bearer "):
        raise HTTPException(401, "Firebase sign-in required")
    try:
        segment = bearer[7:].split(".")[1]
        project = json.loads(base64.urlsafe_b64decode(segment + "=" * (-len(segment) % 4)))["aud"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise HTTPException(401, "Invalid Firebase token") from None
    # The audience selects a known endpoint. Only that endpoint verifies the token
    # and resolves a Storage object in its own project before encoding the clip.
    if project not in ("hauau-dev", "hauau-prod"):
        raise HTTPException(403, "Invalid Firebase project")
    try:
        response = requests.post(
            f"https://us-central1-{project}.cloudfunctions.net/trimVideo",
            headers={"Authorization": bearer},
            json={"video_url": payload.video_url, "start_time": payload.start_time, "end_time": payload.end_time},
            timeout=185, allow_redirects=False,
        )
    except requests.RequestException:
        raise HTTPException(502, "Video trim unavailable") from None
    if response.status_code != 200:
        status = response.status_code if response.status_code in (400, 401, 403, 404) else 502
        raise HTTPException(status, "Video trim request rejected")
    if response.headers.get("Content-Type", "").split(";")[0] != "video/mp4":
        raise HTTPException(502, "Video trim unavailable")
    return Response(content=response.content, media_type="video/mp4",
                    headers={"Content-Disposition": 'attachment; filename="trimmed_video.mp4"'})


if __name__ == "__main__":
    import os
    port = int(os.getenv("PORT", 8002))  # Cloud Run nutzt PORT env var, lokal default 8002
    uvicorn.run(app, host="0.0.0.0", port=port)

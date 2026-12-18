#!/usr/bin/env python3
"""
Modal.com Dynamics Service für Sunriza26
1:1 Kopie von backend/generate_dynamics_endpoint.py
NUR angepasst für Modal.com Deployment
"""

import asyncio
import modal
import sys
import os
import subprocess
import json
import hashlib
from pathlib import Path
from datetime import datetime, timezone
from typing import List
import uuid
import threading
import tempfile

_firebase_lock = threading.Lock()

# FFmpeg-/FFprobe-Pfade robust bestimmen (nutze /usr/local wenn vorhanden, sonst PATH)
FFMPEG_BIN = '/usr/local/bin/ffmpeg' if os.path.exists('/usr/local/bin/ffmpeg') else 'ffmpeg'
FFPROBE_BIN = '/usr/local/bin/ffprobe' if os.path.exists('/usr/local/bin/ffprobe') else 'ffprobe'

# Modal App
app = modal.App("sunriza-dynamics")

# TensorRT Cache Volume (persistent für alle Requests!)
tensorrt_cache = modal.Volume.from_name("tensorrt-engine-cache", create_if_missing=True)

# Docker Image mit GPU Support - NVIDIA CUDA 12.6 Base Image für neueste onnxruntime-gpu!
# FORCE REBUILD v9: 2025-10-16-09:26 - FFmpeg 8.0 REQUIRED for xfade!
image = (
    modal.Image.from_registry("nvidia/cuda:12.6.0-cudnn-devel-ubuntu22.04", add_python="3.11")
    .apt_install("git", "wget", "xz-utils", "ffmpeg")  # System FFmpeg als Fallback
    .pip_install(
        "fastapi",
        "firebase-admin==6.4.0",
        "requests==2.31.0",
        "pillow==10.2.0",
        "huggingface_hub",
    )
    .run_commands(
        # Verwende System-FFmpeg (aus apt) – Download-Blockaden im Builder umgehen
        "ffmpeg -version",
        "git clone https://github.com/KwaiVGI/LivePortrait.git /opt/liveportrait",
        # PyTorch mit CUDA 12.1 Support
        "cd /opt/liveportrait && pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121",
        # EXAKT die gleichen Versionen wie lokal
        "cd /opt/liveportrait && pip install numpy==2.2.6 onnx==1.19.1 onnxruntime-gpu opencv-python-headless==4.12.0.88 tyro==0.9.34 pyyaml==6.0.3 tqdm==4.67.1 imageio[ffmpeg]==2.37.0 scikit-image==0.25.2 pykalman==0.10.2",
        # PATCH LivePortrait's video.py für höhere Encoding-Qualität (CRF 23 → 15)
        "cd /opt/liveportrait && sed -i \"s/'crf': '23'/'crf': '15'/g\" src/utils/video.py || true",
        "cd /opt/liveportrait && sed -i \"s/'crf': 23/'crf': 15/g\" src/utils/video.py || true",
        # Pretrained Weights  
        "cd /opt/liveportrait && huggingface-cli download KwaiVGI/LivePortrait --local-dir pretrained_weights",
        # Verify FFmpeg verfügbar
        "which ffmpeg && ffmpeg -version | head -1",
        # KRITISCH: ONNX Runtime GPU Verifikation beim Build!
        "python3 -c 'import onnxruntime as ort; providers = ort.get_available_providers(); print(f\"ONNX Providers: {providers}\"); assert \"CUDAExecutionProvider\" in providers, \"GPU NOT AVAILABLE IN ONNX RUNTIME!\"'",
        # Force rebuild marker - edit to force rebuild
        "echo 'REBUILD: 2025-10-31-19:30'",  # ← Change date/time to force rebuild
    )
)

def _firebase(project):
    import firebase_admin
    from firebase_admin import credentials, firestore, storage

    with _firebase_lock:
        try:
            current = firebase_admin.get_app(project)
        except ValueError:
            data = os.getenv("FIREBASE_CREDENTIALS")
            cred = credentials.Certificate(json.loads(data)) if data else None
            current = firebase_admin.initialize_app(
                cred, {"projectId": project, "storageBucket": project + ".firebasestorage.app"}, name=project
            )
    return firestore.client(current), storage.bucket(app=current)


def _order(db, uid, request_id):
    return db.collection("avatarTrainingPayments").document(uid).collection("requests").document(request_id)


def _account_erasing(db, uid, tx):
    return db.collection("accountErasures").document(uid).get(transaction=tx).exists


@app.function(
    image=image,
    gpu="T4",
    timeout=900,  # bis zu 15 Minuten für Cold Start + LP-Run
    min_containers=0,  # scale-to-zero (keine Fixkosten)
    scaledown_window=20,  # schneller Shutdown spart Kosten
    secrets=[modal.Secret.from_name("firebase-credentials")],
    volumes={"/tensorrt_cache": tensorrt_cache},  # TensorRT Cache persistent mounten
)
def generate_dynamics(project: str, uid: str, request_id: str, avatar_id: str, dynamics_id: str, parameters: dict):
    from firebase_admin import firestore

    db, bucket = _firebase(project)
    receipt = _order(db, uid, request_id)

    @firestore.transactional
    def start(tx):
        order = receipt.get(transaction=tx).to_dict() or {}
        if order.get("state") != "trainingRunning" or order.get("workerStarted"):
            return False
        if _account_erasing(db, uid, tx):
            tx.update(receipt, {"providerStatus": "failed"})
            return False
        tx.update(receipt, {"workerStarted": firestore.SERVER_TIMESTAMP, "cancelBeforeUpload": True})
        return True

    if not start(db.transaction()):
        return
    try:
        with tempfile.TemporaryDirectory(prefix="hauau_dynamics_") as workspace:
            return _render_dynamics(db, bucket, receipt, uid, avatar_id, dynamics_id, parameters, workspace)
    except Exception:
        @firestore.transactional
        def fail(tx):
            current = receipt.get(transaction=tx).to_dict() or {}
            if current.get("state") != "trainingRunning" or current.get("providerStatus") == "ready":
                return False
            tx.update(receipt, {"providerStatus": "failed"})
            return bool(current.get("uploadStarted"))
        if fail(db.transaction()):
            prefix = f"avatars/{avatar_id}/dynamics/{dynamics_id}/runs/{request_id}/"
            for blob in bucket.list_blobs(prefix=prefix):
                blob.delete(if_generation_match=blob.generation)
        raise RuntimeError("Dynamics generation failed") from None


def _run_inference(command, env, running):
    """Only the child created for this reservation may be stopped."""
    # CLI diagnostics can contain the original, caller-provided arguments.
    with subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as process:
        def stop():
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

        while True:
            try:
                return process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                try:
                    if running():
                        continue
                except Exception:
                    stop()
                    raise
                stop()
                return None


def _render_dynamics(db, bucket, receipt, uid, avatar_id, dynamics_id, parameters, workspace):
    """
    1:1 KOPIE von backend/generate_dynamics_endpoint.py
    Generiere Dynamics für einen Avatar
    
    Args:
        avatar_id: Firestore avatar document ID
        dynamics_id: Name der Dynamics (z.B. 'basic', 'lachen')
        parameters: Dict mit driving_multiplier, scale, source_max_dim
    """
    from firebase_admin import firestore
    from huggingface_hub import snapshot_download
    # Sicherstellen, dass die LivePortrait-Weights vollständig vorhanden sind
    def _ensure_lp_weights(force: bool = False) -> None:
        weights_dir = "/opt/liveportrait/pretrained_weights"
        try:
            os.makedirs(weights_dir, exist_ok=True)
            # Prüfe grob, ob genügend .pth Dateien vorhanden sind und nicht 0 Bytes groß
            pth_files: List[Path] = list(Path(weights_dir).rglob("*.pth"))
            ok = (len(pth_files) >= 5) and all(f.stat().st_size > 1024 for f in pth_files)
            if force or not ok:
                print("⬇️ Lade/prüfe LivePortrait Weights von HuggingFace…")
                snapshot_download(
                    repo_id="KwaiVGI/LivePortrait",
                    local_dir=weights_dir,
                    local_dir_use_symlinks=False,
                    allow_patterns=["pretrained_weights/*"],
                    resume_download=True,
                )
        except Exception:
            print("⚠️ Konnte Weights nicht verifizieren/laden")
    
    # The caller selects the Firebase project of the confirmed reservation.
    
    print("🎭 Generiere Dynamics")
    
    # 1. Avatar-Daten laden
    avatar_ref = db.collection('avatars').document(avatar_id)
    avatar_doc = avatar_ref.get()
    
    if not avatar_doc.exists or avatar_doc.get("userId") != uid or avatar_doc.to_dict().get("deleting"):
        raise RuntimeError("Avatar unavailable")
    
    # Hilfsfunktion: Parameter normalisieren (camelCase ➜ snake_case) und Defaults setzen
    def _norm_params(p: dict) -> dict:
        p = p or {}
        m = {
            'drivingMultiplier': 'driving_multiplier',
            'normalizeLip': 'flag_normalize_lip',
            'flagNormalizeLip': 'flag_normalize_lip',
            'pasteback': 'flag_pasteback',
            'flagPasteback': 'flag_pasteback',
            'animationRegion': 'animation_region',
            'sourceMaxDim': 'source_max_dim',
            'source_maxdim': 'source_max_dim',
        }
        out = {}
        for k, v in p.items():
            key = m.get(k, k)
            out[key] = v
        # Defaults wie lokal
        out.setdefault('driving_multiplier', 0.41)
        out.setdefault('flag_normalize_lip', True)
        out.setdefault('flag_pasteback', True)
        out.setdefault('animation_region', 'all')
        out.setdefault('source_max_dim', 1600)
        out.setdefault('scale', 2.0)
        return out

    # Use the owned objects selected when this order was booked.
    def running():
        return (receipt.get(timeout=5, retry=None).to_dict() or {}).get("state") == "trainingRunning"

    order = receipt.get().to_dict() or {}
    if order.get("state") != "trainingRunning":
        return
    hero_image_path = f'{workspace}/hero.jpg'
    hero_video_path = f'{workspace}/hero_video.mp4'
    bucket.blob(order['imagePath']).download_to_filename(hero_image_path)
    if not running():
        return
    bucket.blob(order['videoPath']).download_to_filename(hero_video_path)
    if not running():
        return

    
    # 4. Video trimmen (10 Sekunden) - EXAKT wie lokal!
    trimmed_video_path = f'{workspace}/hero_trimmed.mp4'
    print(f"✂️ Trimme Video auf 10 Sekunden...")
    
    # Zeige Input-Größen
    hero_video_size = os.path.getsize(hero_video_path)
    hero_image_size = os.path.getsize(hero_image_path)
    print(f"📊 Hero-Video: {hero_video_size / 1024 / 1024:.2f} MB")
    print(f"📊 Hero-Image: {hero_image_size / 1024:.2f} KB")
    
    # WICHTIG:
    # - Wir wollen IMMER ein sauberes 10‑Sekunden‑Video mit VIDEOSTREAM erzeugen.
    # - Deshalb NICHT mehr nur `-c:v copy`, sondern neu nach H.264 encoden.
    # - Audio ist für LivePortrait egal → wir deaktivieren Audio explizit.
    trim_cmd = [
        FFMPEG_BIN,
        '-y',
        '-i', hero_video_path,
        '-ss', '0',
        '-t', '10',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', '18',
        '-an',  # kein Audio nötig
        trimmed_video_path,
    ]
    result = subprocess.run(trim_cmd, capture_output=True)
    if result.returncode != 0:
        raise RuntimeError("Dynamics trim failed")
    
    # Zeige getrimte Video-Größe
    trimmed_size = os.path.getsize(trimmed_video_path)
    print(f"📊 Getrimtes Video: {trimmed_size / 1024 / 1024:.2f} MB")
    
    # 5. LivePortrait starten
    print(f"🎬 Starte LivePortrait...")
    
    lp_output_dir = f'{workspace}/lp_output'
    os.makedirs(lp_output_dir, exist_ok=True)
    
    # Modal: LivePortrait in /opt/liveportrait installiert
    python_executable = sys.executable
    liveportrait_path = '/opt/liveportrait/inference.py'
    
    norm = _norm_params(parameters)
    # LivePortrait soll IMMER mit dem neuen, 10s getrimmten Video laufen.
    driving_video_path = trimmed_video_path

    lp_cmd = [
        python_executable,
        liveportrait_path,
        '-s', hero_image_path,
        '-d', driving_video_path,
        '-o', lp_output_dir,
        '--driving_multiplier', str(norm.get('driving_multiplier')),
    ]
    
    # Flags in EXAKT derselben Reihenfolge wie lokaler Test!
    lp_cmd.append('--flag-normalize-lip' if norm.get('flag_normalize_lip') else '--no-flag-normalize-lip')
    
    lp_cmd.extend([
        '--animation-region', str(norm.get('animation_region')),
    ])
    
    lp_cmd.append('--flag-pasteback' if norm.get('flag_pasteback') else '--no-flag-pasteback')
    
    lp_cmd.extend([
        '--source-max-dim', str(norm.get('source_max_dim')),
        '--scale', str(norm.get('scale')),
        '--flag-do-crop',  # Face Detection & Auto-Crop aktivieren (vermeidet manuelles Cropping)
    ])
    
    env = os.environ.copy()
    env['PYTORCH_ENABLE_MPS_FALLBACK'] = '1'
    # ONNX Runtime GPU forcieren (wichtig für LivePortrait!)
    env['CUDA_VISIBLE_DEVICES'] = '0'  # GPU 0 nutzen
    # TensorRT Engine Caching (KRITISCH für Speed!)
    engine_cache_dir = '/tensorrt_cache'  # Persistent Modal Volume!
    os.makedirs(engine_cache_dir, exist_ok=True)
    
    # DEBUG: Prüfe ob Cache existiert
    cache_files = list(Path(engine_cache_dir).glob('**/*'))
    print(f"🔍 TensorRT Cache Status: {len(cache_files)} Dateien in {engine_cache_dir}")
    if cache_files:
        print(f"✅ Cache existiert! Dateien: {[f.name for f in cache_files[:5]]}")
    else:
        print(f"⚠️ Cache leer - erste Generierung wird Engines kompilieren")
    
    env['ORT_TENSORRT_ENGINE_CACHE_ENABLE'] = '1'  # TensorRT Cache aktivieren
    env['ORT_TENSORRT_CACHE_PATH'] = engine_cache_dir  # Cache-Pfad setzen
    env['ORT_TENSORRT_FP16_ENABLE'] = '1'  # FP16 für TensorRT (schneller!)
    # TensorRT als primären Provider forcieren (falls verfügbar)
    env['ORT_TENSORRT_MAX_WORKSPACE_SIZE'] = '2147483648'  # 2GB TensorRT Workspace
    env['ORT_TENSORRT_MIN_SUBGRAPH_SIZE'] = '1'  # Nutze TensorRT auch für kleine Subgraphs
    
    print("🎬 Starte LivePortrait Ausführung...")
    
    # WICHTIG: Prüfe ob GPU verfügbar ist!
    import torch
    gpu_available = torch.cuda.is_available()
    gpu_count = torch.cuda.device_count() if gpu_available else 0
    print(f"🔥 GPU verfügbar: {gpu_available} (Anzahl: {gpu_count})")
    if gpu_available:
        print(f"🔥 GPU Name: {torch.cuda.get_device_name(0)}")
    
    # ONNX Runtime GPU Check (KRITISCH für LivePortrait!)
    import onnxruntime as ort
    available_providers = ort.get_available_providers()
    print(f"🔥 ONNX Runtime Providers: {available_providers}")
    
    # Prüfe welcher Provider tatsächlich PRIORITÄT hat
    if 'TensorrtExecutionProvider' in available_providers:
        print(f"🚀 TensorRT verfügbar! (schnellster Provider)")
    if 'CUDAExecutionProvider' in available_providers:
        print(f"✅ CUDA verfügbar! (schnell)")
    if len(available_providers) == 1 and available_providers[0] == 'CPUExecutionProvider':
        print(f"⚠️ WARNING: Nur CPU verfügbar! LivePortrait wird LANGSAM sein!")
    
    # DEBUG: Welches FFmpeg nutzt imageio-ffmpeg?
    import imageio_ffmpeg
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    ffmpeg_version_result = subprocess.run([ffmpeg_exe, '-version'], capture_output=True, text=True)
    print(f"🎬 imageio-ffmpeg nutzt: {ffmpeg_version_result.stdout.split(chr(10))[0]}")
    print(f"🎬 FFmpeg binary path: {ffmpeg_exe}")
    # Für den Re-Encode verwenden wir dieselbe FFmpeg-Binary wie LivePortrait (keine Mischversionen)
    ENCODE_FFMPEG_BIN = ffmpeg_exe if os.path.exists(ffmpeg_exe) else FFMPEG_BIN
    print(f"🎬 Encode FFmpeg gewählt: {ENCODE_FFMPEG_BIN}")
    
    import time
    start_time = time.time()
    
    # Weights verifizieren (vor dem ersten Lauf)
    if not running():
        return
    _ensure_lp_weights(force=False)

    if not running():
        return
    result_code = _run_inference(lp_cmd, env, running)
    if result_code is None:
        return
    
    elapsed = time.time() - start_time
    print(f"⏱️ LivePortrait dauerte: {elapsed:.1f} Sekunden")
    
    if result_code != 0:
        print(f"❌ LivePortrait fehlgeschlagen – versuche Weights neu zu laden und einmal neu zu starten…")
        if not running():
            return
        _ensure_lp_weights(force=True)
        if not running():
            return
        result_code = _run_inference(lp_cmd, env, running)
        if result_code is None:
            return
        if result_code != 0:
            raise RuntimeError("Dynamics inference failed")

    if not running():
        return
    
    print(f"✅ LivePortrait erfolgreich beendet (returncode: {result_code})")
    
    # 6. Output-Video finden – PRODUKTIONS-VERSION (ohne Vergleichspanels!)
    # LivePortrait schreibt u.a.:
    #  - *_trimmed.mp4            ← gewünschtes Produktionsvideo (ohne Audio)
    #  - *_trimmed_with_audio.mp4
    #  - *_trimmed_concat.mp4     ← Seiten-by-Seiten Vergleich (NICHT verwenden!)
    import glob
    candidates = glob.glob(f"{lp_output_dir}/*_trimmed.mp4")
    # Filter aus: keine _with_audio oder _concat
    candidates = [c for c in candidates if ('_with_audio' not in c and '_concat' not in c)]
    
    if not candidates:
        print(f"❌ *_trimmed.mp4 nicht gefunden, prüfe generische .mp4 ohne _concat/_with_audio...")
        all_candidates = glob.glob(f"{lp_output_dir}/*.mp4")
        candidates = [c for c in all_candidates if ('_with_audio' not in c and '_concat' not in c)]
    
    if not candidates:
        raise RuntimeError("Dynamics output missing")
    
    # Falls mehrere, wähle die größte Datei (robuster gegen Benennungsvarianten)
    lp_output = max(candidates, key=lambda p: os.path.getsize(p))
    print(f"✅ Gefunden (ohne Vergleichspanels): {lp_output}")
    
    # WICHTIG: Zeige LivePortrait Output-Größe VOR FFmpeg!
    lp_size = os.path.getsize(lp_output)
    print(f"📊 LivePortrait Output Größe: {lp_size} bytes ({lp_size / 1024 / 1024:.2f} MB)")
    print(f"📊 LivePortrait Output Pfad: {lp_output}")
    
    # 7. MuseTalk‑kompatibles Re‑Encode: H.264 yuv420p, 25fps, faststart (Auflösung beibehalten!)
    print("🔧 Re-Encode (MuseTalk): 25 fps, yuv420p, faststart – originale Auflösung bleibt…")
    temp_final = f'{workspace}/idle.mp4'
    encode_cmd = [
        ENCODE_FFMPEG_BIN,
        '-y',
        '-i', lp_output,
        '-an',
        '-r', '25',
        '-c:v', 'libx264',
        '-preset', 'slow',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        # Profil/Level offen lassen für bessere Qualität/Kompatibilität
        '-movflags', '+faststart',
        temp_final,
    ]
    enc_res = subprocess.run(encode_cmd, capture_output=True, text=True)
    if enc_res.returncode != 0:
        raise RuntimeError("Dynamics encoding failed")
    if not running():
        return
    final_output = temp_final
    final_size = os.path.getsize(final_output)
    print(f"✅ Final (All‑I, stumm): {final_output}")
    print(f"📊 Final: {final_size} bytes ({final_size / 1024 / 1024:.2f} MB)")
    
    # Debug-Uploads in Firebase Storage (brain/hilfeLP/...) entfernt – Produktion ohne Zusatzdateien
    
    # 8. (OBSOLET) Atlas/Mask/ROI – deaktiviert
    print("🎨 Atlas/Mask/ROI: übersprungen (LivePortrait-Overlay nicht mehr genutzt)")
    
    # 9. Zusätzlich: 25 PNG‑Frames als ZIP für MuseTalk (frames-first)
    print("🧩 Erzeuge 25 PNG‑Frames + ZIP…")
    import shutil, zipfile, glob as _glob
    frames_dir = tempfile.mkdtemp(prefix="idle_frames_", dir=workspace)
    frames_pattern = f"{frames_dir}/frame_%03d.png"
    extract_cmd = [
        ENCODE_FFMPEG_BIN,
        '-y', '-v', 'error',
        '-i', final_output,
        '-vframes', '25',
        frames_pattern,
    ]
    ex_res = subprocess.run(extract_cmd, capture_output=True, text=True)
    if ex_res.returncode != 0:
        print("⚠️ Frame‑Extraktion fehlgeschlagen")
        frames_zip_path = None
        frame_files = []
    else:
        frame_files = sorted(_glob.glob(f"{frames_dir}/frame_*.png"))[:25]
        frames_zip_path = f"{workspace}/frames.zip"
        with zipfile.ZipFile(frames_zip_path, 'w', compression=zipfile.ZIP_STORED) as zf:
            for p in frame_files:
                zf.write(p, arcname=os.path.basename(p))
    
    # 9b. Pre-compute Latents für schnellen MuseTalk Cold Start (0.5s statt 7s!)
    print("🧠 Pre-compute VAE Latents für MuseTalk...")
    latents_path = None
    if not running():
        shutil.rmtree(frames_dir, ignore_errors=True)
        return
    if frame_files:
        try:
            from PIL import Image as PILImage
            import numpy as np
            latent_list = []
            for frame_path in frame_files:
                with PILImage.open(frame_path) as im:
                    arr = np.array(im.convert('RGB'))
                    # Normalize zu [0,1] tensor
                    img_tensor = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0).float() / 255.0
                    img_tensor = img_tensor.to(device)
                    # VAE encode (simple AutoEncoder-style, kein MuseTalk VAE nötig!)
                    # WICHTIG: Wir speichern nur die RGB Frames als Tensor (MuseTalk VAE läuft serverseitig)
                    latent_list.append(img_tensor.cpu())
            
            # Stack als Tensor und speichern
            latents_tensor = torch.cat(latent_list, dim=0)  # Shape: [25, 3, H, W]
            latents_path = f"{workspace}/latents.pt"
            torch.save(latents_tensor, latents_path)
            latents_size = os.path.getsize(latents_path)
            print(f"✅ Latents gespeichert: {latents_path} ({latents_size / 1024 / 1024:.2f} MB)")
        except Exception:
            print("⚠️ Latents-Generierung fehlgeschlagen")
            latents_path = None
    
    # Cleanup frames_dir
    shutil.rmtree(frames_dir, ignore_errors=True)

    def same_source(tx, current, order):
        previous = (current.get("dynamics") or {}).get(dynamics_id) or {}
        values = [current.get("avatarImageUrl"), (current.get("training") or {}).get("heroVideoUrl"),
                  previous.get("idleVideoUrl") or previous.get("video_url") or ""]
        digest = hashlib.sha256(json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
        return (current.get("userId") == uid and not current.get("deleting") and
                order.get("dynamicsSource", digest) == digest and not _account_erasing(db, uid, tx))

    # 10. ALLE Assets zu Firebase Storage hochladen
    @firestore.transactional
    def begin_upload(tx):
        order = receipt.get(transaction=tx).to_dict() or {}
        current = avatar_ref.get(transaction=tx).to_dict() or {}
        if order.get("state") != "trainingRunning":
            return False
        if not same_source(tx, current, order):
            raise RuntimeError("Training source unavailable")
        tx.update(receipt, {"uploadStarted": firestore.SERVER_TIMESTAMP})
        return True

    if not begin_upload(db.transaction()):
        return
    print(f"📤 Uploading ALLE Assets zu Firebase Storage...")
    
    # idle.mp4 (mit Download-Token, damit die Console einen klickbaren Link zeigt)
    output_dir = f"avatars/{avatar_id}/dynamics/{dynamics_id}/runs/{receipt.id}"
    idle_blob = bucket.blob(f"{output_dir}/idle.mp4")
    idle_token = str(uuid.uuid4())
    idle_blob.metadata = {'firebaseStorageDownloadTokens': idle_token}
    idle_blob.upload_from_filename(final_output, content_type='video/mp4')
    idle_blob.patch()
    idle_url = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{idle_blob.name.replace('/', '%2F')}?alt=media&token={idle_token}"
    
    # 10b. Extrahiere ersten Frame als Hero Image (für nahtlosen Übergang!)
    print("🖼️ Extrahiere ersten Frame als Hero Image...")
    hero_frame_path = f"{workspace}/hero_chunk.jpg"
    try:
        subprocess.run([
            'ffmpeg', '-y', '-i', final_output,
            '-vframes', '1', '-q:v', '2',  # Hohe Qualität JPEG
            hero_frame_path
        ], check=True, capture_output=True)
        print(f"✅ Hero Frame extrahiert: {os.path.getsize(hero_frame_path) / 1024:.1f} KB")
    except Exception:
        print("⚠️ Hero Frame Extraktion fehlgeschlagen")
        hero_frame_path = None
    
    # 10c. Schneide idle.mp4 in 3 Chunks für schnelleren Initial Load (Chunk1 lädt in 0.5s!)
    print("✂️ Schneide idle.mp4 in 3 Chunks...")
    chunk1_path = f"{workspace}/idle_chunk1.mp4"
    chunk2_path = f"{workspace}/idle_chunk2.mp4"
    chunk3_path = f"{workspace}/idle_chunk3.mp4"
    
    chunk_urls = {}
    try:
        # Chunk1: 0-2s (EXAKT geschnitten, re-encode für seamless transitions!)
        subprocess.run([
            'ffmpeg', '-y', '-i', final_output,
            '-ss', '0', '-t', '2', 
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18',
            '-g', '50', '-keyint_min', '50',  # Keyframe alle 2s bei 25fps
            '-an',  # Kein Audio (spart Zeit/Größe)
            chunk1_path
        ], check=True, capture_output=True)
        
        # Chunk2: 2-6s (EXAKT geschnitten)
        subprocess.run([
            'ffmpeg', '-y', '-i', final_output,
            '-ss', '2', '-t', '4',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18',
            '-g', '100', '-keyint_min', '100',  # Keyframe alle 4s bei 25fps
            '-an',
            chunk2_path
        ], check=True, capture_output=True)
        
        # Chunk3: 6-10s (EXAKT geschnitten)
        subprocess.run([
            'ffmpeg', '-y', '-i', final_output,
            '-ss', '6', '-t', '4',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18',
            '-g', '100', '-keyint_min', '100',
            '-an',
            chunk3_path
        ], check=True, capture_output=True)
        
        chunk_dir = f"{output_dir}/idle_chunks"
        if hero_frame_path and os.path.exists(hero_frame_path):
            h_blob = bucket.blob(f"{chunk_dir}/heroImage_chunk.jpg")
            h_token = str(uuid.uuid4())
            h_blob.metadata = {'firebaseStorageDownloadTokens': h_token}
            h_blob.upload_from_filename(hero_frame_path, content_type='image/jpeg')
            h_blob.patch()
            chunk_urls['heroImageChunkUrl'] = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{h_blob.name.replace('/', '%2F')}?alt=media&token={h_token}"
            print(f"✅ Hero Frame uploaded")
        
        c1_blob = bucket.blob(f"{chunk_dir}/idle_chunk1.mp4")
        c1_token = str(uuid.uuid4())
        c1_blob.metadata = {'firebaseStorageDownloadTokens': c1_token}
        c1_blob.upload_from_filename(chunk1_path, content_type='video/mp4')
        c1_blob.patch()
        chunk_urls['idleChunk1Url'] = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{c1_blob.name.replace('/', '%2F')}?alt=media&token={c1_token}"
        
        c2_blob = bucket.blob(f"{chunk_dir}/idle_chunk2.mp4")
        c2_token = str(uuid.uuid4())
        c2_blob.metadata = {'firebaseStorageDownloadTokens': c2_token}
        c2_blob.upload_from_filename(chunk2_path, content_type='video/mp4')
        c2_blob.patch()
        chunk_urls['idleChunk2Url'] = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{c2_blob.name.replace('/', '%2F')}?alt=media&token={c2_token}"
        
        c3_blob = bucket.blob(f"{chunk_dir}/idle_chunk3.mp4")
        c3_token = str(uuid.uuid4())
        c3_blob.metadata = {'firebaseStorageDownloadTokens': c3_token}
        c3_blob.upload_from_filename(chunk3_path, content_type='video/mp4')
        c3_blob.patch()
        chunk_urls['idleChunk3Url'] = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{c3_blob.name.replace('/', '%2F')}?alt=media&token={c3_token}"
        
        print(f"✅ 3 Chunks uploaded: {len(chunk_urls)} URLs")
        
        # Cleanup
        for chunk_path in [chunk1_path, chunk2_path, chunk3_path]:
            if os.path.exists(chunk_path):
                os.remove(chunk_path)
    except Exception:
        print("⚠️ Chunk-Generierung fehlgeschlagen")
        chunk_urls = {}
    
    # frames.zip (optional)
    frames_zip_url = None
    if frames_zip_path and os.path.exists(frames_zip_path):
        f_blob = bucket.blob(f"{output_dir}/frames.zip")
        f_token = str(uuid.uuid4())
        f_blob.metadata = {'firebaseStorageDownloadTokens': f_token}
        f_blob.upload_from_filename(frames_zip_path, content_type='application/zip')
        f_blob.patch()
        frames_zip_url = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{f_blob.name.replace('/', '%2F')}?alt=media&token={f_token}"
    
    # latents.pt (pre-computed für schnellen MuseTalk Cold Start!)
    latents_url = None
    if latents_path and os.path.exists(latents_path):
        l_blob = bucket.blob(f"{output_dir}/latents.pt")
        l_token = str(uuid.uuid4())
        l_blob.metadata = {'firebaseStorageDownloadTokens': l_token}
        l_blob.upload_from_filename(latents_path, content_type='application/octet-stream')
        l_blob.patch()
        latents_url = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{l_blob.name.replace('/', '%2F')}?alt=media&token={l_token}"
        print("✅ Latents uploaded")

    # (keine Uploads von atlas/mask/roi)
    
    print(f"✅ Uploaded ALLE Assets!")
    
    # 11. Firestore aktualisieren
    print(f"💾 Updating Firestore...")
    
    dynamics_data = {
        'generationRequestId': receipt.id,
        'idleVideoUrl': idle_url,
        **({'framesZipUrl': frames_zip_url} if frames_zip_url else {}),
        **({'latentsUrl': latents_url} if latents_url else {}),
        **chunk_urls,  # idleChunk1Url, idleChunk2Url, idleChunk3Url (für schnellen Initial Load)
        'parameters': parameters,
        'generatedAt': datetime.utcnow(),
        'status': 'ready'
    }
    
    @firestore.transactional
    def publish(tx):
        current = avatar_ref.get(transaction=tx).to_dict() or {}
        order = receipt.get(transaction=tx).to_dict() or {}
        if not same_source(tx, current, order) or order.get("state") != "trainingRunning":
            raise RuntimeError("Training reservation is no longer active")
        from google.cloud.firestore_v1.field_path import FieldPath
        field = FieldPath("dynamics", dynamics_id).to_api_repr()
        tx.update(avatar_ref, {field: dynamics_data})
        tx.update(receipt, {"providerStatus": "ready"})

    publish(db.transaction())
    
    print("🎉 Dynamics erfolgreich generiert!")
    
    # TensorRT Cache persistent speichern
    try:
        tensorrt_cache.commit()
    except Exception:
        print('Cache commit unavailable after publishing the result')
    
    return {
        'status': 'success',  # Flutter erwartet 'success'!
        'video_url': idle_url,  # Flutter erwartet 'video_url'!
        'avatar_id': avatar_id,
        'dynamics_id': dynamics_id,
        'idle_url': idle_url,  # Für Kompatibilität
    }


@app.function(image=image, min_containers=0, scaledown_window=20, secrets=[modal.Secret.from_name('firebase-credentials')])
@modal.asgi_app()
def api_generate_dynamics():
    """REST API Endpoint für Flutter App"""
    from fastapi import FastAPI, Request, HTTPException
    from fastapi.middleware.cors import CORSMiddleware
    
    web_app = FastAPI()
    
    # CORS aktivieren für Flutter Web
    web_app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],  # Für Produktion: Nur deine Domains
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    
    @web_app.post("/")
    async def generate(request: Request):
        data = await request.json()
        avatar_id = data.get("avatar_id")
        dynamics_id = data.get("dynamics_id", "basic")
        parameters = data.get("parameters", {})
        
        project, uid, request_id, ticket = (data.get(k) for k in ("project", "user_id", "request_id", "ticket"))
        if project not in ("hauau-dev", "hauau-prod") or not all(
            isinstance(value, str) and value and "/" not in value
            for value in (uid, avatar_id, request_id, dynamics_id, ticket)
        ):
            raise HTTPException(status_code=403, detail="Paid training request required")

        # Only the booking function knows this single-use ticket. Validate it
        # in the originating project before starting any GPU container.
        import hashlib
        import hmac
        from firebase_admin import firestore
        digest = hashlib.sha256(json.dumps([ticket], separators=(",", ":")).encode()).hexdigest()
        db, _ = _firebase(project)
        receipt = _order(db, uid, request_id)

        claim = uuid.uuid4().hex

        @firestore.transactional
        def reserve_dispatch(tx):
            order = receipt.get(transaction=tx).to_dict() or {}
            if (order.get("state") != "trainingRunning" or order.get("service") != "dynamics" or
                order.get("avatarId") != avatar_id or order.get("dynamicsId") != dynamics_id or
                order.get("dynamicsSettings", parameters) != parameters or
                not hmac.compare_digest(order.get("ticketHash", ""), digest) or _account_erasing(db, uid, tx)):
                raise HTTPException(status_code=403, detail="Invalid training reservation")
            if order.get("workerStarted") or order.get("dispatchAccepted"):
                return False
            previous = order.get("dispatchAt")
            # The booking service can only rotate the ticket and take over
            # this claim after the same 30 s lease (avatarTraining.ts).
            if order.get("dispatchClaim") and previous and (datetime.now(timezone.utc) - previous).total_seconds() < 30:
                raise HTTPException(status_code=503, detail="Dispatch in progress")
            tx.update(receipt, {"dispatchClaim": claim, "dispatchAt": firestore.SERVER_TIMESTAMP})
            return True

        @firestore.transactional
        def finish_dispatch(tx, accepted):
            order = receipt.get(transaction=tx).to_dict() or {}
            if order.get("dispatchClaim") != claim or order.get("state") != "trainingRunning":
                return False
            update = {"dispatchClaim": firestore.DELETE_FIELD, "dispatchAt": firestore.DELETE_FIELD}
            if accepted or order.get("workerStarted"):
                update["dispatchAccepted"] = firestore.SERVER_TIMESTAMP
            tx.update(receipt, update)
            return "dispatchAccepted" in update

        if reserve_dispatch(db.transaction()):
            try:
                await asyncio.to_thread(generate_dynamics.spawn, project, uid, request_id, avatar_id, dynamics_id, parameters)
            except Exception:
                # The worker may have claimed this order before the response
                # was lost. Its start transaction is the final execution gate.
                confirmed = finish_dispatch(db.transaction(), False)
            else:
                confirmed = finish_dispatch(db.transaction(), True)
            if not confirmed:
                raise HTTPException(status_code=503, detail="Dispatch unconfirmed")
        # Client zeigt Countdown und pollt Firestore auf Fertigstellung
        return {
            "status": "generating",
            "avatar_id": avatar_id,
            "dynamics_id": dynamics_id,
            "estimated_seconds": 120,
            "message": "Dynamics-Generierung gestartet"
        }
    
    return web_app


@app.function(image=image)
@modal.fastapi_endpoint(method="GET")
def check_secrets():
    """Keep the existing public URL for liveness only."""
    return {"app": "sunriza-dynamics", "status": "ok"}

#!/usr/bin/env python3
"""
Separates lokales Werkzeug für Dynamics. HTTP-Aufträge verwenden training_proxy.
"""

import sys
import os
import subprocess
import json
import re
import time
import uuid
from tempfile import TemporaryDirectory
from urllib.parse import quote
from pathlib import Path
from datetime import datetime, timezone
import firebase_admin
from firebase_admin import credentials, storage, firestore

# Service Account Key (lokal: service-account-key.json, Cloud: /secrets/)
SERVICE_ACCOUNT_KEY_PATHS = [
    Path(__file__).parent / "service-account-key.json",  # Lokal
    Path("/secrets/service-account-key.json"),  # Cloud Run Secret Mount
]
SERVICE_ACCOUNT_KEY = None
for path in SERVICE_ACCOUNT_KEY_PATHS:
    if path.exists():
        SERVICE_ACCOUNT_KEY = path
        break

def init_firebase():
    """Initialize Firebase Admin SDK"""
    if not firebase_admin._apps:
        # Cloud Run: nutze Default Credentials, lokal: nutze Service Account Key
        if SERVICE_ACCOUNT_KEY and SERVICE_ACCOUNT_KEY.exists():
            cred = credentials.Certificate(str(SERVICE_ACCOUNT_KEY))
            firebase_admin.initialize_app(cred)
        else:
            # Cloud Run / Production: Default Credentials
            firebase_admin.initialize_app()
    project = firebase_admin.get_app().project_id
    requested = os.getenv('GCLOUD_PROJECT') or os.getenv('GOOGLE_CLOUD_PROJECT')
    if project not in ('hauau-dev', 'hauau-prod') or (requested and requested != project):
        raise RuntimeError("Kein eindeutiges hauau-Projekt")
    return storage.bucket(f'{project}.firebasestorage.app'), firestore.client()


def _active_owner(db, avatar, tx=None):
    profile = avatar.to_dict() or {}
    owner = profile.get('userId')
    if not owner or profile.get('deleting') or profile.get('deletionReceipt'):
        return False
    if db.collection('accountErasures').document(owner).get(transaction=tx).exists:
        return False
    guard = db.collection('creditPackageOrders').document(owner).get(transaction=tx)
    return ((guard.to_dict() or {}).get('deletionUntil') or 0) <= time.time() * 1000


def _publish_idle(bucket, db, original, dynamics_id, parameters, filename):
    # Match the revocable Firebase URL format used by the regular worker.
    # A unique name cannot inherit the public ACL of an older output.
    ref = original.reference
    path = f'avatars/{ref.id}/dynamics/{dynamics_id}/runs/{uuid.uuid4().hex}/idle.mp4'
    blob = bucket.blob(path)
    token = str(uuid.uuid4())
    blob.metadata = {'firebaseStorageDownloadTokens': token}
    blob.cache_control = 'private, no-store'
    blob.upload_from_filename(filename, content_type='video/mp4', if_generation_match=0)
    url = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{quote(path, safe='')}?alt=media&token={token}"

    @firestore.transactional
    def commit(tx):
        current = ref.get(transaction=tx)
        if current.update_time != original.update_time or not _active_owner(db, current, tx):
            return False
        tx.update(ref, {f'dynamics.{dynamics_id}': {
            'idleVideoUrl': url, 'parameters': parameters,
            'generatedAt': datetime.now(timezone.utc), 'status': 'ready',
        }})
        return True

    if not commit(db.transaction()):
        # A changed profile must not receive the old result.
        blob.delete(if_generation_match=blob.generation)
        raise RuntimeError("Avatar wurde geändert oder ist nicht mehr verfügbar")
    return url

def generate_dynamics(avatar_id: str, dynamics_id: str, parameters: dict):
    """
    Generiere Dynamics für einen Avatar
    
    Args:
        avatar_id: Firestore avatar document ID
        dynamics_id: Name der Dynamics (z.B. 'basic', 'lachen')
        parameters: Dict mit driving_multiplier, scale, source_max_dim
    """
    if not re.fullmatch(r'[A-Za-z0-9_-]+', dynamics_id) or not avatar_id or '/' in avatar_id or avatar_id in ('.','..'):
        raise ValueError("Ungültige Kennung")
    bucket, db = init_firebase()
    
    # 1. Avatar-Daten laden
    avatar_ref = db.collection('avatars').document(avatar_id)
    avatar_doc = avatar_ref.get()
    
    if not avatar_doc.exists or not _active_owner(db, avatar_doc):
        raise RuntimeError("Avatar ist nicht verfügbar")

    with TemporaryDirectory(prefix="hauau-dynamics-") as work:
        final_output = _render_idle(avatar_doc.to_dict(), parameters, work)
        idle_url = _publish_idle(bucket, db, avatar_doc, dynamics_id, parameters, final_output)
    return {'avatar_id': avatar_id, 'dynamics_id': dynamics_id, 'idle_url': idle_url, 'status': 'ready'}


def _render_idle(avatar_data, parameters, work):
    liveportrait_path = os.environ['LIVEPORTRAIT_PATH']
    
    
    # 2. Hero-Image & Hero-Video laden
    hero_image_url = avatar_data.get('avatarImageUrl')
    hero_video_url = avatar_data.get('training', {}).get('heroVideoUrl')
    
    if not hero_image_url or not hero_video_url:
        raise Exception("Hero-Image oder Hero-Video fehlt")
    
    # 3. Assets herunterladen
    import requests
    
    hero_image_path = f'{work}/hero.jpg'
    hero_video_path = f'{work}/hero_video.mp4'
    
    print(f"📥 Lade Hero-Image...")
    resp = requests.get(hero_image_url, stream=True, timeout=60)
    resp.raise_for_status()
    with open(hero_image_path, 'wb') as f:
        for chunk in resp.iter_content(chunk_size=8192):
            f.write(chunk)
    
    print(f"📥 Lade Hero-Video...")
    resp = requests.get(hero_video_url, stream=True, timeout=60)
    resp.raise_for_status()
    with open(hero_video_path, 'wb') as f:
        for chunk in resp.iter_content(chunk_size=8192):
            f.write(chunk)
    
    # 4. Video trimmen (10 Sekunden)
    trimmed_video_path = f'{work}/trimmed.mp4'
    print(f"✂️ Trimme Video auf 10 Sekunden...")
    
    subprocess.run([
        'ffmpeg', '-i', hero_video_path,
        '-ss', '0', '-t', '10',
        '-c:v', 'copy', '-y', trimmed_video_path
    ], check=True, capture_output=True)
    
    # 5. LivePortrait starten
    print(f"🎬 Starte LivePortrait...")
    
    lp_output_dir = f'{work}/lp_output'
    os.makedirs(lp_output_dir, exist_ok=True)
    
    # Python-Interpreter: Verwende das aktuelle Python (aus venv oder System)
    python_executable = sys.executable
    
    
    lp_cmd = [
        python_executable,
        liveportrait_path,
        '-s', hero_image_path,
        '-d', trimmed_video_path,
        '-o', lp_output_dir,
        '--driving_multiplier', str(parameters.get('driving_multiplier', 0.41)),
        '--source-max-dim', str(parameters.get('source_max_dim', 1600)),
        '--scale', str(parameters.get('scale', 1.7)),
        '--animation-region', parameters.get('animation_region', 'all'),
    ]
    
    # Optional flags
    if parameters.get('flag_normalize_lip', True):
        lp_cmd.append('--flag-normalize-lip')
    
    if parameters.get('flag_pasteback', True):
        lp_cmd.append('--flag-pasteback')
    
    env = os.environ.copy()
    env['PYTORCH_ENABLE_MPS_FALLBACK'] = '1'
    
    subprocess.run(lp_cmd, env=env, check=True, capture_output=False)
    
    # 6. Output-Video finden
    output_files = list(Path(lp_output_dir).glob('*.mp4'))
    if not output_files:
        raise Exception("LivePortrait Output nicht gefunden")
    
    lp_output = str(output_files[0])
    
    # 7. H.264 Konvertierung + Crossfade (ohne Audio!)
    print(f"🔄 Konvertiere zu H.264 + Crossfade...")
    
    temp_output = f'{work}/temp.mp4'
    final_output = f'{work}/idle.mp4'
    
    # Schritt 1: H.264 ohne Audio
    subprocess.run([
        'ffmpeg', '-i', lp_output,
        '-an',  # Kein Audio!
        '-c:v', 'libx264',
        '-preset', 'slow',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-y', temp_output
    ], check=True, capture_output=True)
    
    # Schritt 2: Crossfade
    duration_result = subprocess.run([
        'ffprobe', '-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', temp_output
    ], capture_output=True, text=True, check=True)
    
    duration = float(duration_result.stdout.strip())
    offset = duration - 1.0
    
    subprocess.run([
        'ffmpeg', '-i', temp_output,
        '-filter_complex',
        f'[0:v]split[main][dup];[dup]trim=start=0:duration=1.0,setpts=PTS-STARTPTS[start];[main][start]xfade=transition=fade:duration=1.0:offset={offset}',
        '-y', final_output
    ], check=True, capture_output=True)
    return final_output

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print("Usage: python generate_dynamics_endpoint.py <avatar_id> <dynamics_id> [driving_multiplier] [scale] [source_max_dim]")
        sys.exit(1)
    
    avatar_id = sys.argv[1]
    dynamics_id = sys.argv[2]
    
    parameters = {
        'driving_multiplier': float(sys.argv[3]) if len(sys.argv) > 3 else 0.41,
        'scale': float(sys.argv[4]) if len(sys.argv) > 4 else 1.7,
        'source_max_dim': int(sys.argv[5]) if len(sys.argv) > 5 else 1600,
    }
    
    result = generate_dynamics(avatar_id, dynamics_id, parameters)
    print(json.dumps({'status': result['status']}))


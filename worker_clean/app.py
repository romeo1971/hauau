import os
import hashlib
import time
from uuid import uuid4
import firebase_admin
from firebase_admin import auth, firestore
from flask import Flask, request, jsonify
import requests

app = Flask(__name__)
try:
    firebase_admin.get_app()
except ValueError:
    firebase_admin.initialize_app()


def claim_import(uid, avatar_id, index, document_id):
    db = firestore.client()
    root = db.collection("avatars").document(avatar_id)
    marker = root.collection("imports").document("worker-" + document_id)

    claim = uuid4().hex

    @firestore.transactional
    def release(tx):
        if (marker.get(transaction=tx).to_dict() or {}).get("claim") == claim:
            tx.delete(marker)

    @firestore.transactional
    def reserve(tx):
        now = int(time.time() * 1000)
        avatar = root.get(transaction=tx).to_dict() or {}
        if avatar.get("userId") != uid or avatar.get("deleting"):
            return None, 403
        if db.collection("accountErasures").document(uid).get(transaction=tx).exists:
            return None, 403
        orders = db.collection("creditPackageOrders").document(uid).get(transaction=tx).to_dict() or {}
        if orders.get("deletionUntil", 0) > now:
            return None, 403
        if (marker.get(transaction=tx).to_dict() or {}).get("until", 0) > now:
            return None, 409
        # The lease covers the Gunicorn timeout. Keep the destination for
        # erasure even if a provider accepted a write but the response was lost.
        tx.set(marker, {"until": now + 300_000, "claim": claim})
        tx.set(root.collection("memorySources").document("account-documents"),
               {"uid": uid, "removeIndexes": firestore.ArrayUnion([index])}, merge=True)
        return lambda: release(db.transaction()), 200

    return reserve(db.transaction())


@app.route("/", methods=["POST"])
def process():
    authorization = request.headers.get("Authorization", "")
    if not authorization.startswith("Bearer "):
        return jsonify(error="Unauthorized"), 401
    try:
        claims = auth.verify_id_token(authorization[7:], check_revoked=True)
    except Exception:
        return jsonify(error="Unauthorized"), 401
    release = None
    try:
        body = request.get_json(silent=True)
        if not isinstance(body, dict) or not all(isinstance(body.get(k), str) for k in ("user_id", "avatar_id", "full_text")):
            return jsonify(error="Invalid input"), 400
        user_id = (body.get("user_id") or "").strip()
        avatar_id = (body.get("avatar_id") or "").strip()
        full_text = (body.get("full_text") or "").strip()
        
        if not user_id or not avatar_id or not full_text:
            return jsonify({"error": "missing fields"}), 400

        if claims.get("uid") != user_id or claims.get("firebase", {}).get("sign_in_provider") == "anonymous" or "/" in avatar_id:
            return jsonify(error="Forbidden"), 403
        index_name = os.getenv("PINECONE_GLOBAL_INDEX", "sunriza26-avatar-data")
        source = body.get("source", "app")
        if not isinstance(source, str):
            return jsonify(error="Invalid input"), 400
        doc_id = hashlib.sha256((source + "\x00" + full_text).encode()).hexdigest()
        release, status = claim_import(user_id, avatar_id, index_name, doc_id)
        if not release:
            return jsonify(error="Import unavailable"), status

        # Simple chunking (max 3000 chars per chunk)
        chunks = []
        idx = 0
        for i in range(0, len(full_text), 3000):
            chunks.append({"index": idx, "text": full_text[i:i+3000]})
            idx += 1

        MISTRAL_KEY = os.getenv("MISTRAL_API_KEY", "").strip()
        PINECONE_KEY = os.getenv("PINECONE_API_KEY", "").strip()
        
        if not MISTRAL_KEY or not PINECONE_KEY:
            return jsonify({"error": "API keys missing"}), 500

        namespace = f"{user_id}_{avatar_id}"
        host_resp = requests.get(
            f"https://api.pinecone.io/indexes/{index_name}",
            headers={"Api-Key": PINECONE_KEY},
            timeout=15
        )
        if host_resp.status_code != 200:
            return jsonify({"error": "pinecone host lookup failed"}), 500
        
        host = host_resp.json().get("host")
        if not host:
            return jsonify({"error": "no pinecone host"}), 500

        created_at = int(time.time() * 1000)
        total = 0

        # Process in small batches
        BATCH = 1
        for i in range(0, len(chunks), BATCH):
            batch = chunks[i:i+BATCH]
            texts = [c["text"] for c in batch]
            
            # Get embeddings
            emb_resp = requests.post(
                "https://api.mistral.ai/v1/embeddings",
                headers={
                    "Authorization": f"Bearer {MISTRAL_KEY}",
                    "Content-Type": "application/json"
                },
                json={"model": os.getenv("MISTRAL_EMBED_MODEL", "mistral-embed"), "input": texts},
                timeout=30
            )
            if emb_resp.status_code != 200:
                return jsonify({"error": "Embedding unavailable"}), 500
            
            emb_data = emb_resp.json()
            
            # Upsert to Pinecone
            vectors = []
            for j, chunk in enumerate(batch):
                vec = emb_data["data"][j]["embedding"]
                # Auf 1536 Dimension bringen (Padding/Truncation) für bestehenden Index
                target_dim = int(os.getenv("EMB_DIM", "1536"))
                if len(vec) > target_dim:
                    vec = vec[:target_dim]
                elif len(vec) < target_dim:
                    vec = vec + [0.0] * (target_dim - len(vec))
                vectors.append({
                    "id": f"{avatar_id}-{doc_id}-{chunk['index']}",
                    "values": vec,
                    "metadata": {
                        "text": chunk["text"],
                        "user_id": user_id,
                        "avatar_id": avatar_id,
                        "chunk_index": chunk["index"],
                        "doc_id": doc_id,
                        "created_at": created_at,
                        "source": body.get("source", "app")
                    }
                })
            
            up_resp = requests.post(
                f"https://{host}/vectors/upsert",
                headers={
                    "Api-Key": PINECONE_KEY,
                    "Content-Type": "application/json"
                },
                json={"namespace": namespace, "vectors": vectors},
                timeout=30
            )
            if up_resp.status_code != 200:
                return jsonify({"error": "Import failed"}), 500
            
            total += len(vectors)
            # Clear memory
            del vectors, emb_data, texts

        return jsonify({"ok": True, "inserted": total, "namespace": namespace}), 200

    except Exception:
        return jsonify(error="Import failed"), 500
    finally:
        if release is not None:
            release()


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8080")))








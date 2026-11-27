import os
from flask import Flask, request, jsonify
from owner_access import access_status
from memory_import import ImportConflict, ImportPending, InvalidImport, import_text

app = Flask(__name__)


@app.post("/task")
def process_task():
    try:
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            raise InvalidImport("Invalid request")
        status = access_status(request.headers.get("Authorization", ""), body)
        if status != 200:
            return jsonify(error="Avatar access denied"), status
        result = {"ok": True, "msg": "dry_run"} if body.get("dry_run") else import_text(body, worker=True)
        return jsonify(result)
    except ImportPending:
        return jsonify(status="pending", ok=False), 202, {"Retry-After": "2"}
    except ImportConflict as error:
        return jsonify(error=str(error)), 409
    except InvalidImport as error:
        return jsonify(error=str(error)), 400
    except Exception:
        return jsonify(error="Memory import incomplete; retry"), 503


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8080")))

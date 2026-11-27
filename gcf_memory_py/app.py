import os
from flask import Flask, request, jsonify
import requests
from memory_import import InvalidImport, parse_input

app = Flask(__name__)


@app.after_request
def add_cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    return resp


@app.route("/", methods=["POST", "OPTIONS"])
@app.route("/avatar/memory/insert", methods=["POST", "OPTIONS"])
def memory_insert():
    if request.method == "OPTIONS":
        return "", 204
    body = request.get_json(silent=True)
    if not request.headers.get("Authorization", "").startswith("Bearer "):
        return jsonify(error="Firebase sign-in required"), 401
    if not isinstance(body, dict):
        return jsonify(error="Invalid request"), 400
    try:
        if not body.get("dry_run"):
            parse_input(body)
        result = requests.post(os.environ["WORKER_URL"],
                               headers={"Authorization": request.headers["Authorization"]},
                               json=body, timeout=85, allow_redirects=False)
        if result.status_code == 202:
            return jsonify(status="pending", ok=False), 202, {"Retry-After": "2"}
        if result.status_code != 200:
            status = result.status_code if result.status_code in (400, 401, 403, 409) else 503
            return jsonify(error="Memory import incomplete"), status
        data = result.json()
        if data.get("ok") is not True:
            raise ValueError("Unconfirmed worker response")
        return jsonify(data)
    except InvalidImport as error:
        return jsonify(error=str(error)), 400
    except requests.ReadTimeout:
        # The worker may already have accepted the POST. Its receipt serializes any retry.
        return jsonify(status="pending", ok=False), 202, {"Retry-After": "2"}
    except (requests.RequestException, ValueError, KeyError):
        return jsonify(error="Worker unavailable"), 503


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8080")))

import json
import functions_framework
from owner_access import access_status
from memory_import import ImportConflict, ImportPending, InvalidImport, import_text


@functions_framework.http
def memory_insert(request):
    headers = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS",
               "Access-Control-Allow-Headers": "Content-Type, Authorization", "Content-Type": "application/json"}
    if request.method == "OPTIONS":
        return "", 204, headers
    if request.method != "POST":
        return json.dumps({"error": "Method not allowed"}), 405, headers
    try:
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            raise InvalidImport("Invalid request")
        status = access_status(request.headers.get("Authorization", ""), body)
        if status != 200:
            return json.dumps({"error": "Avatar access denied"}), status, headers
        result = {"ok": True, "msg": "dry_run"} if body.get("dry_run") else import_text(body)
        return json.dumps(result), 200, headers
    except ImportPending:
        return json.dumps({"status": "pending", "ok": False}), 202, {**headers, "Retry-After": "2"}
    except ImportConflict as error:
        return json.dumps({"error": str(error)}), 409, headers
    except InvalidImport as error:
        return json.dumps({"error": str(error)}), 400, headers
    except Exception:
        return json.dumps({"error": "Memory import incomplete; retry"}), 503, headers

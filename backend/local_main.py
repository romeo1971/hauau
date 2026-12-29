"""Local development entry. Keep the extra video routes out of the Docker image."""
from app.main import app
from main import generate_dynamics, root, trim_video

# The shared app already handles health and the voice list.
app.add_api_route("/", root, methods=["GET"])
app.add_api_route("/generate-dynamics", generate_dynamics, methods=["POST"])
app.add_api_route("/trim-video", trim_video, methods=["POST"])

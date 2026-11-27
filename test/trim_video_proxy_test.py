import base64
import json
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException
from starlette.requests import Request

from backend.main import TrimVideoRequest, trim_video


class TrimProxyTest(unittest.TestCase):
    payload = TrimVideoRequest(video_url="gs://demo/videos/sample.mp4", start_time=0, end_time=1)

    def request(self, project=None):
        headers = []
        if project:
            audience = base64.urlsafe_b64encode(json.dumps({"aud": project}).encode()).decode().rstrip("=")
            headers.append((b"authorization", ("Bearer test." + audience + ".fixture").encode()))
        return Request({"type": "http", "headers": headers})

    @patch("backend.main.requests.post")
    def test_only_known_projects_receive_the_original_request(self, post):
        post.return_value = Mock(status_code=200, headers={"Content-Type": "video/mp4"}, content=b"clip")
        for project in ("hauau-dev", "hauau-prod"):
            request = self.request(project)
            result = trim_video(self.payload, request)
            self.assertEqual(result.body, b"clip")
            self.assertEqual(result.media_type, "video/mp4")
            post.assert_called_with(f"https://us-central1-{project}.cloudfunctions.net/trimVideo",
                                    headers={"Authorization": request.headers["authorization"]},
                                    json={"video_url": self.payload.video_url, "start_time": 0, "end_time": 1},
                                    allow_redirects=False, timeout=185)

    @patch("backend.main.requests.post")
    def test_denials_and_upstream_redirects(self, post):
        for project, status in [(None, 401), ("demo-other", 403)]:
            with self.assertRaises(HTTPException) as exc:
                trim_video(self.payload, self.request(project))
            self.assertEqual(exc.exception.status_code, status)
        post.assert_not_called()
        for upstream, status in [(403, 403), (302, 502)]:
            post.return_value = Mock(status_code=upstream)
            with self.assertRaises(HTTPException) as exc:
                trim_video(self.payload, self.request("hauau-dev"))
            self.assertEqual(exc.exception.status_code, status)
        self.assertFalse(post.call_args.kwargs["allow_redirects"])

"""Smoke test for the ComfyUI nodes against a stub Forge server.

Validates that the nodes submit with the account key, poll, download, and
cache, without ComfyUI, torch, or a live network. The IMAGE path is exercised with a plain numpy array
(the node accepts anything array-like). Run:
    python -m unittest integrations/comfyui/three_ws_nodes/test_nodes.py
"""

from __future__ import annotations

import json
import os
import sys
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

# Import the node module as part of its package so its relative import
# (`from .three_ws_client import ...`) resolves the same way ComfyUI loads it.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from three_ws_nodes import nodes  # noqa: E402


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        st = self.server.state
        p = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(p.query, keep_blank_values=True)
        st.setdefault("get_keys", []).append(
            (self.headers.get("authorization"), self.headers.get("x-forge-provider-key"))
        )
        if p.path == "/api/forge" and "job" in q:
            if st.get("poll_redirect"):
                self.send_response(302)
                self.send_header("location", st["poll_redirect"] + self.path)
                self.send_header("content-length", "0")
                self.end_headers()
                return
            return self._send(200, {"job_id": q["job"][0], "status": "done", "glb_url": st["glb_url"]})
        if p.path == "/_glb":
            data = b"glb-bytes"
            self.send_response(200)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return self._send(404, {"error": "nf"})

    def do_POST(self):
        st = self.server.state
        length = int(self.headers.get("content-length", 0))
        self.rfile.read(length)
        p = urllib.parse.urlparse(self.path)
        # Mirrors the live gate: making or uploading needs an account.
        st.setdefault("auth", []).append(self.headers.get("authorization"))
        if not (self.headers.get("authorization") or "").startswith("Bearer "):
            return self._send(401, {"error": "sign_in_required", "message": "Sign in to make a 3D model."})
        if p.path == "/api/forge-upload":
            host = f"http://127.0.0.1:{self.server.server_address[1]}"
            return self._send(200, {
                "upload_url": f"{host}/_put",
                "public_url": "https://cdn.example/y.png",
                "headers": {"content-type": "image/png"},
            })
        if p.path == "/api/forge":
            st["submits"] += 1
            return self._send(200, {"job_id": "j1", "status": "queued"})
        return self._send(404, {"error": "nf"})

    def do_PUT(self):
        length = int(self.headers.get("content-length", 0))
        self.rfile.read(length)
        self.send_response(200)
        self.send_header("content-length", "0")
        self.end_headers()


class NodesTest(unittest.TestCase):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), _Handler)
        port = self.server.server_address[1]
        self.server.state = {"glb_url": f"http://127.0.0.1:{port}/_glb", "submits": 0}
        self.base = f"http://127.0.0.1:{port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_text_to_3d_node(self):
        node = nodes.ThreeWSTextTo3D()
        glb_path, status = node.generate(
            "a unique prompt for caching test 9921", "draft", "image", "auto", "1:1", api_url=self.base, api_key="sk_comfy"
        )
        self.assertTrue(os.path.isfile(glb_path))
        self.assertEqual(status, "done")
        with open(glb_path, "rb") as fh:
            self.assertEqual(fh.read(), b"glb-bytes")
        # Second identical call hits the on-disk cache, no new submit.
        before = self.server.state["submits"]
        _, status2 = node.generate(
            "a unique prompt for caching test 9921", "draft", "image", "auto", "1:1", api_url=self.base, api_key="sk_comfy"
        )
        self.assertEqual(status2, "cached")
        self.assertEqual(self.server.state["submits"], before)
        os.remove(glb_path)

    def test_image_to_3d_node(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy not available")
        img = np.zeros((1, 4, 4, 3), dtype="float32")
        node = nodes.ThreeWSImageTo3D()
        glb_path, status = node.generate(img, "draft", "image", "auto", prompt="", api_url=self.base, api_key="sk_comfy")
        self.assertTrue(os.path.isfile(glb_path))
        self.assertEqual(status, "done")
        self.assertEqual(self.server.state["auth"], ["Bearer sk_comfy", "Bearer sk_comfy"])
        os.remove(glb_path)

    def test_api_key_input_falls_back_to_the_environment(self):
        env = {"THREE_WS_API_KEY": "sk_env_comfy", "THREE_WS_BASE_URL": self.base + "/"}
        with mock.patch.dict(os.environ, env):
            glb_path, _ = nodes.ThreeWSTextTo3D().generate(
                "an env keyed prompt 5531", "draft", "image", "auto", "1:1", api_url=self.base
            )
        self.assertEqual(self.server.state["auth"], ["Bearer sk_env_comfy"])
        os.remove(glb_path)

    def test_environment_key_is_not_sent_to_an_address_from_the_workflow(self):
        runs = [
            lambda: nodes.ThreeWSTextTo3D().generate(
                "a workflow address prompt 3318", "draft", "image", "auto", "1:1", api_url=self.base
            ),
            lambda: nodes.ThreeWSImageTo3D().generate(
                None, "draft", "image", "auto", api_url=self.base
            ),
        ]
        with mock.patch.dict(os.environ, {"THREE_WS_API_KEY": "sk_env_comfy"}), mock.patch.object(
            nodes, "_image_tensor_to_png", return_value=b"png"
        ):
            os.environ.pop("THREE_WS_BASE_URL", None)
            for run in runs:
                self.server.state["auth"] = []
                with self.assertRaises(RuntimeError) as ctx:
                    run()
                self.assertEqual(self.server.state["auth"], [None])
                self.assertIn("THREE_WS_BASE_URL", str(ctx.exception))

    def test_environment_key_only_goes_to_known_addresses(self):
        env = {"THREE_WS_API_KEY": "sk_env_comfy", "THREE_WS_BASE_URL": "http://localhost:3000/"}
        known = ["", "  ", "https://three.ws", " https://Three.ws/ ", "http://localhost:3000"]
        other = [
            "http://three.ws",
            "https://three.ws:8443",
            "https://three.ws.example.com",
            "https://three.ws@example.com",
            "https://example.com@three.ws",
            "https://three.ws\\@example.com",
            "https://example.com/three.ws",
            "https://example.com#https://three.ws",
            "http://localhost:3001",
            "https://[three.ws",
            "three.ws",
        ]
        with mock.patch.dict(os.environ, env):
            for url in known:
                self.assertEqual(nodes._client(url, "").api_key, "sk_env_comfy", url)
            for url in other:
                self.assertIsNone(nodes._client(url, "").api_key, url)
                self.assertEqual(nodes._client(url, "", "sk_typed").api_key, "sk_typed", url)
            # An unset or malformed address in the environment adds nothing.
            for value in ("", "localhost", "https://[bad"):
                os.environ["THREE_WS_BASE_URL"] = value
                for url in ("example.com", "https://[bad", "https://example.com"):
                    self.assertIsNone(nodes._client(url, "").api_key, (value, url))

    def test_keys_do_not_follow_a_redirect_to_another_host(self):
        other = HTTPServer(("127.0.0.1", 0), _Handler)
        other.state = {"glb_url": self.server.state["glb_url"], "submits": 0}
        thread = threading.Thread(target=other.serve_forever, daemon=True)
        thread.start()
        self.server.state["poll_redirect"] = f"http://127.0.0.1:{other.server_address[1]}"
        try:
            glb_path, _ = nodes.ThreeWSTextTo3D().generate(
                "a redirected poll prompt 6204", "draft", "geometry", "auto", "1:1",
                api_url=self.base, provider_key="pk_comfy", api_key="sk_comfy",
            )
        finally:
            other.shutdown()
            other.server_close()
            thread.join(timeout=2)
        self.assertEqual(self.server.state["get_keys"][0], ("Bearer sk_comfy", "pk_comfy"))
        self.assertEqual(other.state["get_keys"], [(None, None)])
        os.remove(glb_path)

    def test_without_a_key_the_node_says_how_to_get_one(self):
        old = os.environ.pop("THREE_WS_API_KEY", None)
        try:
            with self.assertRaises(RuntimeError) as ctx:
                nodes.ThreeWSTextTo3D().generate(
                    "an anonymous prompt 7710", "draft", "image", "auto", "1:1", api_url=self.base
                )
        finally:
            if old is not None:
                os.environ["THREE_WS_API_KEY"] = old
        self.assertIn("THREE_WS_API_KEY", str(ctx.exception))
        self.assertIn("/dashboard/api-keys", str(ctx.exception))
        self.assertEqual(self.server.state["submits"], 0)

    def test_node_mappings(self):
        self.assertIn("ThreeWSTextTo3D", nodes.NODE_CLASS_MAPPINGS)
        self.assertIn("ThreeWSImageTo3D", nodes.NODE_CLASS_MAPPINGS)
        for cls in (nodes.ThreeWSTextTo3D, nodes.ThreeWSImageTo3D):
            self.assertIn("api_key", cls.INPUT_TYPES()["optional"])
        self.assertEqual(nodes.NODE_DISPLAY_NAME_MAPPINGS["ThreeWSTextTo3D"], "three.ws Text→3D")


if __name__ == "__main__":
    unittest.main()

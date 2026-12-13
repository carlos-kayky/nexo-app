"""Testes de PWA (manifest, ícones, Service Worker) e autenticação/sincronização."""

import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from backend import api, auth, db

ROOT_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT_DIR / "static"


class TestPwaAssetsAndAuth(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test_pwa_auth.db"
        db.init_db(self.db_path, seed_demo=True)

    def tearDown(self) -> None:
        self.tmp_dir.cleanup()

    def call_api(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        headers: dict | None = None,
        remote_mode: bool = False,
        is_https: bool = False,
    ):
        raw = json.dumps(body).encode("utf-8") if body is not None else b""
        status, resp_headers, resp_bytes = api.dispatch(
            method,
            path,
            raw,
            self.db_path,
            headers=headers,
            remote_mode=remote_mode,
            is_https=is_https,
        )
        data = json.loads(resp_bytes.decode("utf-8")) if "application/json" in resp_headers.get("Content-Type", "") else resp_bytes
        return status, resp_headers, data

    def test_manifest_icons_and_service_worker_exist(self) -> None:
        manifest_path = STATIC_DIR / "manifest.json"
        sw_path = STATIC_DIR / "sw.js"
        self.assertTrue(manifest_path.is_file())
        self.assertTrue(sw_path.is_file())

        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest["name"], "Nexo")
        self.assertEqual(manifest["short_name"], "Nexo")
        self.assertEqual(manifest["display"], "standalone")
        self.assertGreaterEqual(len(manifest["icons"]), 3)

        for icon in manifest["icons"]:
            rel = icon["src"].lstrip("/")
            icon_file = STATIC_DIR / rel
            self.assertTrue(icon_file.is_file(), f"Ícone ausente: {icon_file}")
            if icon["type"] == "image/png":
                with Image.open(icon_file) as im:
                    w, h = im.size
                    expected = int(icon["sizes"].split("x")[0])
                    self.assertEqual((w, h), (expected, expected))

        # Confirma arquivos de marca e Design System NEXO
        for asset_rel in (
            "styles/design-system.css",
            "styles/app.css",
            "assets/brand/nexo-symbol.svg",
            "assets/brand/nexo-symbol-dark.svg",
            "assets/brand/nexo-logo-primary.svg",
            "assets/brand/nexo-logo-dark.svg",
            "assets/brand/nexo-logo-mono.svg",
            "assets/brand/nexo-favicon.svg",
            "assets/brand/nexo-symbol.png",
            "assets/brand/nexo-logo-primary.png",
            "assets/brand/nexo-logo-dark.png",
        ):
            self.assertTrue((STATIC_DIR / asset_rel).is_file(), f"Ativo de marca ausente: {asset_rel}")

        sw_content = sw_path.read_text(encoding="utf-8")
        self.assertIn("CLEAR_API_CACHE", sw_content)
        self.assertIn("/styles/design-system.css", sw_content)
        self.assertIn("/js/icons.js", sw_content)
        self.assertIn("/js/views/more.js", sw_content)
        self.assertIn("/js/views/settings.js", sw_content)

    def test_remote_mode_requires_auth_and_full_session_lifecycle(self) -> None:
        # Saúde sempre acessível
        st_h, _, health = self.call_api("GET", "/api/health", remote_mode=True)
        self.assertEqual(st_h, 200)
        self.assertEqual(health["status"], "ok")

        # Em modo remoto sem login, rotas protegidas retornam 401
        st_unauth, _, err = self.call_api("GET", "/api/clients", remote_mode=True)
        self.assertEqual(st_unauth, 401)
        self.assertTrue(err["auth_required"])

        # Setup rejeita senha curta
        st_short, _, _ = self.call_api(
            "POST",
            "/api/auth/setup",
            {"username": "consultor", "password": "123"},
            remote_mode=True,
        )
        self.assertEqual(st_short, 400)

        # Setup válido cria usuário e emite cookie HttpOnly
        st_setup, h_setup, setup_res = self.call_api(
            "POST",
            "/api/auth/setup",
            {"username": "consultor", "password": "SenhaForte123"},
            remote_mode=True,
            is_https=True,
        )
        self.assertEqual(st_setup, 201)
        self.assertEqual(setup_res["username"], "consultor")
        cookie_hdr = h_setup.get("Set-Cookie", "")
        self.assertIn("HttpOnly", cookie_hdr)
        self.assertIn("SameSite=Lax", cookie_hdr)
        self.assertIn("Secure", cookie_hdr)

        # Verifica no banco que a senha não foi armazenada em texto puro
        with db.get_conn(self.db_path) as conn:
            u = conn.execute("SELECT password_hash, salt FROM users WHERE username = 'consultor'").fetchone()
            self.assertNotIn("SenhaForte123", u["password_hash"])
            self.assertEqual(len(u["salt"]), 32)

        # Login incorreto falha com 401
        st_bad, _, _ = self.call_api(
            "POST",
            "/api/auth/login",
            {"username": "consultor", "password": "errada"},
            remote_mode=True,
        )
        self.assertEqual(st_bad, 401)

        # Login correto emite novo cookie de sessão válido
        st_ok, h_login, _ = self.call_api(
            "POST",
            "/api/auth/login",
            {"username": "consultor", "password": "SenhaForte123"},
            remote_mode=True,
        )
        self.assertEqual(st_ok, 200)
        session_cookie = h_login["Set-Cookie"].split(";")[0]

        # Com cookie: cria cliente (simulando mobile) e confirma no mesmo banco (simulando desktop)
        st_create, _, created = self.call_api(
            "POST",
            "/api/clients",
            {"name": "Cliente Sync Mobile", "phone": "(11) 97777-1122", "product_interest": "Consignado"},
            headers={"Cookie": session_cookie},
            remote_mode=True,
        )
        self.assertEqual(st_create, 201)
        cid = created["client"]["id"]

        st_list, _, listed = self.call_api(
            "GET",
            "/api/clients?q=Cliente%20Sync%20Mobile",
            headers={"Cookie": session_cookie},
            remote_mode=False,
        )
        self.assertEqual(st_list, 200)
        self.assertTrue(any(c["id"] == cid for c in listed["clients"]))

        # Logout revoga sessão no banco
        st_out, _, _ = self.call_api(
            "POST",
            "/api/auth/logout",
            headers={"Cookie": session_cookie},
            remote_mode=True,
        )
        self.assertEqual(st_out, 200)

        st_after, _, _ = self.call_api(
            "GET",
            "/api/clients",
            headers={"Cookie": session_cookie},
            remote_mode=True,
        )
        self.assertEqual(st_after, 401)

        # Troca de senha exige senha atual válida e revoga sessões antigas
        st_relogin, h_relogin, _ = self.call_api(
            "POST",
            "/api/auth/login",
            {"username": "consultor", "password": "SenhaForte123"},
            remote_mode=True,
        )
        self.assertEqual(st_relogin, 200)
        relogin_cookie = h_relogin["Set-Cookie"].split(";")[0]

        st_wrong_cur, _, _ = self.call_api(
            "POST",
            "/api/auth/setup",
            {"username": "consultor", "current_password": "Errada123", "password": "NovaSenhaForte9"},
            headers={"Cookie": relogin_cookie},
            remote_mode=True,
        )
        self.assertEqual(st_wrong_cur, 401)

        st_changed, _, _ = self.call_api(
            "POST",
            "/api/auth/setup",
            {"username": "consultor", "current_password": "SenhaForte123", "password": "NovaSenhaForte9"},
            headers={"Cookie": relogin_cookie},
            remote_mode=True,
        )
        self.assertEqual(st_changed, 201)

        # Sessão anterior é invalidada após troca de senha
        st_old_sess, _, _ = self.call_api(
            "GET",
            "/api/clients",
            headers={"Cookie": relogin_cookie},
            remote_mode=True,
        )
        self.assertEqual(st_old_sess, 401)

        # Senha antiga não entra mais; nova senha entra
        st_old_pwd, _, _ = self.call_api(
            "POST",
            "/api/auth/login",
            {"username": "consultor", "password": "SenhaForte123"},
            remote_mode=True,
        )
        self.assertEqual(st_old_pwd, 401)

        st_new_pwd, _, _ = self.call_api(
            "POST",
            "/api/auth/login",
            {"username": "consultor", "password": "NovaSenhaForte9"},
            remote_mode=True,
        )
        self.assertEqual(st_new_pwd, 200)

    def test_vercel_security_headers_and_csp(self) -> None:
        vercel_cfg = json.loads((ROOT_DIR / "vercel.json").read_text(encoding="utf-8"))
        global_rule = next(
            (h for h in vercel_cfg.get("headers", []) if h.get("source") == "/(.*)"),
            None,
        )
        self.assertIsNotNone(global_rule)
        hdrs = {item["key"]: item["value"] for item in global_rule["headers"]}
        self.assertIn("Content-Security-Policy", hdrs)
        self.assertIn("Strict-Transport-Security", hdrs)
        self.assertIn("Permissions-Policy", hdrs)
        self.assertEqual(hdrs.get("X-Frame-Options"), "DENY")
        self.assertEqual(hdrs.get("X-Content-Type-Options"), "nosniff")
        self.assertIn("https://putbbibxwrdriahwaecf.supabase.co", hdrs["Content-Security-Policy"])
        self.assertIn("frame-ancestors 'none'", hdrs["Content-Security-Policy"])


if __name__ == "__main__":
    unittest.main()

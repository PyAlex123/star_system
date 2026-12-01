"""Сборка интерфейса на React: теги входа из manifest.json (backend/assets.py::bundle_tags),
подпуть, кеш, понятная ошибка без сборки. Работает на учебном manifest — Node для этих тестов не нужен."""
import json
import os

import pytest

from backend import assets, config, main


@pytest.fixture
def dist(tmp_path, monkeypatch):
    """Учебная сборка: вход ui подключает общий кусок vendor, тот — ещё один."""
    root = tmp_path / "dist"
    (root / ".vite").mkdir(parents=True)
    manifest = {
        "src/entries/ui.tsx": {"file": "assets/ui-AAAA.js", "src": "src/entries/ui.tsx", "isEntry": True,
                               "imports": ["_vendor-BBBB.js", "_shared-CCCC.js"]},
        "_vendor-BBBB.js": {"file": "assets/vendor-BBBB.js", "imports": ["_shared-CCCC.js"]},
        "_shared-CCCC.js": {"file": "assets/shared-CCCC.js"},
        "src/entries/m.tsx": {"file": "assets/m-DDDD.js", "isEntry": True, "imports": ["_shared-CCCC.js"]},
    }
    (root / ".vite" / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(config, "DIST_DIR", root)
    assets._manifest.update(stamp=None, data=None)
    main._page_cache.clear()
    yield root
    assets._manifest.update(stamp=None, data=None)
    main._page_cache.clear()


def touch(path):
    """Новое время изменения — как после пересборки."""
    stat = path.stat()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 10_000_000))


def test_tags_preload_shared_chunks_once_then_entry(dist):
    tags = assets.bundle_tags("ui").splitlines()
    assert tags == [
        '<link rel="modulepreload" href="{{BASE}}/static/dist/assets/shared-CCCC.js">',
        '<link rel="modulepreload" href="{{BASE}}/static/dist/assets/vendor-BBBB.js">',
        '<script type="module" src="{{BASE}}/static/dist/assets/ui-AAAA.js"></script>',
    ], "общий кусок — один раз, вход — последним"


def test_page_gets_tags_with_prefix_and_without_versions(dist, teacher, monkeypatch):
    html = teacher.get("/_ui-next").text
    assert '<script type="module" src="/static/dist/assets/ui-AAAA.js"></script>' in html
    assert "{{" not in html and "?v=" not in html.split('type="module"')[1], "к модулям ?v= не дописывается"
    assert 'href="/static/css/theme.css?v=' in html, "стили по-прежнему с отметкой версии"
    monkeypatch.setattr(config, "URL_PREFIX", "/stars")
    main._page_cache.clear()
    html = teacher.get("/_ui-next").text
    assert 'src="/stars/static/dist/assets/ui-AAAA.js"' in html
    assert 'href="/stars/static/dist/assets/vendor-BBBB.js"' in html
    assert 'window.APP_BASE = "/stars"' in html


def test_new_build_refreshes_page(dist, teacher):
    assert "ui-AAAA.js" in teacher.get("/_ui-next").text
    path = dist / ".vite" / "manifest.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["src/entries/ui.tsx"]["file"] = "assets/ui-EEEE.js"
    path.write_text(json.dumps(data), encoding="utf-8")
    touch(path)
    assert "ui-EEEE.js" in teacher.get("/_ui-next").text, "кеш страницы сбрасывается новой сборкой"


def test_half_written_manifest_keeps_last_good(dist):
    assert "ui-AAAA.js" in assets.bundle_tags("ui")
    path = dist / ".vite" / "manifest.json"
    path.write_text('{"src/entries/ui.tsx": {"fi', encoding="utf-8")
    touch(path)
    assert "ui-AAAA.js" in assets.bundle_tags("ui"), "vite build --watch дописывает файл — берём прошлый"


def test_missing_build_is_a_clear_503(dist, teacher):
    (dist / ".vite" / "manifest.json").unlink()
    assets._manifest.update(stamp=None, data=None)
    main._page_cache.clear()
    r = teacher.get("/_ui-next")
    assert r.status_code == 503 and "не собран" in r.text
    assert "npm" not in r.text, "посетителю — без служебных слов"


def test_unknown_entry(dist):
    with pytest.raises(assets.BundleMissing, match="нет входа «teacher»"):
        assets.bundle_tags("teacher")


def test_cache_rules_for_build():
    assert main._cache_control("/static/dist/assets/ui-AAAA.js", "") == "public, max-age=31536000, immutable"
    assert main._cache_control("/static/dist/.vite/manifest.json", "") == "no-cache"
    assert main._cache_control("/static/js/app.js", "") == "no-cache", "старые скрипты — как раньше"


def test_files_stamp_survives_without_js_folder(monkeypatch, tmp_path):
    (tmp_path / "css").mkdir()
    (tmp_path / "css" / "a.css").write_text("a{}")
    monkeypatch.setattr(config, "STATIC_DIR", tmp_path)
    monkeypatch.setattr(config, "DIST_DIR", tmp_path / "dist")
    assert assets.files_stamp() > 0, "после переноса static/js не будет — страница не должна падать"


def test_ui_next_is_admin_only(dist, client, school_teacher):
    assert client.get("/_ui-next", follow_redirects=False).status_code in (303, 307, 401, 403)
    assert school_teacher.get("/_ui-next", follow_redirects=False).status_code == 404, "как и /_ui — не администратору 404"

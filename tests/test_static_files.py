import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from xlwings_server import settings
from xlwings_server.main import main_app

client = TestClient(main_app)


@pytest.mark.parametrize(
    "url_path",
    [
        "/custom_functions/examples.py",
        "/custom_scripts/examples.py",
        "/wasm/wasm_runtime.py",
    ],
)
def test_static_endpoints(url_path):
    response = client.get(f"{settings.app_path}{url_path}")
    if not settings.enable_wasm:
        assert response.status_code == 404
    else:
        assert response.status_code == 200


def test_dist_static_served_in_non_dev(tmp_path, monkeypatch):
    """Test that dist/static is served when environment is not 'dev'."""
    # Create a temporary dist/static directory with a test file
    dist_static = tmp_path / "dist" / "static"
    dist_static.mkdir(parents=True)
    test_file = dist_static / "test.txt"
    test_file.write_text("dist static content")

    # Patch PROJECT_DIR and environment before importing the app
    monkeypatch.setenv("XLWINGS_PROJECT_DIR", str(tmp_path))
    monkeypatch.setenv("XLWINGS_ENVIRONMENT", "prod")

    # Need to reload the modules to pick up the new PROJECT_DIR
    import importlib

    import xlwings_server.config
    import xlwings_server.main

    importlib.reload(xlwings_server.config)
    importlib.reload(xlwings_server.main)

    from xlwings_server.main import main_app as reloaded_app

    test_client = TestClient(reloaded_app)
    response = test_client.get("/static/test.txt")
    assert response.status_code == 200
    assert response.text == "dist static content"


def test_dist_static_ignored_in_dev(tmp_path, monkeypatch):
    """Test that dist/static is ignored when environment is 'dev'."""
    # Create a temporary dist/static directory with a test file
    dist_static = tmp_path / "dist" / "static"
    dist_static.mkdir(parents=True)
    test_file = dist_static / "test_dev.txt"
    test_file.write_text("dist static content")

    # Patch PROJECT_DIR and environment before importing the app
    monkeypatch.setenv("XLWINGS_PROJECT_DIR", str(tmp_path))
    monkeypatch.setenv("XLWINGS_ENVIRONMENT", "dev")

    # Need to reload the modules to pick up the new PROJECT_DIR
    import importlib

    import xlwings_server.config
    import xlwings_server.main

    importlib.reload(xlwings_server.config)
    importlib.reload(xlwings_server.main)

    from xlwings_server.main import main_app as reloaded_app

    test_client = TestClient(reloaded_app)
    # File should not be found since dist/static is ignored in dev
    response = test_client.get("/static/test_dev.txt")
    assert response.status_code == 404


def test_overridable_static_files_prefers_user_dir(tmp_path):
    from xlwings_server.main import OverridableStaticFiles

    package_dir = tmp_path / "package"
    user_dir = tmp_path / "project" / "static"
    package_dir.mkdir()
    user_dir.mkdir(parents=True)
    (package_dir / "a.js").write_text("package a")
    (package_dir / "b.js").write_text("package b")
    (user_dir / "a.js").write_text("user a")

    static_files = OverridableStaticFiles(
        package_directory=package_dir, user_directory=user_dir
    )
    assert static_files.lookup_path("a.js")[0] == str((user_dir / "a.js").resolve())
    assert static_files.lookup_path("b.js")[0] == str((package_dir / "b.js").resolve())


@pytest.mark.parametrize("path", ["../.env", "../../secret.txt", "/etc/passwd"])
def test_overridable_static_files_blocks_path_traversal(tmp_path, path):
    from xlwings_server.main import OverridableStaticFiles

    package_dir = tmp_path / "package"
    user_dir = tmp_path / "project" / "static"
    package_dir.mkdir()
    user_dir.mkdir(parents=True)
    (tmp_path / "project" / ".env").write_text("XLWINGS_SECRET_KEY=secret")
    (tmp_path / "secret.txt").write_text("secret")

    static_files = OverridableStaticFiles(
        package_directory=package_dir, user_directory=user_dir
    )
    assert static_files.lookup_path(path) == ("", None)


def test_overridable_static_files_blocks_encoded_traversal_over_http(tmp_path):
    from xlwings_server.main import OverridableStaticFiles

    package_dir = tmp_path / "package"
    user_dir = tmp_path / "project" / "static"
    package_dir.mkdir()
    user_dir.mkdir(parents=True)
    (user_dir.parent / ".env").write_text("XLWINGS_SECRET_KEY=secret")
    (user_dir / "public.txt").write_text("public content")

    app = FastAPI()
    app.mount(
        "/static",
        OverridableStaticFiles(package_directory=package_dir, user_directory=user_dir),
    )
    with TestClient(app) as test_client:
        response = test_client.get("/static/public.txt")
        assert response.status_code == 200
        assert response.text == "public content"

        # Encoding prevents the HTTP client from normalizing away the traversal.
        response = test_client.get("/static/%2e%2e/.env")
        assert response.status_code == 404
        assert "XLWINGS_SECRET_KEY" not in response.text

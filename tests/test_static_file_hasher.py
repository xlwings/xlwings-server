from xlwings_server.build_utils import StaticFileHasher


def test_build_rewrites_only_complete_filenames(tmp_path):
    static = tmp_path / "static"
    module_dir = static / "js/wingman"
    module_dir.mkdir(parents=True)
    vendor = static / "vendor/wingman-reference"
    vendor.mkdir(parents=True)
    (vendor / "reference.json").write_text('{"schemaVersion":1,"chunks":[]}')
    (module_dir / "reference.js.map").write_text("{}")
    (module_dir / "reference.js").write_text(
        'const reference = "/static/vendor/wingman-reference/reference.json";\n'
        'const relative = "../../vendor/wingman-reference/reference.json";\n'
        "//# sourceMappingURL=reference.js.map\n"
    )
    (module_dir / "consumer.js").write_text(
        'import "./reference.js";\n'
        'import "./reference.js?version=1";\n'
        'import "./reference.js#fragment";\n'
    )
    (tmp_path / "taskpane.html").write_text(
        '<script src="/static/js/wingman/reference.js"></script>'
    )

    StaticFileHasher(static, tmp_path, build_id="testbuild").process_files()

    module = (module_dir / "reference.testbuild.js").read_text()
    assert '"/static/vendor/wingman-reference/reference.json"' in module
    assert '"../../vendor/wingman-reference/reference.json"' in module
    assert "sourceMappingURL=reference.js.map" in module
    assert (vendor / "reference.json").is_file()
    assert (module_dir / "reference.js.map").is_file()
    assert not (module_dir / "reference.js").exists()
    consumer = (module_dir / "consumer.testbuild.js").read_text()
    assert 'import "./reference.testbuild.js"' in consumer
    assert 'import "./reference.testbuild.js?version=1"' in consumer
    assert 'import "./reference.testbuild.js#fragment"' in consumer
    assert (
        '/static/js/wingman/reference.testbuild.js"'
        in (tmp_path / "taskpane.html").read_text()
    )


def test_build_keeps_alert_dialog_url(tmp_path):
    # Like build wasm: the whole output directory is hashed, and parent.js opens
    # the dialog page by its URL.
    alerts = tmp_path / "static/js/alerts"
    alerts.mkdir(parents=True)
    (tmp_path / "static/css").mkdir()
    (tmp_path / "static/css/alert.css").write_text("body {}")
    (alerts / "buttons.js").write_text("export const x = 1;\n")
    (alerts / "dialog.js").write_text('import { x } from "./buttons.js";\n')
    (alerts / "parent.js").write_text(
        'import { x } from "./buttons.js";\n'
        "const url = `${config.appPath}/xlwings/alert.html`;\n"
    )
    (tmp_path / "xlwings").mkdir()
    (tmp_path / "xlwings/alert.html").write_text(
        '<link rel="stylesheet" href="/static/css/alert.css" />'
        '<script type="module" src="/static/js/alerts/dialog.js"></script>'
    )

    StaticFileHasher(tmp_path, tmp_path, build_id="testbuild").process_files()

    page = (tmp_path / "xlwings/alert.html").read_text()
    assert "/static/css/alert.testbuild.css" in page
    assert "/static/js/alerts/dialog.testbuild.js" in page
    assert (tmp_path / "static/css/alert.testbuild.css").is_file()
    assert (
        'from "./buttons.testbuild.js"' in (alerts / "dialog.testbuild.js").read_text()
    )
    assert "/xlwings/alert.html`" in (alerts / "parent.testbuild.js").read_text()

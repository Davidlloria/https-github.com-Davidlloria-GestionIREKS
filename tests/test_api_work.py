from pathlib import Path
import os

from fastapi.testclient import TestClient
import pytest

from app.api.main import create_app
from app.api.routers.work import work_service
from app.services.work_files_service import WorkFilesService


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "Trabajo"
    root.mkdir()
    (root / "A").mkdir()
    (root / "A" / "item.txt").write_text("test")
    app = create_app()
    app.dependency_overrides[work_service] = lambda: WorkFilesService(root)
    with TestClient(app, base_url="http://127.0.0.1:8000",
                    headers={"origin": "http://127.0.0.1:5173"}) as client:
        yield client, root


def test_navigation_and_origin(workspace):
    client, root = workspace
    assert client.get("/work", headers={"origin": "https://example.org"}).status_code == 403
    response = client.get("/work", params={"path": "A/missing"}).json()
    assert response["path"] == "A"
    assert response["items"][0]["name"] == "item.txt"
    assert response["ancestors"][0]["folders"] == ["A"]
    assert str(root) not in str(response)
    for path in ("../", "A/../A", "C:/", "/absolute", "A\\file", "A/CON"):
        assert client.get("/work", params={"path": path}).status_code == 400


def test_file_commands(workspace, monkeypatch):
    client, root = workspace
    def request(action, path, **kwargs):
        return client.post("/work/action", json=dict(action=action, path=path, **kwargs)).status_code

    assert request("create", "", name="B") == 200
    assert request("create", "", name="B") == 400
    assert request("rename", "A/item.txt", name="new.csv") == 400
    assert request("rename", "A/item.txt", name="new.csv", confirmed=True) == 200
    assert request("move", "A/new.csv", destination="../") == 400
    assert request("move", "A/new.csv", destination="B") == 200
    assert (root / "B/new.csv").read_text() == "test"
    assert request("rename", "", name="other") == 400
    assert request("recycle", "", confirmed=True) == 400
    recycled = []
    monkeypatch.setattr("app.services.work_files_service._recycle_windows", recycled.append)
    assert request("recycle", "B") == 400
    assert not recycled
    assert request("recycle", "B", confirmed=True) == 200
    assert recycled == [root / "B"]
    if os.name == "nt":
        opened = []
        monkeypatch.setattr(os, "startfile", lambda path: opened.append(Path(path)))
        assert request("open", "B/new.csv") == 200
        assert opened == [root / "B/new.csv"]


def test_preview(workspace):
    from PIL import Image
    import fitz
    client, root = workspace

    def get(name):
        return client.get("/work/preview", params={"path": name})

    assert get("A/item.txt").json()["content"] == "test"
    assert get("../outside.txt").status_code == 400
    assert get("A").status_code == 400
    assert client.get("/work/preview?path=A/item.txt", headers={"origin": "https://example.org"}).status_code == 403
    (root / "large.txt").write_bytes(b"x" * 70000)
    assert get("large.txt").json()["truncated"]
    (root / "file.exe").touch()
    assert get("file.exe").status_code == 415
    Image.new("RGB", (8, 8)).save(root / "test.png")
    assert get("test.png").json()["content"].startswith("data:image/png;base64,")
    with fitz.open() as doc:
        doc.new_page()
        doc.save(str(root / "test.pdf"))
    assert get("test.pdf").json()["kind"] == "pdf"
    assert "/work/preview" in client.get("/openapi.json").json()["paths"]


def test_office_and_pdf_pages(workspace):
    import fitz
    from zipfile import ZipFile
    from openpyxl import Workbook

    client, root = workspace

    def get(name, **params):
        return client.get("/work/preview", params={"path": name, **params})

    with ZipFile(root / "sample.docx", "w") as doc:
        doc.writestr("word/document.xml", '<w:document xmlns:w="urn:word"><w:body><w:p><w:r>'
                     '<w:t>Hola</w:t></w:r></w:p></w:body></w:document>')
    assert get("sample.docx").json()["content"] == "Hola"
    book = Workbook()
    book.active.append(["A", 0])
    book.create_sheet("Ventas").append(["B", 10])
    book.save(root / "book.xlsx")
    original = (root / "book.xlsx").read_bytes()
    assert get("book.xlsx").json()["rows"] == [["A", "0"]]
    assert get("book.xlsx", sheet=1).json()["rows"] == [["B", "10"]]
    assert get("book.xlsx", sheet=2).status_code == 422
    assert (root / "book.xlsx").read_bytes() == original
    with fitz.open() as doc:
        for text in ("Uno", "Dos", "Tres"):
            doc.new_page().insert_text((50, 50), text)
        doc.save(str(root / "pages.pdf"))
    pages = [get("pages.pdf", page=i).json() for i in range(1, 4)]
    assert len({p["content"] for p in pages}) == 3
    assert all(p["pages"] == 3 for p in pages)
    for i in (0, 4):
        assert get("pages.pdf", page=i).status_code == 422


@pytest.mark.skipif(os.name != "nt", reason="Office de Windows")
def test_formatted_work_preview(workspace, monkeypatch):
    import fitz
    from app.services import work_office_render

    client, root = workspace
    source = root / "carta.docx"
    source.write_bytes(b"example")
    with fitz.open() as pdf:
        pdf.new_page()
        pdf.new_page().insert_text((20, 50), "Ventas")
        data = pdf.tobytes()

    def render(path, sheet):
        assert path == source and sheet == 0
        return data, None, False

    monkeypatch.setattr(work_office_render, "office_render", render)
    response = client.get("/work/preview", params={"path": source.name, "formatted": 1, "page": 2})
    assert response.status_code == 200
    preview = response.json()
    assert preview["kind"] == "pdf" and preview["pages"] == 2
    assert preview["sheets"] is None
    assert preview["content"].startswith("data:image/png;base64,")


@pytest.mark.skipif(os.name != "nt", reason="Office de Windows")
def test_excel_grid(workspace, monkeypatch):
    from app.services import work_office_render
    from app.services.work_excel_grid import ExcelTable

    client, root = workspace
    (root / "ventas.xlsx").write_bytes(b"example")
    grid = ExcelTable("""
        <style>.xl123{font-weight:700;background:#123456;position:fixed;}</style>
        <table><col width=140><col width=72>
        <tr height=28><td colspan=2 class=xl123>Ventas &amp; gastos</td></tr>
        <tr height=21><td>Importe</td><td align=right>1.234,56</td></tr></table>
    """).grid

    def render(path, sheet):
        assert path.name == "ventas.xlsx" and sheet == 1
        return grid, ["Inicio", "Ventas"], False

    monkeypatch.setattr(work_office_render, "office_render", render)
    result = client.get("/work/preview", params={"path": "ventas.xlsx", "formatted": 1, "sheet": 1}).json()
    assert result["kind"] == "excel" and result["sheets"] == ["Inicio", "Ventas"]
    assert result["grid"]["widths"] == [140, 72]
    assert result["grid"]["heights"] == [28, 21]
    first, second = result["grid"]["rows"]
    assert first[0]["style"] == {"backgroundColor": "#123456", "fontWeight": "700"}
    assert first[0]["colspan"] == 2 and first[0]["text"] == "Ventas & gastos"
    assert second[1]["text"] == "1.234,56" and second[1]["style"]["textAlign"] == "right"

from unittest.mock import MagicMock, Mock
import pytest
from scripts import shortcut_services as guard


@pytest.fixture
def services(monkeypatch):
    runtime = MagicMock(API_PORT=8000, FRONTEND_PORT=5173)
    runtime._frozen_api_thread = runtime._frozen_frontend_thread = None
    runtime.wait_for_port.return_value = False
    service = guard.Services(runtime)
    service.index.read_bytes.return_value = b"React"
    responses = {service.api + "/health": b'{"status":"ok"}',
                 service.api + "/openapi.json": b'{"info":{"title":"Gestion IREKS API"}}',
                 service.url: b"React"}
    monkeypatch.setattr(guard, "read", responses.__getitem__)
    return service


def test_recover_dead_threads(services):
    r = services.runtime
    r._frozen_api_thread = Mock()
    r._frozen_frontend_thread = Mock()
    r._frozen_api_thread.is_alive.return_value = False
    r._frozen_frontend_thread.is_alive.return_value = False
    old = r._frozen_frontend_server
    services.check()
    old.server_close.assert_called_once()
    r.start_frozen_api_server.assert_called_once()
    r.start_frozen_frontend_server.assert_called_once()


def test_foreign_server(services):
    services.runtime.wait_for_port.return_value = True
    services.index.read_bytes.return_value = b"Other"
    with pytest.raises(ValueError):
        services.check()
    services.runtime.start_frozen_frontend_server.assert_not_called()


@pytest.mark.parametrize("error", [True, False])
def test_only_reload_error_page(services, error):
    window = Mock()
    window.evaluate_js.return_value = error
    services.stop.wait = Mock(side_effect=[False, True])
    services.watch(window)
    assert window.load_url.call_count == int(error)


def test_stop_prevents_restart(services):
    services.stop.set()
    assert not services.wait()
    services.runtime.start_frozen_api_server.assert_not_called()

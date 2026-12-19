"""Supervisión de los servicios usados por el acceso directo de Windows."""
import json
import threading
import time
from contextlib import contextmanager
from urllib.request import ProxyHandler, build_opener

http = build_opener(ProxyHandler({}))


def read(url):
    with http.open(url, timeout=2) as response:
        return response.read()


@contextmanager
def single_instance(home, title):
    import ctypes
    import msvcrt

    with (home / "inicio.lock").open("a+b") as lock:
        lock.seek(0)
        for attempt in range(60):
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                time.sleep(0.1)
        else:
            user = ctypes.windll.user32
            user.FindWindowW.restype = ctypes.c_void_p
            handle = user.FindWindowW(None, title)
            if handle:
                hwnd = ctypes.c_void_p(handle)
                user.ShowWindow(hwnd, 3)
                user.SetForegroundWindow(hwnd)
                yield False
                return
            raise RuntimeError("La instancia anterior sigue iniciándose o cerrándose.")
        yield True  # Windows libera el bloqueo al cerrar el archivo.


class Services:
    def __init__(self, runtime):
        self.runtime = runtime
        self.host = "127.0.0.1"
        self.api = f"http://{self.host}:{runtime.API_PORT}"
        self.url = f"http://{self.host}:{runtime.FRONTEND_PORT}/"
        self.index = runtime.get_frontend_dist() / "index.html"
        self.stop = threading.Event()
        self.verified = False

    def check(self):
        r = self.runtime
        if r._frozen_frontend_thread and not r._frozen_frontend_thread.is_alive():
            r._frozen_frontend_server.server_close()
            r._frozen_frontend_thread = r._frozen_frontend_server = None
        if not r.wait_for_port(self.host, r.API_PORT, 0.15):
            self.verified = False
            if not r._frozen_api_thread or not r._frozen_api_thread.is_alive():
                print("Iniciando API")
                r.start_frozen_api_server(self.host, r.API_PORT)
        if not r.wait_for_port(self.host, r.FRONTEND_PORT, 0.15):
            if not r._frozen_frontend_thread:
                print("Iniciando React")
                r.start_frozen_frontend_server(r.FRONTEND_PORT)
        if json.loads(read(self.api + "/health")).get("status") != "ok":
            raise ValueError("API sin respuesta válida")
        if not self.verified or not r._frozen_api_thread:
            if json.loads(read(self.api + "/openapi.json"))["info"]["title"] != "Gestion IREKS API":
                raise ValueError("Puerto de API ocupado por otra aplicación")
            self.verified = True
        if read(self.url).split() != self.index.read_bytes().split():
            raise ValueError("El puerto de React no sirve la interfaz esperada")

    def wait(self):
        deadline = time.monotonic() + 60
        while not self.stop.is_set():
            try:
                self.check()
                return True
            except (OSError, ValueError, KeyError) as exc:
                if time.monotonic() >= deadline:
                    raise RuntimeError(f"No se pudieron recuperar los servicios locales. {exc}") from exc
                self.stop.wait(0.4)
        return False

    def watch(self, window):
        while not self.stop.wait(3):
            try:
                if not self.wait() or self.stop.is_set():
                    return
                if window.evaluate_js("location.protocol === 'chrome-error:' || !!document.getElementById('main-frame-error')"):
                    print("Recargando la interfaz tras un error de conexión")
                    window.load_url(self.url)
            except Exception as exc:
                print("Supervisión:", exc)


def launch(runtime, webview, title, icon):
    services = Services(runtime)
    monitor = None
    try:
        services.wait()
        webview.settings["ALLOW_DOWNLOADS"] = True
        window = webview.create_window(title, services.url, maximized=True, text_select=True, min_size=(800, 600))

        def loaded():
            print("Interfaz cargada" if window.evaluate_js("!!document.getElementById('root')") else "Esperando interfaz")

        window.events.loaded += loaded
        monitor = threading.Thread(target=services.watch, args=(window,), daemon=True)
        monitor.start()
        webview.start(gui="edgechromium", icon=str(icon))
    finally:
        services.stop.set()
        if monitor:
            monitor.join(timeout=8)
        runtime.cleanup_frozen_runtime()

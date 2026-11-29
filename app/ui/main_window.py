import os
from collections.abc import Callable
from pathlib import Path

from PySide6.QtCore import QSize, Qt, QTimer
from PySide6.QtGui import QColor, QIcon, QPainter, QPixmap
from PySide6.QtWidgets import (
    QButtonGroup,
    QFrame,
    QHBoxLayout,
    QMainWindow,
    QPushButton,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from app.core.config import USE_QML_CUSTOMERS
from app.core.feature_flags import use_qml_customers_enabled
from app.ui.widgets.contacts_page import ContactsPage
from app.ui.widgets.dashboard_page import DashboardPage
from app.ui.widgets.courses_page import CoursesPage
from app.ui.widgets.customers_page import CustomersPage
from app.ui.widgets.distributors_page import DistributorsPage
from app.ui.widgets.document_library_page import DocumentLibraryPage
from app.ui.widgets.ingredients_page import IngredientsIreksPage, IngredientsStdPage
from app.ui.widgets.orders_page import OrdersPage
from app.ui.widgets.placeholder_page import PlaceholderPage
from app.ui.widgets.recipes_page import RecipesPage
from app.ui.widgets.sales_page import SalesPage
from app.ui.widgets.settings_page import SettingsPage
from app.ui.widgets.technicians_page import TechniciansPage
from app.ui.widgets.warehouse_page import WarehousePage
try:
    from app.ui.qml_host import CustomersQmlPage
except Exception:  # noqa: BLE001
    CustomersQmlPage = None  # type: ignore[assignment]


MAIN_NAVIGATION_ICON_DIR = Path(__file__).resolve().parents[2] / "assets" / "icons" / "main_navigation"
MAIN_NAVIGATION_ICON_SIZE = QSize(19, 19)
MAIN_NAVIGATION_ICONS = {
    "Inicio": "inicio.svg",
    "Clientes": "clientes.svg",
    "Contactos": "contactos.svg",
    "Tecnicos": "tecnicos.svg",
    "Distribuidores": "distribuidores.svg",
    "Colaboradores": "colaboradores.svg",
    "Cursos": "cursos.svg",
    "Formulas": "formulas.svg",
    "Almacen": "almacen.svg",
    "Productos IREKS": "productos.svg",
    "Materias primas": "materias-primas.svg",
    "Pedidos": "pedidos.svg",
    "Ventas": "ventas.svg",
    "Documentos": "documentos.svg",
}


class MainWindow(QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle("Gestión IREKS")
        self.setMinimumSize(1180, 720)
        self.resize(1360, 840)
        self._build_ui()

    def _build_ui(self) -> None:
        root = QWidget()
        root.setObjectName("mainRoot")
        layout = QVBoxLayout(root)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        self.ribbon = self._build_ribbon()
        layout.addWidget(self.ribbon)

        self.pages = QStackedWidget()
        layout.addWidget(self.pages, 1)
        self.setCentralWidget(root)

        self._build_pages()
        self._build_ribbon_groups()
        self._set_current_page(0)

    def _build_ribbon(self) -> QWidget:
        ribbon = QFrame()
        ribbon.setObjectName("topRibbon")
        ribbon.setFrameShape(QFrame.Shape.StyledPanel)
        ribbon_layout = QHBoxLayout(ribbon)
        ribbon_layout.setContentsMargins(12, 9, 12, 9)
        ribbon_layout.setSpacing(2)
        self.ribbon_layout = ribbon_layout
        self.ribbon_buttons = QButtonGroup(self)
        self.ribbon_buttons.setExclusive(True)
        return ribbon

    def _build_pages(self) -> None:
        self.page_names: list[str] = []
        self._pending_pages: dict[int, Callable[[], QWidget]] = {}
        self.settings_page = SettingsPage(embedded=True)
        self.dashboard_page = DashboardPage(settings_page=self.settings_page)
        self._add_page("Inicio", self.dashboard_page)
        self._add_page("Clientes", self._build_customers_page())
        self._add_page("Contactos", ContactsPage())
        self._add_page("Tecnicos", TechniciansPage())
        self._add_page("Distribuidores", DistributorsPage())
        self._add_page(
            "Colaboradores",
            PlaceholderPage("Colaboradores", "Gestión de colaboradores internos y externos."),
        )
        self._add_page("Cursos", CoursesPage())
        self._add_page("Formulas", RecipesPage())
        self._add_page("Documentos", DocumentLibraryPage())
        self._add_deferred_page("Almacen", self._build_warehouse_page)
        self._add_deferred_page("Productos IREKS", IngredientsIreksPage)
        self._add_deferred_page("Materias primas", IngredientsStdPage)
        self._add_page("Pedidos", OrdersPage())
        self._add_page("Ventas", SalesPage())

    def _build_warehouse_page(self) -> QWidget:
        warehouse = WarehousePage()
        if hasattr(warehouse, "product_requested"):
            warehouse.product_requested.connect(self._open_warehouse_product)
        return warehouse

    def _add_deferred_page(self, name: str, factory: Callable[[], QWidget]) -> None:
        self._pending_pages[self.pages.count()] = factory
        self._add_page(name, QWidget())

    def _ensure_page(self, index: int) -> None:
        factory = self._pending_pages.get(index)
        if factory is None:
            return
        # Construct before replacing the slot so a failed load can be retried.
        page = factory()
        placeholder = self.pages.widget(index)
        self.pages.removeWidget(placeholder)
        self.pages.insertWidget(index, page)
        placeholder.deleteLater()
        del self._pending_pages[index]

    def _open_warehouse_product(self, articulo_id: str, section: str) -> None:
        index = self.page_names.index("Productos IREKS")
        self._set_current_page(index)
        self.pages.widget(index).focus_article(articulo_id, section)

    def bind_local_ai_lifecycle(self, lifecycle) -> None:
        self._local_ai_lifecycle = lifecycle
        self._local_ai_status_snapshot: tuple[str, str] | None = None
        self._local_ai_status_timer = QTimer(self)
        self._local_ai_status_timer.setInterval(250)
        self._local_ai_status_timer.timeout.connect(self._sync_local_ai_status)
        self._sync_local_ai_status()
        self._local_ai_status_timer.start()

    def _sync_local_ai_status(self) -> None:
        lifecycle = getattr(self, "_local_ai_lifecycle", None)
        if lifecycle is None:
            return
        status_code = str(getattr(lifecycle, "status_code", "unavailable"))
        message = str(getattr(lifecycle, "status", "IA local no disponible"))
        model = str(getattr(getattr(lifecycle, "service", None), "model", "") or "").strip()
        if status_code == "ready" and model:
            message = f"IA local disponible\nOllama · {model}"
        snapshot = (status_code, message)
        if snapshot == self._local_ai_status_snapshot:
            return
        self._local_ai_status_snapshot = snapshot
        self.dashboard_page.set_local_ai_status(*snapshot)

    def _build_customers_page(self) -> QWidget:
        use_qml = use_qml_customers_enabled(
            os.getenv("USE_QML_CUSTOMERS"),
            default_flag=bool(USE_QML_CUSTOMERS),
        )
        if not use_qml or CustomersQmlPage is None:
            return CustomersPage()
        try:
            return CustomersQmlPage()
        except Exception:
            return CustomersPage()

    def _build_ribbon_groups(self) -> None:
        groups = [
            ["Inicio"],
            ["Clientes", "Contactos", "Tecnicos", "Distribuidores", "Colaboradores"],
            ["Cursos", "Formulas", "Almacen", "Productos IREKS", "Materias primas"],
            ["Pedidos", "Ventas", "Documentos"],
        ]
        ribbon_labels = {
            "Tecnicos": "Técnicos",
            "Formulas": "Fórmulas",
            "Almacen": "Almacén",
            "Productos IREKS": "Productos",
        }
        page_index_by_name = {name: idx for idx, name in enumerate(self.page_names)}

        for group_index, group in enumerate(groups):
            if group_index:
                self._add_ribbon_separator()
            for name in group:
                self._add_ribbon_button(
                    ribbon_labels.get(name, name),
                    page_index_by_name[name],
                    icon_name=MAIN_NAVIGATION_ICONS[name],
                )

        self.ribbon_layout.addStretch(1)

    def _add_page(self, name: str, widget: QWidget) -> None:
        self.pages.addWidget(widget)
        self.page_names.append(name)

    def _add_ribbon_button(self, text: str, page_index: int, *, icon_name: str) -> None:
        button = QPushButton(text)
        button.setProperty("navButton", True)
        button.setCheckable(True)
        button.setIcon(self._navigation_icon(icon_name))
        button.setIconSize(MAIN_NAVIGATION_ICON_SIZE)
        self._adjust_nav_button_width(button)
        button.clicked.connect(lambda _checked=False, i=page_index: self._set_current_page(i))
        self.ribbon_buttons.addButton(button, page_index)
        self.ribbon_layout.addWidget(button)

    def _add_ribbon_separator(self) -> None:
        separator = QFrame()
        separator.setObjectName("mainRibbonSeparator")
        separator.setFrameShape(QFrame.Shape.VLine)
        separator.setFrameShadow(QFrame.Shadow.Plain)
        separator.setFixedHeight(28)
        self.ribbon_layout.addWidget(separator, 0, Qt.AlignmentFlag.AlignVCenter)

    def _navigation_icon(self, icon_name: str) -> QIcon:
        source = QPixmap(str(MAIN_NAVIGATION_ICON_DIR / icon_name))
        icon = QIcon()
        icon.addPixmap(self._tinted_icon(source, QColor("#36506B")), QIcon.Mode.Normal, QIcon.State.Off)
        icon.addPixmap(self._tinted_icon(source, QColor("#FFFFFF")), QIcon.Mode.Normal, QIcon.State.On)
        return icon

    @staticmethod
    def _tinted_icon(source: QPixmap, color: QColor) -> QPixmap:
        tinted = source.copy()
        painter = QPainter(tinted)
        painter.setCompositionMode(QPainter.CompositionMode.CompositionMode_SourceIn)
        painter.fillRect(tinted.rect(), color)
        painter.end()
        return tinted

    def _adjust_nav_button_width(self, button: QPushButton) -> None:
        button.ensurePolished()
        text_width = button.fontMetrics().horizontalAdvance(button.text())
        button.setFixedWidth(text_width + MAIN_NAVIGATION_ICON_SIZE.width() + 16)

    def _set_current_page(self, index: int) -> None:
        self._ensure_page(index)
        current_index = self.pages.currentIndex()
        if index == current_index:
            button = self.ribbon_buttons.button(index)
            if button is not None:
                button.setChecked(True)
            return

        self.pages.setCurrentIndex(index)
        button = self.ribbon_buttons.button(index)
        if button is not None:
            button.setChecked(True)
        page = self.pages.widget(index)
        self._refresh_page(page)

    def _refresh_page(self, page: QWidget) -> None:
        reload_fn = getattr(page, "reload", None)
        if callable(reload_fn):
            reload_fn()

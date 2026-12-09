from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
import json
import math
from pathlib import Path
import unicodedata

from PySide6.QtCore import QTimer, Qt, QSize
from PySide6.QtGui import QColor, QCursor, QFont, QIcon, QTextDocument, QBrush
from PySide6.QtWidgets import (
    QAbstractItemView,
    QButtonGroup,
    QCheckBox,
    QComboBox,
    QDialog,
    QApplication,
    QFileDialog,
    QHBoxLayout,
    QHeaderView,
    QFormLayout,
    QDialogButtonBox,
    QGridLayout,
    QLabel,
    QMessageBox,
    QLineEdit,
    QPlainTextEdit,
    QFrame,
    QMenu,
    QSizePolicy,
    QPushButton,
    QToolButton,
    QTableWidget,
    QTableWidgetItem,
    QTabWidget,
    QStackedWidget,
    QVBoxLayout,
    QToolTip,
    QWidget,
)
from PySide6.QtPrintSupport import QPrintDialog, QPrinter
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
try:
    import pyqtgraph as pg
except ModuleNotFoundError:  # pragma: no cover - dependency guard
    pg = None

from app.services.sales_ai_assistant_service import SalesQueryAssistantService
from app.services.sales_annual_comparison_service import (
    SalesAnnualComparisonService,
    SalesComparisonRow,
    SalesDetailRow,
    SalesMonthlyComparisonPoint,
)
from app.services.db_export_service import DbExportService
from app.services.report_export_service import ReportExportService
from app.services.sales_reconciliation_service import SalesReconciliationService
from app.services.settings_sales_import_service import SettingsSalesImportService
from app.services.sales_tools_service import SalesToolsHistoryRow, SalesToolsService
from app.core.config import DATA_DIR
from app.ui.widgets.igsa_sale_details_dialog import INCIDENT_ROLE, COMPARISON_ROLE, IgsaIncidentDelegate


BASE_DIR = Path(__file__).resolve().parents[3]
ALERT_ICON_PATH = BASE_DIR / "assets" / "icons" / "alert.svg"
ARROW_DOWN_ICON_PATH = BASE_DIR / "assets" / "icons" / "arrow-down.svg"
ARROW_UP_ICON_PATH = BASE_DIR / "assets" / "icons" / "arrow-up.svg"
CHART_COLUMN_ICON_PATH = BASE_DIR / "assets" / "icons" / "chart-column.svg"
FILTER_ICON_PATH = BASE_DIR / "assets" / "icons" / "filtro.svg"
SALES_IREKS_ICON_PATH = BASE_DIR / "assets" / "icons" / "chart-no-axes-combined.svg"
DATABASE_DOWN_ICON_PATH = BASE_DIR / "assets" / "icons" / "database-down.svg"
CHECK_ICON_PATH = BASE_DIR / "assets" / "icons" / "check.svg"
ERROR_ICON_PATH = BASE_DIR / "assets" / "icons" / "error.svg"
EXPORT_ICON_PATH = BASE_DIR / "assets" / "icons" / "export.svg"
IMPORT_ICON_PATH = BASE_DIR / "assets" / "icons" / "import.svg"
HISTORY_ICON_PATH = BASE_DIR / "assets" / "icons" / "history.svg"
CHART_LINE_ICON_PATH = BASE_DIR / "assets" / "icons" / "chart-line.svg"
PRINTER_ICON_PATH = BASE_DIR / "assets" / "icons" / "printer.svg"
FILE_TEXT_ICON_PATH = BASE_DIR / "assets" / "icons" / "file-text.svg"
SHEET_ICON_PATH = BASE_DIR / "assets" / "icons" / "sheet.svg"
TOOLBOX_ICON_PATH = BASE_DIR / "assets" / "icons" / "toolbox.svg"

MONTH_NAMES = [
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
]


@dataclass
class SalesExportRow:
    cliente_id: str
    cliente_nombre: str
    articulo_id: str
    codigo: str
    nombre: str
    fabricante_id: str
    familia_id: str
    subfamilia_id: str
    kilos_prev: float
    sc_prev: float
    ventas_prev: float
    kilos_curr: float
    sc_curr: float
    ventas_curr: float
    delta_kg: float
    delta_kg_pct: float
    delta_ventas: float
    delta_ventas_pct: float


class NumericTableWidgetItem(QTableWidgetItem):
    def __init__(self, text: str, value: float) -> None:
        super().__init__(text)
        self.value = float(value or 0.0)

    def __lt__(self, other) -> bool:
        if isinstance(other, NumericTableWidgetItem):
            return self.value < other.value
        return super().__lt__(other)


class CodeTableWidgetItem(QTableWidgetItem):
    def __init__(self, text: str) -> None:
        super().__init__(text)
        raw = str(text or "").strip().upper()
        digits = "".join(ch for ch in raw if ch.isdigit())
        prefix = "".join(ch for ch in raw if ch.isalpha())
        if digits:
            sort_key = (0, int(digits), prefix, raw)
        else:
            sort_key = (1, 0, prefix, raw)
        self.setData(Qt.ItemDataRole.UserRole, sort_key)

    def __lt__(self, other) -> bool:
        left = self.data(Qt.ItemDataRole.UserRole)
        right = other.data(Qt.ItemDataRole.UserRole) if other is not None else None
        if isinstance(left, tuple) and isinstance(right, tuple):
            return left < right
        return super().__lt__(other)


SALES_PRODUCT_ID_ROLE = int(Qt.ItemDataRole.UserRole) + 10


class MonthlySalesChartWidget(QWidget):
    def __init__(self, parent=None) -> None:
        super().__init__(parent)
        self._title = "Ventas mensuales"
        self._subtitle = ""
        self._points: list[SalesMonthlyComparisonPoint] = []
        self._hover_regions: list[dict[str, float | int | str]] = []
        self._active_bar_key: tuple[int, str] | None = None
        self._tooltip_text = ""
        self._tooltip_global_pos = None
        self._hover_y_margin = 5.0
        self._chart_mode = "bar"
        self._hover_refresh_timer = QTimer(self)
        self._hover_refresh_timer.setInterval(250)
        self._hover_refresh_timer.timeout.connect(self._refresh_hover_tooltip)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)
        if pg is None:
            placeholder = QLabel("pyqtgraph no esta instalado")
            placeholder.setAlignment(Qt.AlignmentFlag.AlignCenter)
            placeholder.setMinimumSize(520, 260)
            placeholder.setStyleSheet("color: #6B7280; background: #FFFFFF;")
            layout.addWidget(placeholder)
            self._plot = None
        else:
            self._plot = pg.PlotWidget(parent=self)
            self._plot.setBackground("#FFFFFF")
            self._plot.showGrid(x=False, y=True, alpha=0.18)
            self._plot.setMenuEnabled(False)
            self._plot.setMouseEnabled(x=False, y=False)
            self._plot.setAntialiasing(True)
            self._plot.hideButtons()
            self._plot.hideAxis("top")
            self._plot.hideAxis("right")
            plot_item = self._plot.getPlotItem()
            plot_item.layout.setContentsMargins(2, 2, 2, 2)
            plot_item.getAxis("left").setWidth(42)
            plot_item.getAxis("bottom").setHeight(24)
            plot_item.getAxis("left").setStyle(tickTextOffset=4)
            plot_item.getAxis("bottom").setStyle(tickTextOffset=4)
            self._plot.setMinimumSize(560, 260)
            self._plot.scene().sigMouseMoved.connect(self._on_scene_mouse_moved)
            layout.addWidget(self._plot)

    def set_series(self, title: str, subtitle: str, points: list[SalesMonthlyComparisonPoint]) -> None:
        self._title = str(title or "Ventas mensuales").strip() or "Ventas mensuales"
        self._subtitle = str(subtitle or "").strip()
        self._points = list(points or [])
        self._hover_regions = []
        self._active_bar_key = None
        self._tooltip_text = ""
        self._tooltip_global_pos = None
        self._hover_refresh_timer.stop()
        if self._plot is None:
            return
        self._plot.clear()
        plot_item = self._plot.getPlotItem()
        plot_item.setTitle("")
        plot_item.showAxis("top", False)
        plot_item.showAxis("right", False)

        if not self._points:
            plot_item.setLabel("left", "")
            plot_item.setLabel("bottom", "")
            plot_item.showGrid(x=False, y=False)
            text = pg.TextItem("Sin datos mensuales", color="#6B7280", anchor=(0.5, 0.5))
            text.setPos(5.5, 0.0)
            self._plot.addItem(text)
            return

        values = [float(point.kilos_prev or 0.0) for point in self._points] + [float(point.kilos_curr or 0.0) for point in self._points]
        max_value = max(values) if values else 0.0
        self._hover_y_margin = max(max_value * 0.035, 5.0)
        if max_value <= 0:
            plot_item.setLabel("left", "")
            plot_item.setLabel("bottom", "")
            plot_item.showGrid(x=False, y=False)
            text = pg.TextItem("Sin ventas mensuales", color="#6B7280", anchor=(0.5, 0.5))
            text.setPos(5.5, 0.0)
            self._plot.addItem(text)
            return

        plot_item.setLabel("left", "<span style='color:#4B5563'>Kg</span>")
        plot_item.setLabel("bottom", "")
        plot_item.showGrid(x=False, y=True, alpha=0.18)
        plot_item.setMenuEnabled(False)

        value_font = QFont()
        value_font.setPointSize(8)
        if self._chart_mode == "line":
            prev_x = [int(point.month or 0) for point in self._points]
            prev_y = [float(point.kilos_prev or 0.0) for point in self._points]
            curr_x = [int(point.month or 0) for point in self._points]
            curr_y = [float(point.kilos_curr or 0.0) for point in self._points]
            self._plot.addItem(
                pg.PlotDataItem(
                    prev_x,
                    prev_y,
                    pen=pg.mkPen("#8B95A7", width=2.4),
                    symbol="o",
                    symbolBrush="#A7B3C5",
                    symbolPen="#7B8794",
                    symbolSize=8,
                )
            )
            self._plot.addItem(
                pg.PlotDataItem(
                    curr_x,
                    curr_y,
                    pen=pg.mkPen("#1A5FCA", width=2.4),
                    symbol="o",
                    symbolBrush="#1E6FEA",
                    symbolPen="#1A5FCA",
                    symbolSize=8,
                )
            )
            for point in self._points:
                month = int(point.month or 0)
                prev_value = float(point.kilos_prev or 0.0)
                curr_value = float(point.kilos_curr or 0.0)
                self._hover_regions.append(
                    {
                        "month": month,
                        "series": "prev",
                        "x1": month - 0.16,
                        "x2": month + 0.16,
                        "y1": prev_value - self._hover_y_margin,
                        "y2": prev_value + self._hover_y_margin,
                        "value": prev_value,
                    }
                )
                self._hover_regions.append(
                    {
                        "month": month,
                        "series": "curr",
                        "x1": month - 0.16,
                        "x2": month + 0.16,
                        "y1": curr_value - self._hover_y_margin,
                        "y2": curr_value + self._hover_y_margin,
                        "value": curr_value,
                    }
                )
                if prev_value > 0:
                    prev_label = pg.TextItem(f"{prev_value:.1f}".replace(".", ","), color="#4B5563", anchor=(0.5, 1.0))
                    prev_label.setFont(value_font)
                    prev_label.setPos(month, prev_value + max_value * 0.04)
                    self._plot.addItem(prev_label)
                if curr_value > 0:
                    curr_label = pg.TextItem(f"{curr_value:.1f}".replace(".", ","), color="#4B5563", anchor=(0.5, 1.0))
                    curr_label.setFont(value_font)
                    curr_label.setPos(month, curr_value + max_value * 0.04)
                    self._plot.addItem(curr_label)
        else:
            prev_x = []
            prev_h = []
            curr_x = []
            curr_h = []
            bar_width = 0.28
            prev_offset = -0.18
            curr_offset = 0.18
            for point in self._points:
                month = int(point.month or 0)
                prev_value = float(point.kilos_prev or 0.0)
                curr_value = float(point.kilos_curr or 0.0)
                if prev_value > 0:
                    prev_x.append(month + prev_offset)
                    prev_h.append(prev_value)
                    self._hover_regions.append(
                        {
                            "month": month,
                            "series": "prev",
                            "x1": month + prev_offset - bar_width / 2.0,
                            "x2": month + prev_offset + bar_width / 2.0,
                            "y1": 0.0,
                            "y2": prev_value,
                            "value": prev_value,
                        }
                    )
                if curr_value > 0:
                    curr_x.append(month + curr_offset)
                    curr_h.append(curr_value)
                    self._hover_regions.append(
                        {
                            "month": month,
                            "series": "curr",
                            "x1": month + curr_offset - bar_width / 2.0,
                            "x2": month + curr_offset + bar_width / 2.0,
                            "y1": 0.0,
                            "y2": curr_value,
                            "value": curr_value,
                        }
                    )

            if prev_x:
                self._plot.addItem(
                    pg.BarGraphItem(
                        x=prev_x,
                        height=prev_h,
                        width=bar_width,
                        brush=QColor("#A7B3C5"),
                        pen=QColor("#8B95A7"),
                    )
                )
            if curr_x:
                self._plot.addItem(
                    pg.BarGraphItem(
                        x=curr_x,
                        height=curr_h,
                        width=bar_width,
                        brush=QColor("#1E6FEA"),
                        pen=QColor("#1A5FCA"),
                    )
                )

            for point in self._points:
                if float(point.kilos_prev or 0.0) > 0:
                    prev_label = pg.TextItem(f"{float(point.kilos_prev or 0.0):.1f}".replace(".", ","), color="#4B5563", anchor=(0.5, 1.0))
                    prev_label.setFont(value_font)
                    prev_label.setPos(point.month + prev_offset, float(point.kilos_prev or 0.0) + max_value * 0.04)
                    self._plot.addItem(prev_label)
                if float(point.kilos_curr or 0.0) > 0:
                    curr_label = pg.TextItem(f"{float(point.kilos_curr or 0.0):.1f}".replace(".", ","), color="#4B5563", anchor=(0.5, 1.0))
                    curr_label.setFont(value_font)
                    curr_label.setPos(point.month + curr_offset, float(point.kilos_curr or 0.0) + max_value * 0.04)
                    self._plot.addItem(curr_label)

        axis = self._plot.getAxis("bottom")
        axis.setTicks([[(point.month, MONTH_NAMES[point.month - 1][:3]) for point in self._points]])
        axis.setStyle(tickTextOffset=6)
        axis.setPen("#D5DCE8")
        self._plot.getAxis("left").setPen("#D5DCE8")
        y_max = self._nice_step(max_value) * 5
        self._plot.setYRange(0, y_max, padding=0.08)
        self._plot.setXRange(0.5, 12.5, padding=0.03)
        self._plot.showGrid(x=False, y=True, alpha=0.18)

        legend = pg.LegendItem(offset=(16, 16))
        legend.setParentItem(plot_item.vb)
        legend.setLabelTextColor("#4B5563")
        legend.setBrush(QColor(255, 255, 255, 220))
        legend.setPen(QColor("#D5DCE8"))
        legend.addItem(
            pg.PlotDataItem(
                [],
                [],
                pen=pg.mkPen("#475569", width=3),
                symbol="o",
                symbolBrush="#475569",
                symbolPen="#475569",
                symbolSize=10,
            ),
            "Año anterior",
        )
        legend.addItem(
            pg.PlotDataItem(
                [],
                [],
                pen=pg.mkPen("#2563EB", width=3),
                symbol="o",
                symbolBrush="#2563EB",
                symbolPen="#2563EB",
                symbolSize=10,
            ),
            "Año actual",
        )

    @staticmethod
    def _build_tooltip(month: int, prev_value: float, curr_value: float) -> str:
        label = MONTH_NAMES[month - 1] if 1 <= month <= 12 else str(month)
        prev_text = f"{prev_value:.1f}".replace(".", ",")
        curr_text = f"{curr_value:.1f}".replace(".", ",")
        return f"{label}\nAño anterior: {prev_text} kg\nAño actual: {curr_text} kg"

    def _on_scene_mouse_moved(self, pos) -> None:
        if self._plot is None or not self._hover_regions:
            self._clear_hover_tooltip()
            return
        view_box = self._plot.getPlotItem().vb
        if view_box.sceneBoundingRect().contains(pos):
            mouse_point = view_box.mapSceneToView(pos)
            x_pos = float(mouse_point.x())
            y_pos = float(mouse_point.y())
            bar = self._find_bar_at_pos(x_pos, y_pos)
            if bar is None and self._active_bar_key is not None:
                bar = self._find_bar_at_pos(x_pos, y_pos, key=self._active_bar_key, expanded=True)
            if bar is not None:
                self._show_bar_tooltip(bar, pos)
                return
        self._clear_hover_tooltip()

    def _find_bar_at_pos(self, x_pos: float, y_pos: float, key: tuple[int, str] | None = None, expanded: bool = False):
        x_margin = 0.12 if expanded else 0.02
        y_margin = self._hover_y_margin if expanded else 0.0
        for bar in self._hover_regions:
            month = int(bar["month"])
            series = str(bar["series"])
            bar_key = (month, series)
            if key is not None and bar_key != key:
                continue
            x1 = float(bar["x1"]) - x_margin
            x2 = float(bar["x2"]) + x_margin
            y1 = float(bar["y1"]) - y_margin
            y2 = float(bar["y2"]) + y_margin
            if x1 <= x_pos <= x2 and y1 <= y_pos <= y2:
                return bar
        return None

    def _show_bar_tooltip(self, bar, pos) -> None:
        month = int(bar["month"])
        series = str(bar["series"])
        value = float(bar["value"])
        prev_value = value if series == "prev" else self._value_for_month(month, "prev")
        curr_value = value if series == "curr" else self._value_for_month(month, "curr")
        self._active_bar_key = (month, series)
        self._tooltip_text = self._build_tooltip(month, prev_value, curr_value)
        scene_pos = self._plot.mapFromScene(pos)
        if hasattr(scene_pos, "toPoint"):
            scene_pos = scene_pos.toPoint()
        self._tooltip_global_pos = self._plot.mapToGlobal(scene_pos)
        self._hover_refresh_timer.start()
        QToolTip.showText(
            self._tooltip_global_pos,
            self._tooltip_text,
            self._plot,
            self._plot.rect(),
            10000,
        )

    def _refresh_hover_tooltip(self) -> None:
        if not self.isVisible() or not self.underMouse():
            self._clear_hover_tooltip()
            return
        if self._plot is None or self._active_bar_key is None:
            return
        if not self._tooltip_text or self._tooltip_global_pos is None:
            return
        QToolTip.showText(
            self._tooltip_global_pos,
            self._tooltip_text,
            self._plot,
            self._plot.rect(),
            10000,
        )

    def _clear_hover_tooltip(self) -> None:
        self._active_bar_key = None
        self._tooltip_text = ""
        self._tooltip_global_pos = None
        self._hover_refresh_timer.stop()
        QToolTip.hideText()

    def leaveEvent(self, event) -> None:
        self._clear_hover_tooltip()
        super().leaveEvent(event)

    def hideEvent(self, event) -> None:
        self._clear_hover_tooltip()
        super().hideEvent(event)

    def set_chart_mode(self, chart_mode: str) -> None:
        normalized = str(chart_mode or "").strip().lower()
        if normalized not in {"bar", "line"}:
            normalized = "bar"
        if normalized == self._chart_mode:
            return
        self._chart_mode = normalized
        if self._points:
            self.set_series(self._title, self._subtitle, self._points)

    def chart_mode(self) -> str:
        return self._chart_mode

    def _value_for_month(self, month: int, series: str) -> float:
        for point in self._points:
            if int(point.month or 0) != month:
                continue
            if series == "prev":
                return float(point.kilos_prev or 0.0)
            return float(point.kilos_curr or 0.0)
        return 0.0

    @staticmethod
    def _nice_step(max_value: float) -> float:
        raw = max(float(max_value or 0.0) / 5.0, 1.0)
        magnitude = 10.0 ** max(0, int(math.floor(math.log10(raw))))
        for factor in (1.0, 2.0, 2.5, 5.0, 10.0):
            step = magnitude * factor
            if raw <= step:
                return step
        return magnitude * 10.0


class MonthlySalesDialog(QDialog):
    def __init__(
        self,
        *,
        title: str,
        subtitle: str,
        points: list[SalesMonthlyComparisonPoint],
        parent: QWidget | None = None,
        explicit_modes: bool = False,
    ) -> None:
        super().__init__(parent)
        self._chart_mode = "bar"
        self.setWindowTitle(title)
        screen = self.screen() or QApplication.primaryScreen()
        if screen is not None:
            available = screen.availableGeometry()
            self.resize(min(880, max(680, available.width() - 64)), min(500, max(360, available.height() - 96)))
            self.setMinimumSize(min(700, max(600, available.width() - 180)), min(340, max(300, available.height() - 220)))
        else:
            self.resize(780, 420)
            self.setMinimumSize(640, 320)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(10, 10, 10, 10)
        layout.setSpacing(6)

        header = QVBoxLayout()
        title_label = QLabel(title)
        title_font = QFont()
        title_font.setPointSize(12)
        title_font.setBold(True)
        title_label.setFont(title_font)
        title_label.setStyleSheet("color: #111827;")
        header.addWidget(title_label)
        if subtitle:
            subtitle_label = QLabel(subtitle)
            subtitle_label.setWordWrap(True)
            subtitle_font = QFont()
            subtitle_font.setPointSize(9)
            subtitle_label.setFont(subtitle_font)
            subtitle_label.setStyleSheet("color: #6B7280;")
            header.addWidget(subtitle_label)
        layout.addLayout(header)

        chart = MonthlySalesChartWidget(self)
        chart.set_series(title, subtitle, points)
        layout.addWidget(chart, 1)

        bottom_row = QHBoxLayout()
        bottom_row.setContentsMargins(0, 0, 0, 0)
        bottom_row.setSpacing(8)

        self.chart_mode_btn = QToolButton()
        self.chart_mode_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.chart_mode_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonIconOnly)
        self.chart_mode_btn.setIconSize(QSize(18, 18))
        self.chart_mode_btn.setFixedSize(40, 36)
        self.chart_mode_btn.setStyleSheet(
            "QToolButton {"
            "background-color: #FDE68A;"
            "border: 1px solid #F59E0B;"
            "border-radius: 8px;"
            "}"
            "QToolButton:hover { background-color: #FCD34D; }"
            "QToolButton:pressed { background-color: #FBBF24; }"
        )
        self.chart_mode_btn.clicked.connect(lambda: self._toggle_chart_mode(chart))
        bottom_row.addWidget(self.chart_mode_btn)
        if explicit_modes:
            self.chart_mode_btn.hide()
            self.mode_buttons = QButtonGroup(self)
            for mode, title, icon in (("bar", "Barras", CHART_COLUMN_ICON_PATH), ("line", "Líneas", CHART_LINE_ICON_PATH)):
                button = QPushButton(title)
                button.setCheckable(True)
                button.setChecked(mode == "bar")
                button.setIcon(QIcon(str(icon)))
                button.clicked.connect(lambda _checked, value=mode: chart.set_chart_mode(value))
                self.mode_buttons.addButton(button)
                bottom_row.addWidget(button)


        bottom_row.addStretch(1)

        close_btn = QPushButton("Close")
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.setFixedSize(88, 36)
        close_btn.clicked.connect(self.reject)
        bottom_row.addWidget(close_btn)
        layout.addLayout(bottom_row)
        self._sync_chart_mode_button(chart)

    def _sync_chart_mode_button(self, chart: MonthlySalesChartWidget) -> None:
        is_bar = chart.chart_mode() == "bar"
        self.chart_mode_btn.setIcon(QIcon(str(CHART_COLUMN_ICON_PATH if is_bar else CHART_LINE_ICON_PATH)))
        self.chart_mode_btn.setToolTip("Cambiar a gráfico de líneas" if is_bar else "Cambiar a gráfico de barras")

    def _toggle_chart_mode(self, chart: MonthlySalesChartWidget) -> None:
        next_mode = "line" if chart.chart_mode() == "bar" else "bar"
        chart.set_chart_mode(next_mode)
        self._sync_chart_mode_button(chart)


class SalesAnalysisDialog(QDialog):
    def __init__(
        self,
        *,
        title: str,
        defaults: dict[str, object],
        sales_service: SalesAnnualComparisonService,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self._defaults = dict(defaults or {})
        self._assistant = SalesQueryAssistantService(sales_service=sales_service)
        self._report_export_service = ReportExportService()
        self.setWindowTitle(title)
        screen = self.screen() or QApplication.primaryScreen()
        if screen is not None:
            available = screen.availableGeometry()
            self.resize(min(920, max(760, available.width() - 120)), min(700, max(520, available.height() - 140)))
            self.setMinimumSize(min(780, max(680, available.width() - 220)), min(560, max(420, available.height() - 260)))
        else:
            self.resize(860, 620)
            self.setMinimumSize(720, 520)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(12, 12, 12, 12)
        layout.setSpacing(8)

        title_label = QLabel("Asistente de análisis de ventas")
        title_font = QFont()
        title_font.setPointSize(12)
        title_font.setBold(True)
        title_label.setFont(title_font)
        title_label.setStyleSheet("color: #111827;")
        layout.addWidget(title_label)

        context_label = QLabel("Escribe la consulta y pulsa Consultar. La respuesta aparecerá debajo.")
        context_label.setWordWrap(True)
        context_label.setStyleSheet("color: #6B7280;")
        layout.addWidget(context_label)

        question_label = QLabel("Consulta")
        question_label.setStyleSheet("color: #374151; font-weight: 600;")
        layout.addWidget(question_label)

        self.question_edit = QPlainTextEdit()
        self.question_edit.setPlaceholderText("Ejemplo: resume los productos con mayor crecimiento y detecta caídas relevantes.")
        self.question_edit.setFixedHeight(120)
        layout.addWidget(self.question_edit)

        response_label = QLabel("Respuesta")
        response_label.setStyleSheet("color: #374151; font-weight: 600;")
        layout.addWidget(response_label)

        self.response_edit = QPlainTextEdit()
        self.response_edit.setReadOnly(True)
        self.response_edit.setPlaceholderText("La respuesta del asistente aparecerá aquí.")
        layout.addWidget(self.response_edit, 1)

        bottom_row = QHBoxLayout()
        bottom_row.setContentsMargins(0, 0, 0, 0)
        bottom_row.setSpacing(8)

        self.consult_btn = QPushButton("Consultar")
        self.consult_btn.setProperty("btnRole", "warning")
        self.consult_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.consult_btn.clicked.connect(self._consult)
        bottom_row.addWidget(self.consult_btn)

        bottom_row.addStretch(1)

        center_actions = QWidget()
        center_actions_layout = QHBoxLayout(center_actions)
        center_actions_layout.setContentsMargins(0, 0, 0, 0)
        center_actions_layout.setSpacing(8)

        self.print_btn = QPushButton("Imprimir")
        self.print_btn.setProperty("btnRole", "secondary")
        self.print_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.print_btn.clicked.connect(self._print_response)
        center_actions_layout.addWidget(self.print_btn)

        self.export_excel_btn = QPushButton("Excel")
        self.export_excel_btn.setProperty("btnRole", "secondary")
        self.export_excel_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.export_excel_btn.clicked.connect(self._export_response_excel)
        center_actions_layout.addWidget(self.export_excel_btn)

        self.export_pdf_btn = QPushButton("PDF")
        self.export_pdf_btn.setProperty("btnRole", "secondary")
        self.export_pdf_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.export_pdf_btn.clicked.connect(self._export_response_pdf)
        center_actions_layout.addWidget(self.export_pdf_btn)

        bottom_row.addWidget(center_actions)

        bottom_row.addStretch(1)

        close_btn = QPushButton("Cerrar")
        close_btn.setProperty("btnRole", "danger")
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.clicked.connect(self.reject)
        bottom_row.addWidget(close_btn)
        layout.addLayout(bottom_row)

    def _consult(self) -> None:
        question = str(self.question_edit.toPlainText() or "").strip()
        if not question:
            QMessageBox.warning(self, "Análisis de ventas", "Escribe una consulta antes de iniciar el análisis.")
            return
        self.consult_btn.setEnabled(False)
        self.response_edit.setPlainText("Analizando la consulta...")
        QApplication.setOverrideCursor(QCursor(Qt.CursorShape.WaitCursor))
        try:
            # The analysis query must not inherit the visible sales-page filters.
            result = self._assistant.answer(question, {})
        finally:
            QApplication.restoreOverrideCursor()
            self.consult_btn.setEnabled(True)
        output = result.text.strip() if result.ok else result.message.strip()
        if not output:
            output = "Sin respuesta."
        self.response_edit.setPlainText(output)

    def _response_text(self) -> str:
        return str(self.response_edit.toPlainText() or "").strip()

    def _response_lines(self) -> list[str]:
        text = self._response_text()
        if not text:
            return []
        return [line.rstrip() for line in text.splitlines() if line.strip()]

    def _export_response_excel(self) -> None:
        lines = self._response_lines()
        if not lines:
            QMessageBox.warning(self, "Análisis de ventas", "No hay respuesta para exportar.")
            return
        default = str(self._report_export_service.default_path(self.windowTitle(), "xlsx", folder="sales_analysis"))
        path, _ = QFileDialog.getSaveFileName(self, "Exportar respuesta a Excel", default, "Excel (*.xlsx)")
        if not path:
            return
        out = self._report_export_service.export_excel(path, self.windowTitle(), ["Respuesta"], [[line] for line in lines], sheet_title="Analisis ventas")
        QMessageBox.information(self, "Análisis de ventas", f"Excel exportado:\n{out}")

    def _export_response_pdf(self) -> None:
        lines = self._response_lines()
        if not lines:
            QMessageBox.warning(self, "Análisis de ventas", "No hay respuesta para exportar.")
            return
        default = str(self._report_export_service.default_path(self.windowTitle(), "pdf", folder="sales_analysis"))
        path, _ = QFileDialog.getSaveFileName(self, "Exportar respuesta a PDF", default, "PDF (*.pdf)")
        if not path:
            return
        out = self._report_export_service.export_pdf(path, self.windowTitle(), ["Respuesta"], [[line] for line in lines])
        QMessageBox.information(self, "Análisis de ventas", f"PDF exportado:\n{out}")

    def _print_response(self) -> None:
        text = self._response_text()
        if not text:
            QMessageBox.warning(self, "Análisis de ventas", "No hay respuesta para imprimir.")
            return
        printer = QPrinter(QPrinter.PrinterMode.HighResolution)
        printer.setPageOrientation(QPrinter.Orientation.Portrait)
        dialog = QPrintDialog(printer, self)
        if dialog.exec() != QPrintDialog.DialogCode.Accepted:
            return
        document = QTextDocument()
        document.setPlainText(text)
        document.print_(printer)


class SalesExcelExportDialog(QDialog):
    def __init__(self, source_label: str, *, client_groupable: bool, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setWindowTitle(f"Exportar ventas a Excel - {source_label}")
        self.setModal(True)
        self.setMinimumWidth(520)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(10)

        title = QLabel("Configurar exportación")
        title_font = QFont()
        title_font.setPointSize(11)
        title_font.setBold(True)
        title.setFont(title_font)
        layout.addWidget(title)

        group_box = QWidget()
        group_layout = QVBoxLayout(group_box)
        group_layout.setContentsMargins(0, 0, 0, 0)
        group_layout.setSpacing(8)

        group_hint = QLabel("Selecciona una o varias agrupaciones. Se aplican en cascada, no se sustituyen.")
        group_hint.setWordWrap(True)
        group_hint.setStyleSheet("color: #6B7280;")
        group_layout.addWidget(group_hint)

        self.group_checks: list[tuple[str, QCheckBox]] = []

        def add_group_check(label: str, key: str, checked: bool = False, enabled: bool = True, tooltip: str = "") -> None:
            check = QCheckBox(label)
            check.setChecked(checked)
            check.setEnabled(enabled)
            if tooltip:
                check.setToolTip(tooltip)
            self.group_checks.append((key, check))
            group_layout.addWidget(check)

        add_group_check("Mes", "month", checked=True)
        add_group_check(
            "Cliente",
            "client",
            checked=False,
            enabled=client_groupable,
            tooltip="Solo disponible cuando el filtro Cliente está en Todos.",
        )
        add_group_check("Fabricante", "manufacturer", checked=False)
        add_group_check("Familia", "family", checked=False)
        add_group_check("Subfamilia", "subfamily", checked=False)

        layout.addWidget(group_box)

        form = QFormLayout()
        form.setLabelAlignment(Qt.AlignmentFlag.AlignLeft)
        form.setFormAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignTop)
        form.setHorizontalSpacing(12)
        form.setVerticalSpacing(10)

        self.sort_combo = QComboBox()
        self.sort_combo.addItem("Código", "codigo")
        self.sort_combo.addItem("Producto", "nombre")
        self.sort_combo.addItem("Kilos anterior", "kilos_prev")
        self.sort_combo.addItem("S/C anterior", "sc_prev")
        self.sort_combo.addItem("Ventas anterior", "ventas_prev")
        self.sort_combo.addItem("Kilos actual", "kilos_curr")
        self.sort_combo.addItem("S/C actual", "sc_curr")
        self.sort_combo.addItem("Ventas actual", "ventas_curr")
        self.sort_combo.addItem("Delta kg", "delta_kg")
        self.sort_combo.addItem("Delta kg %", "delta_kg_pct")
        self.sort_combo.addItem("Delta €", "delta_ventas")
        self.sort_combo.addItem("Delta € %", "delta_ventas_pct")
        self.sort_combo.setCurrentIndex(self.sort_combo.findData("ventas_curr"))
        form.addRow("Ordenar por", self.sort_combo)

        self.direction_combo = QComboBox()
        self.direction_combo.addItem("Ascendente", "asc")
        self.direction_combo.addItem("Descendente", "desc")
        self.direction_combo.setCurrentIndex(self.direction_combo.findData("desc"))
        form.addRow("Dirección", self.direction_combo)

        self.subtotals_check = QCheckBox("Incluir subtotales por grupo")
        self.subtotals_check.setChecked(True)
        form.addRow("", self.subtotals_check)

        layout.addLayout(form)

        hint = QLabel(
            "Si eliges Mes, se exportan los meses hasta el filtro seleccionado. "
            "Con Acumulado activado, cada mes usa el acumulado correspondiente."
        )
        hint.setWordWrap(True)
        hint.setStyleSheet("color: #6B7280;")
        layout.addWidget(hint)

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Cancel | QDialogButtonBox.StandardButton.Ok)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        ok_button = buttons.button(QDialogButtonBox.StandardButton.Ok)
        if ok_button is not None:
            ok_button.setDefault(True)
            ok_button.setAutoDefault(True)
        layout.addWidget(buttons)

        note = QLabel("Cliente solo aparece si el filtro Cliente está en Todos.")
        note.setWordWrap(True)
        note.setStyleSheet("color: #6B7280;")
        layout.addWidget(note)

    def export_options(self) -> dict[str, object]:
        return {
            "group_levels": [key for key, check in self.group_checks if check.isEnabled() and check.isChecked()],
            "sort_by": str(self.sort_combo.currentData() or "ventas_curr"),
            "direction": str(self.direction_combo.currentData() or "desc"),
            "subtotals": bool(self.subtotals_check.isChecked()),
        }


@dataclass(frozen=True)
class SalesClientSelectionRow:
    cliente_id: str
    cliente_nombre: str
    cliente_tipo: str
    search_text: str


class SalesClientSelectDialog(QDialog):
    def __init__(
        self,
        clients: list[SalesClientSelectionRow],
        *,
        selected_client_id: str = "",
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setWindowTitle("Seleccionar cliente")
        self.setModal(True)
        self.resize(760, 560)
        self.setMinimumSize(680, 480)
        self._clients = clients
        self._selected_client_id = str(selected_client_id or "").strip()
        self._selected_client_name = ""
        self._build_ui()
        self._refresh_table()

    def _build_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(10)

        title = QLabel("Seleccionar cliente")
        title_font = QFont()
        title_font.setPointSize(12)
        title_font.setBold(True)
        title.setFont(title_font)
        layout.addWidget(title)

        hint = QLabel("Escribe una ocurrencia para filtrar la lista. Haz doble clic sobre un cliente para seleccionarlo.")
        hint.setWordWrap(True)
        hint.setStyleSheet("color: #6B7280;")
        layout.addWidget(hint)

        self.search_edit = QLineEdit()
        self.search_edit.setPlaceholderText("Filtrar por nombre, código o fiscal...")
        self.search_edit.textChanged.connect(self._refresh_table)
        layout.addWidget(self.search_edit)

        self.clients_table = QTableWidget(0, 1)
        self.clients_table.setHorizontalHeaderLabels(["Cliente"])
        self.clients_table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.clients_table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.clients_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.clients_table.verticalHeader().setVisible(False)
        self.clients_table.setAlternatingRowColors(True)
        self.clients_table.setSortingEnabled(False)
        self.clients_table.cellDoubleClicked.connect(self._accept_row)
        header = self.clients_table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.clients_table, 1)

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText("Seleccionar")
        buttons.accepted.connect(self._accept_selected)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def _normalize(self, text: str) -> str:
        cleaned = unicodedata.normalize("NFKD", str(text or ""))
        return "".join(ch for ch in cleaned if not unicodedata.combining(ch)).casefold().strip()

    def _refresh_table(self) -> None:
        needle = self._normalize(self.search_edit.text())
        filtered: list[SalesClientSelectionRow] = []
        for client in self._clients:
            if not needle or needle in client.search_text:
                filtered.append(client)

        self.clients_table.setRowCount(len(filtered))
        match_row = -1
        for row_idx, client in enumerate(filtered):
            name_item = QTableWidgetItem(client.cliente_nombre)
            name_item.setToolTip(client.cliente_nombre)
            name_item.setData(Qt.ItemDataRole.UserRole, client.cliente_id)
            name_item.setData(Qt.ItemDataRole.UserRole + 1, client.cliente_nombre)
            name_item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            self.clients_table.setItem(row_idx, 0, name_item)
            if client.cliente_id == self._selected_client_id:
                match_row = row_idx

        if match_row >= 0:
            self.clients_table.selectRow(match_row)
            self.clients_table.scrollToItem(self.clients_table.item(match_row, 0))
        self.clients_table.resizeRowsToContents()

    def _accept_row(self, row: int, _column: int) -> None:
        item = self.clients_table.item(row, 0)
        if item is None:
            return
        self._selected_client_id = str(item.data(Qt.ItemDataRole.UserRole) or "").strip()
        self._selected_client_name = str(item.data(Qt.ItemDataRole.UserRole + 1) or item.text() or "").strip()
        if not self._selected_client_id:
            return
        self.accept()

    def _accept_selected(self) -> None:
        current_row = self.clients_table.currentRow()
        if current_row < 0:
            selected_rows = self.clients_table.selectionModel().selectedRows() if self.clients_table.selectionModel() else []
            if not selected_rows:
                return
            current_row = int(selected_rows[0].row())
        self._accept_row(current_row, 0)

    def selected_client(self) -> tuple[str, str]:
        return self._selected_client_id, self._selected_client_name


class SalesToolsDialog(QDialog):
    def __init__(
        self,
        *,
        mode: str = "ireks",
        on_import_completed=None,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self._mode = mode if mode in {"ireks", "igsa", "clientes"} else "ireks"
        self.setWindowTitle(self._dialog_title())
        self.setModal(True)
        self.resize(980, 620)
        self.setMinimumSize(900, 560)
        self._on_import_completed = on_import_completed
        self._export_service = DbExportService()
        self._import_service = SettingsSalesImportService()
        self._sales_reconciliation_service = SalesReconciliationService()
        self._sales_tools_service = SalesToolsService()
        self._history_limit = 40
        self._history_rows_cache: list[SalesToolsHistoryRow] = []
        self._build_ui()
        self._refresh_history()

    def _dialog_title(self) -> str:
        if self._mode == "igsa":
            return "Herramienta de ventas - IGSA"
        if self._mode == "clientes":
            return "Herramienta de ventas - clientes"
        return "Herramientas de ventas - IREKS"

    def _subtitle_text(self) -> str:
        if self._mode == "igsa":
            return "Importación con previsualización de ventas IGSA y salidas de almacén."
        if self._mode == "clientes":
            return "Acceso rápido a importación e histórico de ventas clientes."
        return "Acceso rápido a exportación, importación e histórico de IREKS."

    def _export_card_title(self) -> str:
        if self._mode == "igsa":
            return "Ventas IGSA"
        if self._mode == "clientes":
            return "Ventas clientes"
        return "Ventas IREKS"

    def _export_card_description(self) -> str:
        if self._mode == "igsa":
            return "Importa la hoja consolidado y registra las salidas de almacén."
        if self._mode == "clientes":
            return "Gestión de ventas clientes."
        return "Gestiona exportación e importación de ventas IREKS."

    def _history_title(self) -> str:
        if self._mode == "igsa":
            return "Histórico IGSA"
        if self._mode == "clientes":
            return "Histórico clientes"
        return "Histórico IREKS"

    def _history_description(self) -> str:
        if self._mode == "igsa":
            return "Últimas operaciones de importación de ventas IGSA."
        if self._mode == "clientes":
            return "Últimas operaciones de importación de ventas clientes."
        return "Últimas operaciones de exportación e importación."

    def _build_ui(self) -> None:
        self.setObjectName("salesToolsDialog")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(16, 14, 16, 14)
        layout.setSpacing(12)

        title = QLabel(self._dialog_title())
        title.setProperty("role", "pageTitle")
        title.setStyleSheet("font-size: 22px; font-weight: 700; color: #14213D;")
        layout.addWidget(title)

        subtitle = QLabel(self._subtitle_text())
        subtitle.setWordWrap(True)
        subtitle.setStyleSheet("color: #4B5F7A; font-size: 12px;")
        layout.addWidget(subtitle)

        export_card = QFrame()
        export_card.setObjectName("salesToolsCard")
        export_layout = QHBoxLayout(export_card)
        export_layout.setContentsMargins(14, 14, 14, 14)
        export_layout.setSpacing(14)

        export_left = QHBoxLayout()
        export_left.setSpacing(12)
        export_icon = self._make_icon_label(SALES_IREKS_ICON_PATH, "#EAF2FF")
        export_left.addWidget(export_icon, 0, Qt.AlignmentFlag.AlignTop)

        export_text = QVBoxLayout()
        export_text.setSpacing(4)
        export_title = QLabel(self._export_card_title())
        export_title.setStyleSheet("font-size: 22px; font-weight: 700; color: #14213D;")
        export_text.addWidget(export_title)
        export_desc = QLabel(self._export_card_description())
        export_desc.setWordWrap(True)
        export_desc.setStyleSheet("font-size: 13px; color: #4B5F7A;")
        export_text.addWidget(export_desc)
        export_text.addStretch(1)
        export_left.addLayout(export_text, 1)
        export_layout.addLayout(export_left, 1)

        button_row = QHBoxLayout()
        button_row.setSpacing(10)
        self.export_btn = self._make_action_button(
            "Exportar",
            EXPORT_ICON_PATH,
            background="#E5EEFF",
            border="#AFC8F7",
            foreground="#214EAA",
        )
        if self._mode == "ireks":
            self.export_btn.clicked.connect(self._export_ireks_sales)
        else:
            self.export_btn.setEnabled(False)
            self.export_btn.setToolTip("Exportación pendiente.")
        button_row.addWidget(self.export_btn)

        self.import_btn = self._make_action_button(
            "Importar",
            IMPORT_ICON_PATH,
            background="#E6F7E9",
            border="#AAD9B4",
            foreground="#1D7D4D",
        )
        self.import_btn.clicked.connect(self._import_ireks_sales)
        button_row.addWidget(self.import_btn)
        if self._mode == "igsa":
            self.review_monthly_btn = self._make_action_button(
                "Revisión mensual",
                SHEET_ICON_PATH,
                background="#EAF2FF",
                border="#AFC8F7",
                foreground="#214EAA",
            )
            self.review_monthly_btn.clicked.connect(self._open_igsa_monthly_review)
            button_row.addWidget(self.review_monthly_btn)
        if self._mode == "clientes":
            self.manage_imports_btn = self._make_action_button(
                "Importaciones",
                DATABASE_DOWN_ICON_PATH,
                background="#F2ECFF",
                border="#C8B6E8",
                foreground="#6C4AA3",
            )
            self.manage_imports_btn.clicked.connect(self._open_clientes_import_management_dialog)
            button_row.addWidget(self.manage_imports_btn)
        export_layout.addLayout(button_row)
        layout.addWidget(export_card)

        history_card = QFrame()
        history_card.setObjectName("salesToolsCard")
        history_layout = QVBoxLayout(history_card)
        history_layout.setContentsMargins(14, 14, 14, 14)
        history_layout.setSpacing(10)

        history_header = QHBoxLayout()
        history_header.setSpacing(10)
        history_icon = self._make_icon_label(HISTORY_ICON_PATH, "#EFE9FF")
        history_header.addWidget(history_icon, 0, Qt.AlignmentFlag.AlignTop)

        header_text = QVBoxLayout()
        header_text.setSpacing(3)
        header_title = QLabel(self._history_title())
        header_title.setStyleSheet("font-size: 20px; font-weight: 700; color: #14213D;")
        header_text.addWidget(header_title)
        header_desc = QLabel(self._history_description())
        header_desc.setWordWrap(True)
        header_desc.setStyleSheet("font-size: 12px; color: #5E708A;")
        header_text.addWidget(header_desc)
        history_header.addLayout(header_text, 1)

        history_filter_panel = QHBoxLayout()
        history_filter_panel.setSpacing(6)
        filter_icon = self._make_small_icon_label(FILTER_ICON_PATH, "#EEF2FF")
        history_filter_panel.addWidget(filter_icon)
        self.history_filter_combo = QComboBox()
        self.history_filter_combo.addItem("Todos", "all")
        self.history_filter_combo.addItem("Exportaciones", "export")
        self.history_filter_combo.addItem("Importaciones", "import")
        self.history_filter_combo.addItem("Reversiones", "revert")
        self.history_filter_combo.currentIndexChanged.connect(lambda *_: self._refresh_history())
        self.history_filter_combo.setMinimumWidth(190)
        self.history_filter_combo.setStyleSheet(
            """
            QComboBox {
                background: #FFFFFF;
                border: 1px solid #D7E0EC;
                border-radius: 10px;
                padding: 8px 12px;
                color: #14213D;
                min-height: 36px;
            }
            QComboBox::drop-down {
                border: none;
                width: 26px;
            }
            """
        )
        history_filter_panel.addWidget(self.history_filter_combo)
        history_header.addLayout(history_filter_panel, 0)
        history_layout.addLayout(history_header)

        self.history_table = QTableWidget(0, 4)
        self.history_table.setObjectName("salesToolsHistoryTable")
        self.history_table.setHorizontalHeaderLabels(["Fecha", "Acción", "Detalle", "Estado"])
        self.history_table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.history_table.setSelectionMode(QAbstractItemView.SelectionMode.NoSelection)
        self.history_table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.history_table.verticalHeader().setVisible(False)
        self.history_table.setAlternatingRowColors(True)
        self.history_table.setShowGrid(False)
        self.history_table.setWordWrap(False)
        self.history_table.setFrameShape(QFrame.Shape.NoFrame)
        self.history_table.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.history_table.setStyleSheet(
            """
            QTableWidget#salesToolsHistoryTable {
                background: #FFFFFF;
                border: 1px solid #D7E0EC;
                border-radius: 12px;
                gridline-color: #E5ECF5;
            }
            QTableWidget#salesToolsHistoryTable::item {
                padding: 6px 10px;
                border: none;
            }
            QTableWidget#salesToolsHistoryTable::item:selected {
                background: #F6FAFF;
                color: #14213D;
            }
            """
        )
        header = self.history_table.horizontalHeader()
        header.setDefaultAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
        header.setStretchLastSection(False)
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        self.history_table.setColumnWidth(0, 160)
        self.history_table.setColumnWidth(1, 150)
        self.history_table.setColumnWidth(3, 160)
        self.history_table.verticalHeader().setDefaultSectionSize(36)
        self.history_table.cellDoubleClicked.connect(self._on_history_cell_double_clicked)
        history_layout.addWidget(self.history_table, 1)

        self.history_empty_label = QLabel("Sin operaciones registradas todavía.")
        self.history_empty_label.setStyleSheet("color: #6B7280; font-style: italic; padding: 2px 2px 0 2px;")
        history_layout.addWidget(self.history_empty_label)

        layout.addWidget(history_card, 1)

        footer = QHBoxLayout()
        footer.addStretch(1)
        close_btn = QPushButton("Cerrar")
        close_btn.setMinimumWidth(138)
        close_btn.setMinimumHeight(42)
        close_btn.setStyleSheet(
            """
            QPushButton {
                background: #FFFFFF;
                color: #14213D;
                border: 1px solid #C9D6E5;
                border-radius: 10px;
                font-size: 14px;
                font-weight: 600;
                padding: 0 18px;
            }
            QPushButton:hover {
                background: #F6FAFF;
            }
            """
        )
        close_btn.clicked.connect(self.reject)
        footer.addWidget(close_btn)
        layout.addLayout(footer)

        self.setStyleSheet(
            """
            QDialog#salesToolsDialog {
                background: #F8FBFF;
            }
            QFrame#salesToolsCard {
                background: #FFFFFF;
                border: 1px solid #D7E0EC;
                border-radius: 14px;
            }
            """
        )

    def _make_icon_label(self, icon_path: Path, background: str) -> QLabel:
        label = QLabel()
        label.setFixedSize(54, 54)
        label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        label.setStyleSheet(f"background: {background}; border-radius: 27px;")
        pixmap = QIcon(str(icon_path)).pixmap(28, 28)
        label.setPixmap(pixmap)
        return label

    def _make_small_icon_label(self, icon_path: Path, background: str) -> QLabel:
        label = QLabel()
        label.setFixedSize(32, 32)
        label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        label.setStyleSheet(f"background: {background}; border-radius: 16px;")
        pixmap = QIcon(str(icon_path)).pixmap(16, 16)
        label.setPixmap(pixmap)
        return label

    def _make_action_button(
        self,
        text: str,
        icon_path: Path,
        *,
        background: str,
        border: str,
        foreground: str,
    ) -> QToolButton:
        button = QToolButton()
        button.setIcon(QIcon(str(icon_path)))
        button.setIconSize(QSize(22, 22))
        button.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextUnderIcon)
        button.setCursor(Qt.CursorShape.PointingHandCursor)
        button.setMinimumSize(194, 104)
        button.setStyleSheet(
            f"""
            QToolButton {{
                background: {background};
                border: 1px solid {border};
                border-radius: 12px;
                color: {foreground};
                font-size: 17px;
                font-weight: 700;
                padding: 10px 14px 12px;
            }}
            QToolButton:hover {{
                background: {'#DCE9FF' if background == '#E5EEFF' else '#DDF3E4'};
            }}
            QToolButton:pressed {{
                background: {'#CBDDFA' if background == '#E5EEFF' else '#C8E8D1'};
            }}
            """
        )
        button.setText(text)
        return button

    def _history_status_def(self, status: str) -> tuple[str, Path, str, str]:
        clean = str(status or "").strip().lower()
        if clean == "error":
            return "Error", ERROR_ICON_PATH, "#B42318", "#FEF3F2"
        if clean == "warning":
            return "Con advertencias", ALERT_ICON_PATH, "#B54708", "#FFFAEB"
        return "Completado", CHECK_ICON_PATH, "#067647", "#ECFDF3"

    def _action_label(self, action: str) -> tuple[str, Path]:
        clean = str(action or "").strip().lower()
        if clean == "export":
            return "Exportación", EXPORT_ICON_PATH
        if clean in {"revert", "undo", "delete", "cleanup"}:
            return "Reversión", DATABASE_DOWN_ICON_PATH
        return "Importación", IMPORT_ICON_PATH

    def _ensure_history_table(self) -> None:
        self._sales_tools_service.ensure_history_table()

    def _record_history(
        self,
        *,
        action: str,
        detail: str,
        status: str,
        message: str,
        warnings: list[str] | None = None,
    ) -> None:
        self._ensure_history_table()
        created_at = datetime.now().isoformat(timespec="seconds")
        warnings_json = json.dumps(list(warnings or []), ensure_ascii=False)
        self._sales_tools_service.record_history(
            created_at=created_at,
            action=action,
            detail=detail,
            status=status,
            message=message,
            warnings_json=warnings_json,
        )

    def _load_history_rows(self, limit: int | None = None) -> list[SalesToolsHistoryRow]:
        safe_limit = self._history_limit if limit is None else max(1, min(int(limit), 200))
        action_filter = str(self.history_filter_combo.currentData() or "all").strip().lower()
        return self._sales_tools_service.load_history_rows(limit=safe_limit, action_filter=action_filter)

    def _refresh_history(self) -> None:
        rows = self._load_history_rows()
        self._history_rows_cache = rows
        self.history_table.setRowCount(len(rows))
        self.history_empty_label.setVisible(not rows)

        for row_idx, row in enumerate(rows):
            created_at = row.created_at.replace("T", " ")
            try:
                created_at = datetime.fromisoformat(row.created_at).strftime("%d/%m/%Y %H:%M")
            except Exception:  # noqa: BLE001
                pass

            action_label, action_icon = self._action_label(row.action)
            status_label, status_icon, status_color, status_bg = self._history_status_def(row.status)
            detail_text = row.detail or "-"
            detail_note = row.message or ""

            created_item = QTableWidgetItem(created_at)
            action_item = QTableWidgetItem(action_label)
            action_item.setIcon(QIcon(str(action_icon)))
            detail_item = QTableWidgetItem(detail_text)
            status_item = QTableWidgetItem(status_label)
            status_item.setIcon(QIcon(str(status_icon)))

            for item in (created_item, action_item, detail_item, status_item):
                item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
                item.setForeground(QBrush(QColor("#14213D")))

            detail_item.setToolTip(detail_note or detail_text)
            status_item.setForeground(QBrush(QColor(status_color)))
            status_item.setBackground(QBrush(QColor(status_bg)))
            action_item.setForeground(QBrush(QColor("#214EAA" if row.action == "export" else "#1D7D4D")))

            self.history_table.setItem(row_idx, 0, created_item)
            self.history_table.setItem(row_idx, 1, action_item)
            self.history_table.setItem(row_idx, 2, detail_item)
            self.history_table.setItem(row_idx, 3, status_item)

        self.history_table.resizeRowsToContents()

    def _on_history_cell_double_clicked(self, row: int, _column: int) -> None:
        if row < 0 or row >= len(self._history_rows_cache):
            return
        history_row = self._history_rows_cache[row]
        if str(history_row.status or "").strip().lower() != "warning":
            return
        warnings = self._parse_history_warnings(history_row)
        if not warnings:
            file_name = str(history_row.detail or "").split(" | ", 1)[0].strip()
            warnings = self._sales_reconciliation_service.get_clientes_import_warning_details(file_name)
        if not warnings:
            warnings = [history_row.message or "No se almacenaron advertencias detalladas para este registro."]
        self._show_history_warning_dialog(history_row, warnings)

    def _parse_history_warnings(self, history_row: SalesToolsHistoryRow) -> list[str]:
        raw = str(history_row.warnings_json or "").strip()
        if not raw:
            return []
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            return []
        if isinstance(data, list):
            return [str(item).strip() for item in data if str(item).strip()]
        return []

    def _show_history_warning_dialog(self, history_row: SalesToolsHistoryRow, warnings: list[str]) -> None:
        dialog = QDialog(self)
        dialog.setWindowTitle("Advertencias de importación")
        dialog.setWindowModality(Qt.WindowModality.ApplicationModal)
        dialog.resize(920, 560)
        layout = QVBoxLayout(dialog)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(10)

        title = QLabel("Lista de advertencias")
        title.setStyleSheet("font-size: 18px; font-weight: 700; color: #14213D;")
        layout.addWidget(title)

        meta = QLabel(f"{history_row.created_at.replace('T', ' ')} | {history_row.detail or '-'}")
        meta.setWordWrap(True)
        meta.setStyleSheet("color: #5E708A;")
        layout.addWidget(meta)

        table = QTableWidget(0, 4)
        table.setHorizontalHeaderLabels(["Fila", "Cliente", "Código", "Mensaje"])
        table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        table.verticalHeader().setVisible(False)
        table.setAlternatingRowColors(True)
        table.setShowGrid(False)
        table.setWordWrap(True)
        header = table.horizontalHeader()
        header.setStretchLastSection(True)
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Stretch)
        table.setColumnWidth(0, 100)
        table.setColumnWidth(1, 240)
        table.setColumnWidth(2, 120)
        table.verticalHeader().setDefaultSectionSize(34)

        for warning in warnings:
            parsed_row, parsed_client, parsed_code, parsed_message = self._parse_history_warning_line(warning)
            row_idx = table.rowCount()
            table.insertRow(row_idx)
            values = [parsed_row, parsed_client, parsed_code, parsed_message]
            for col_idx, value in enumerate(values):
                item = QTableWidgetItem(value)
                item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
                item.setForeground(QBrush(QColor("#14213D")))
                table.setItem(row_idx, col_idx, item)

        layout.addWidget(table, 1)

        btn_row = QHBoxLayout()
        btn_row.addStretch(1)
        copy_btn = QPushButton("Copiar")
        copy_btn.setMinimumWidth(120)
        copy_btn.clicked.connect(lambda: self._copy_history_warning_table_to_clipboard(table))
        btn_row.addWidget(copy_btn)
        close_btn = QPushButton("Cerrar")
        close_btn.setMinimumWidth(120)
        close_btn.clicked.connect(dialog.accept)
        btn_row.addWidget(close_btn)
        layout.addLayout(btn_row)

        dialog.exec()

    def _parse_history_warning_line(self, warning: str) -> tuple[str, str, str, str]:
        text = str(warning or "").strip()
        if not text:
            return "", "", "", ""
        if text.startswith("Fila ") and " - " in text and ": " in text:
            prefix, message = text.split(": ", 1)
            parts = prefix.split(" - ")
            row_value = parts[0].replace("Fila ", "", 1).strip() if parts else ""
            client_value = parts[1].strip() if len(parts) > 1 else ""
            code_value = parts[2].strip() if len(parts) > 2 else ""
            return row_value, client_value, code_value, message.strip()
        return "", "", "", text

    def _collect_clientes_leve_rows(self, table: QTableWidget) -> set[int]:
        leve_rows: set[int] = set()
        for row_idx in range(table.rowCount()):
            item = table.item(row_idx, 12)
            if item is None:
                continue
            if not (item.flags() & Qt.ItemFlag.ItemIsUserCheckable):
                continue
            if item.checkState() != Qt.CheckState.Checked:
                continue
            source_row = int(item.data(Qt.ItemDataRole.UserRole) or 0)
            if source_row > 0:
                leve_rows.add(source_row)
        return leve_rows

    def _copy_history_warning_table_to_clipboard(self, table: QTableWidget) -> None:
        lines: list[str] = []
        for row_idx in range(table.rowCount()):
            values = []
            for col_idx in range(table.columnCount()):
                item = table.item(row_idx, col_idx)
                values.append(str(item.text() if item is not None else "").strip())
            if any(values):
                lines.append("\t".join(values))
        QApplication.clipboard().setText("\n".join(lines))

    def _fmt_num3(self, value) -> str:
        number = float(value or 0.0)
        return f"{number:,.3f}".replace(",", "X").replace(".", ",").replace("X", ".")

    def _fmt_num(self, value) -> str:
        number = float(value or 0.0)
        return f"{number:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")

    def _export_ireks_sales(self) -> None:
        default_name = f"ventas_ireks_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        default_path = DATA_DIR / "exports" / "sales" / default_name
        file_path, _ = QFileDialog.getSaveFileName(
            self,
            "Exportar ventas IREKS",
            str(default_path),
            "Excel (*.xlsx)",
        )
        if not file_path:
            return
        destination = Path(file_path)
        if destination.suffix.lower() != ".xlsx":
            destination = destination.with_suffix(".xlsx")
        try:
            rows_exported, tables = self._write_ireks_sales_workbook(destination)
        except Exception as exc:  # noqa: BLE001
            self._record_history(
                action="export",
                detail=destination.name,
                status="error",
                message=str(exc),
            )
            self._refresh_history()
            QMessageBox.warning(self, "Exportación IREKS", f"No se pudo exportar las ventas IREKS:\n{exc}")
            return

        status = "warning" if rows_exported == 0 else "ok"
        self._record_history(
            action="export",
            detail=f"{destination.name} | {', '.join(tables)}",
            status=status,
            message=f"{rows_exported} filas exportadas | Tablas: {', '.join(tables)}",
        )
        self._refresh_history()
        QMessageBox.information(
            self,
            "Exportación IREKS",
            f"Ventas IREKS exportadas:\n{destination}\n\nFilas exportadas: {rows_exported}",
        )

    def _import_ireks_sales(self) -> None:
        if self._mode == "igsa":
            self._import_igsa_sales()
            return
        if self._mode == "clientes":
            self._import_clientes_sales()
            return
        view = self._import_service.build_import_view()
        file_path, _ = QFileDialog.getOpenFileName(self, view.ireks_json_title, "", view.ireks_json_filter)
        if not file_path:
            return
        source = Path(file_path)
        try:
            outcome = self._import_service.import_ireks_json(source)
        except Exception as exc:  # noqa: BLE001
            self._record_history(
                action="import",
                detail=source.name,
                status="error",
                message=str(exc),
            )
            self._refresh_history()
            QMessageBox.warning(self, "Importación IREKS", f"No se pudo importar el JSON IREKS:\n{exc}")
            return

        status = "warning" if int(outcome.incidencias or 0) > 0 else "ok"
        if not outcome.ok:
            status = "error"
        self._record_history(
            action="import",
            detail=f"{source.name} | JSON IREKS",
            status=status,
            message=outcome.message.replace("\n", " | "),
        )
        self._refresh_history()
        if outcome.ok and self._on_import_completed is not None:
            self._on_import_completed()

        if outcome.ok and status == "ok":
            QMessageBox.information(self, outcome.title, outcome.message)
        else:
            QMessageBox.warning(self, outcome.title, outcome.message)

    def _import_igsa_sales(self) -> None:
        file_path, _ = QFileDialog.getOpenFileName(
            self,
            "Seleccionar Excel ventas IGSA",
            "",
            "Excel (*.xlsx *.xlsm)",
        )
        if not file_path:
            return
        source = Path(file_path)
        try:
            preview = self._sales_reconciliation_service.preview_igsa_excel(source)
        except Exception as exc:  # noqa: BLE001
            self._record_history(
                action="import",
                detail=source.name,
                status="error",
                message=str(exc),
            )
            self._refresh_history()
            QMessageBox.warning(self, "Previsualización IGSA", f"No se pudo previsualizar el Excel IGSA:\n{exc}")
            return
        self._show_igsa_sales_preview_dialog(source, preview)

    def _open_igsa_monthly_review(self) -> None:
        from app.ui.widgets.igsa_monthly_review_dialog import IgsaMonthlyReviewDialog

        IgsaMonthlyReviewDialog(self).exec()

    def _execute_igsa_sales_import(self, source: Path, close_dialog: QDialog | None = None) -> None:
        try:
            outcome = self._import_service.import_igsa_excel(source)
        except Exception as exc:  # noqa: BLE001
            self._record_history(
                action="import",
                detail=source.name,
                status="error",
                message=str(exc),
            )
            self._refresh_history()
            QMessageBox.warning(self, "Importación IGSA", f"No se pudo importar el Excel IGSA:\n{exc}")
            return

        status = "warning" if int(outcome.incidencias or 0) > 0 else "ok"
        if not outcome.ok:
            status = "error"
        self._record_history(
            action="import",
            detail=f"{source.name} | Excel IGSA consolidado",
            status=status,
            message=outcome.message.replace("\n", " | "),
        )
        self._refresh_history()
        if outcome.ok and self._on_import_completed is not None:
            self._on_import_completed()
        if close_dialog is not None and outcome.ok:
            close_dialog.accept()

        if outcome.ok and status == "ok":
            QMessageBox.information(self, outcome.title, outcome.message)
        else:
            QMessageBox.warning(self, outcome.title, outcome.message)

    def _show_igsa_sales_preview_dialog(self, source: Path, preview) -> None:
        dialog = QDialog(self)
        dialog.setWindowTitle("Previsualización IGSA")
        dialog.setModal(True)
        dialog.resize(1180, 720)
        layout = QVBoxLayout(dialog)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(10)

        title = QLabel("Previsualización de ventas IGSA")
        title.setStyleSheet("font-size: 20px; font-weight: 700; color: #14213D;")
        layout.addWidget(title)

        venta_kg = sum(float(row.get("kilos", 0.0) or 0.0) for row in preview.preview_rows if row.get("destino") == "Venta")
        sc_kg = sum(float(row.get("kilos", 0.0) or 0.0) for row in preview.preview_rows if row.get("destino") == "S/C")
        summary = QLabel(
            "Archivo: {file}\nPeriodo(s): {periodos}\nFilas leídas: {total} · válidas: {valid} · errores: {errors}\n"
            "Kg venta: {venta:,.2f} · Kg S/C: {sc:,.2f} · salidas almacén previstas: {valid}".format(
                file=source.name,
                periodos=", ".join(preview.periodos) if preview.periodos else "No detectado",
                total=int(preview.total_rows or 0),
                valid=int(preview.valid_rows or 0),
                errors=int(preview.invalid_rows or 0),
                venta=venta_kg,
                sc=sc_kg,
            )
        )
        summary.setStyleSheet("color: #4B5F7A; font-size: 12px;")
        layout.addWidget(summary)

        table = QTableWidget(0, 10)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        table.setHorizontalHeaderLabels(["Fila", "Periodo", "Tipo", "Destino", "Ref", "Producto", "Cant.", "Peso", "Kg", "Lote"])
        table.horizontalHeader().setSectionResizeMode(5, QHeaderView.ResizeMode.Stretch)
        for col in (0, 1, 2, 3, 4, 6, 7, 8, 9):
            table.horizontalHeader().setSectionResizeMode(col, QHeaderView.ResizeMode.ResizeToContents)
        preview_sample = list(preview.preview_rows[:300])
        table.setRowCount(len(preview_sample))
        for row_idx, row in enumerate(preview_sample):
            values = [
                row.get("source_row", ""),
                row.get("periodo", ""),
                row.get("tipo", ""),
                row.get("destino", ""),
                row.get("ref_corta", ""),
                row.get("descripcion", ""),
                f"{float(row.get('cantidad', 0.0) or 0.0):,.2f}",
                f"{float(row.get('peso_envase', 0.0) or 0.0):,.2f}",
                f"{float(row.get('kilos', 0.0) or 0.0):,.2f}",
                row.get("lote", ""),
            ]
            for col_idx, value in enumerate(values):
                item = QTableWidgetItem(str(value))
                if col_idx in {6, 7, 8}:
                    item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                table.setItem(row_idx, col_idx, item)
        layout.addWidget(table, 1)

        issues_label = QLabel("Errores / avisos")
        issues_label.setStyleSheet("font-weight: 700; color: #14213D;")
        layout.addWidget(issues_label)
        issues = QPlainTextEdit()
        issues.setReadOnly(True)
        issues.setMaximumHeight(140)
        issues.setPlainText("\n".join(preview.issues) if preview.issues else "Sin errores.")
        layout.addWidget(issues)

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Cancel)
        import_btn = buttons.addButton("Importar definitivamente", QDialogButtonBox.ButtonRole.AcceptRole)
        import_btn.setEnabled(bool(preview.import_rows))
        import_btn.setStyleSheet("QPushButton { background-color: #1D7D4D; color: white; font-weight: 700; padding: 8px 14px; }")
        buttons.rejected.connect(dialog.reject)
        import_btn.clicked.connect(lambda: self._execute_igsa_sales_import(source, dialog))
        layout.addWidget(buttons)
        dialog.exec()

    def _import_clientes_sales(self) -> None:
        file_path, _ = QFileDialog.getOpenFileName(
            self,
            "Seleccionar Excel ventas clientes",
            "",
            "Excel (*.xlsx *.xlsm *.xls)",
        )
        if not file_path:
            return
        source = Path(file_path)
        try:
            preview = self._sales_reconciliation_service.preview_clientes_excel(source)
        except Exception as exc:  # noqa: BLE001
            self._record_history(
                action="import",
                detail=source.name,
                status="error",
                message=str(exc),
            )
            self._refresh_history()
            QMessageBox.warning(self, "Previsualización clientes", f"No se pudo previsualizar el Excel de ventas clientes:\n{exc}")
            return
        self._show_clientes_sales_preview_dialog(source, preview)

    def _execute_clientes_sales_import(
        self,
        source: Path,
        *,
        replace_existing: bool = False,
        preview=None,
        close_dialog: QDialog | None = None,
    ) -> None:
        try:
            result = self._sales_reconciliation_service.import_clientes_excel(
                source,
                replace_existing=replace_existing,
                preview=preview,
            )
        except Exception as exc:  # noqa: BLE001
            self._record_history(
                action="import",
                detail=source.name,
                status="error",
                message=str(exc),
            )
            self._refresh_history()
            QMessageBox.warning(self, "Importación clientes", f"No se pudo importar el Excel de ventas clientes:\n{exc}")
            return

        status = "ok" if bool(getattr(result, "ok", False)) else "error"
        if int(getattr(result, "incidencias", 0) or 0) > 0:
            status = "warning" if status == "ok" else status
        self._record_history(
            action="import",
            detail=f"{source.name} | Excel clientes{' | Corrección' if replace_existing else ''}",
            status=status,
            message=str(getattr(result, "message", "") or "").replace("\n", " | "),
            warnings=list(getattr(result, "warnings", []) or []),
        )
        if bool(getattr(result, "ok", False)) and close_dialog is not None:
            close_dialog.accept()
            if self._on_import_completed is not None:
                QTimer.singleShot(0, self._on_import_completed)
            QTimer.singleShot(0, self._refresh_history)
            return

        self._refresh_history()
        if bool(getattr(result, "ok", False)) and self._on_import_completed is not None:
            self._on_import_completed()

        if bool(getattr(result, "ok", False)) and status == "ok":
            QMessageBox.information(self, "Importación clientes", str(getattr(result, "message", "") or ""))
        else:
            QMessageBox.warning(self, "Importación clientes", str(getattr(result, "message", "") or ""))

    def _show_clientes_sales_preview_dialog(self, source: Path, preview) -> None:
        dialog = QDialog(self)
        dialog.setWindowTitle(f"Previsualización - {source.name}")
        dialog.setWindowModality(Qt.WindowModality.ApplicationModal)
        dialog.resize(1220, 760)
        root = QVBoxLayout(dialog)
        root.setContentsMargins(14, 14, 14, 14)
        root.setSpacing(10)

        title = QLabel("Previsualización de ventas clientes")
        title.setStyleSheet("font-size: 20px; font-weight: 700; color: #14213D;")
        root.addWidget(title)

        summary = QLabel(
            f"Filas detectadas: {int(getattr(preview, 'total_rows', 0) or 0)}"
            f" | Válidas: {int(getattr(preview, 'valid_rows', 0) or 0)}"
            f" | Errores: {int(getattr(preview, 'invalid_rows', 0) or 0)}"
            f" | Repetidas omitidas: {int(getattr(preview, 'duplicate_rows', 0) or 0)}"
        )
        summary.setWordWrap(True)
        summary.setStyleSheet("color: #4B5F7A;")
        root.addWidget(summary)

        correction_note = QLabel("La corrección reemplaza filas existentes con la misma combinación de cliente, año, mes y artículo.")
        correction_note.setWordWrap(True)
        correction_note.setStyleSheet("color: #8A5A00; font-size: 12px;")
        root.addWidget(correction_note)

        leve_note = QLabel("La cantidad se calcula como unidades por el peso del envase del producto. Si no existe tarifa para el año, la fila se importa con precio 0 y advertencia.")
        leve_note.setWordWrap(True)
        leve_note.setStyleSheet("color: #5E708A; font-size: 12px;")
        root.addWidget(leve_note)

        if getattr(preview, "issues", None):
            issues = QPlainTextEdit()
            issues.setReadOnly(True)
            issues.setMaximumHeight(170)
            issues.setPlainText("\n".join(str(item) for item in list(preview.issues)[:160]))
            issues.setStyleSheet(
                """
                QPlainTextEdit {
                    background: #FCFDFF;
                    border: 1px solid #D7E0EC;
                    border-radius: 10px;
                    color: #14213D;
                }
                """
            )
            root.addWidget(issues)

        preview_rows = list(getattr(preview, "preview_rows", []) or [])
        table = QTableWidget(0, 5)
        table.setHorizontalHeaderLabels(
            [
                "Fila",
                "Año/Mes",
                "Cliente",
                "Cod. Dist.",
                "Producto IREKS",
            ]
        )
        table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        table.verticalHeader().setVisible(False)
        table.setAlternatingRowColors(True)
        table.setShowGrid(False)
        table.setWordWrap(False)
        header = table.horizontalHeader()
        header.setStretchLastSection(False)
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(4, QHeaderView.ResizeMode.Stretch)
        table.setColumnWidth(0, 74)
        table.setColumnWidth(1, 98)
        table.setColumnWidth(3, 128)
        table.verticalHeader().setDefaultSectionSize(34)

        for row_idx, row in enumerate(preview_rows):
            table.insertRow(row_idx)
            status = str(row.get("status") or "").strip().lower()
            icon_path = CHECK_ICON_PATH if status == "ok" else ALERT_ICON_PATH if status == "warning" else ERROR_ICON_PATH
            bg_color = "#ECFDF3" if status == "ok" else "#FFFAEB" if status == "warning" else "#FEF3F2"

            fila_item = QTableWidgetItem(str(row.get("source_row") or ""))
            fila_item.setIcon(QIcon(str(icon_path)))
            fila_item.setData(Qt.ItemDataRole.UserRole, int(row.get("source_row") or 0))
            fila_item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            fila_item.setForeground(QBrush(QColor("#14213D")))
            fila_item.setBackground(QColor(bg_color))
            fila_item.setToolTip(str(row.get("issue_text") or ""))
            fila_item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)

            periodo_item = QTableWidgetItem(f"{row.get('anio') or ''}/{int(row.get('mes') or 0):02d}")
            periodo_item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            periodo_item.setForeground(QBrush(QColor("#14213D")))
            periodo_item.setBackground(QColor(bg_color))
            periodo_item.setToolTip(str(row.get("issue_text") or ""))
            periodo_item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)

            cliente_item = QTableWidgetItem(str(row.get("cliente_nombre") or ""))
            cliente_item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            cliente_item.setForeground(QBrush(QColor("#14213D")))
            cliente_item.setBackground(QColor(bg_color))
            cliente_item.setToolTip(str(row.get("issue_text") or ""))

            codigo_item = QTableWidgetItem(str(row.get("articulo_codigo") or ""))
            codigo_item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            codigo_item.setForeground(QBrush(QColor("#14213D")))
            codigo_item.setBackground(QColor(bg_color))
            codigo_item.setToolTip(str(row.get("issue_text") or ""))

            producto_item = QTableWidgetItem(str(row.get("articulo_label") or row.get("articulo_descripcion") or ""))
            producto_item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            producto_item.setForeground(QBrush(QColor("#14213D")))
            producto_item.setBackground(QColor(bg_color))
            producto_item.setToolTip(str(row.get("issue_text") or ""))

            table.setItem(row_idx, 0, fila_item)
            table.setItem(row_idx, 1, periodo_item)
            table.setItem(row_idx, 2, cliente_item)
            table.setItem(row_idx, 3, codigo_item)
            table.setItem(row_idx, 4, producto_item)
        root.addWidget(table, 1)

        def queue_import(*, replace_existing: bool = False) -> None:
            dialog.accept()
            QTimer.singleShot(
                0,
                lambda: self._execute_clientes_sales_import(
                    source,
                    replace_existing=replace_existing,
                    preview=preview,
                    close_dialog=dialog,
                ),
            )

        def save_errors() -> None:
            lines = [str(item).strip() for item in list(getattr(preview, "issues", []) or []) if str(item).strip()]
            if not lines:
                QMessageBox.information(dialog, "Errores", "No hay errores para guardar.")
                return
            default = DATA_DIR / "exports" / "ventas_clientes" / f"errores_{source.stem}.txt"
            default.parent.mkdir(parents=True, exist_ok=True)
            path, _ = QFileDialog.getSaveFileName(
                dialog,
                "Guardar lista de errores",
                str(default),
                "Texto (*.txt)",
            )
            if not path:
                return
            try:
                Path(path).write_text("\n".join(lines), encoding="utf-8")
            except Exception as exc:  # noqa: BLE001
                QMessageBox.warning(dialog, "Errores", f"No se pudo guardar la lista de errores:\n{exc}")
                return
            QMessageBox.information(dialog, "Errores", f"Lista de errores guardada:\n{path}")

        actions = QHBoxLayout()
        save_errors_btn = QPushButton("Guardar errores")
        save_errors_btn.setProperty("btnRole", "secondary")
        save_errors_btn.setEnabled(bool(getattr(preview, "issues", None)))
        save_errors_btn.clicked.connect(save_errors)
        actions.addWidget(save_errors_btn)
        actions.addStretch(1)
        import_btn = QPushButton("Importar")
        import_btn.setProperty("btnRole", "success")
        import_btn.setEnabled(bool(getattr(preview, "valid_rows", 0)))
        import_btn.clicked.connect(lambda: queue_import())
        actions.addWidget(import_btn)

        correction_btn = QPushButton("Importar corrección")
        correction_btn.setProperty("btnRole", "warning")
        correction_btn.setEnabled(bool(getattr(preview, "valid_rows", 0)))
        correction_btn.clicked.connect(lambda: queue_import(replace_existing=True))
        actions.addWidget(correction_btn)
        close_btn = QPushButton("Cerrar")
        close_btn.setProperty("btnRole", "secondary")
        close_btn.clicked.connect(dialog.reject)
        actions.addWidget(close_btn)
        root.addLayout(actions)

        dialog.show()
        dialog.raise_()
        dialog.activateWindow()
        dialog.exec()

    def _open_clientes_import_management_dialog(self) -> None:
        dialog = QDialog(self)
        dialog.setWindowTitle("Importaciones clientes")
        dialog.setWindowModality(Qt.WindowModality.ApplicationModal)
        dialog.resize(980, 560)

        layout = QVBoxLayout(dialog)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(10)

        title = QLabel("Gestión de importaciones de clientes")
        title.setStyleSheet("font-size: 20px; font-weight: 700; color: #14213D;")
        layout.addWidget(title)

        subtitle = QLabel("Selecciona un lote importado para revertirlo o elimina todas las importaciones de clientes.")
        subtitle.setWordWrap(True)
        subtitle.setStyleSheet("color: #5E708A; font-size: 12px;")
        layout.addWidget(subtitle)

        table = QTableWidget(0, 5)
        table.setHorizontalHeaderLabels(["Fecha", "Archivo", "Año", "Filas", "Estado"])
        table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        table.verticalHeader().setVisible(False)
        table.setAlternatingRowColors(True)
        table.setShowGrid(False)
        header = table.horizontalHeader()
        header.setStretchLastSection(True)
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(4, QHeaderView.ResizeMode.Fixed)
        table.setColumnWidth(0, 160)
        table.setColumnWidth(2, 90)
        table.setColumnWidth(3, 90)
        table.setColumnWidth(4, 150)
        table.verticalHeader().setDefaultSectionSize(34)

        def format_datetime(value: str) -> str:
            created_at = str(value or "").replace("T", " ")
            try:
                return datetime.fromisoformat(str(value or "")).strftime("%d/%m/%Y %H:%M")
            except Exception:  # noqa: BLE001
                return created_at

        def load_rows() -> list[object]:
            rows = list(self._sales_reconciliation_service.list_clientes_import_lotes())
            table.setRowCount(len(rows))
            for row_idx, row in enumerate(rows):
                created_item = QTableWidgetItem(format_datetime(getattr(row, "creado_en", "")))
                file_item = QTableWidgetItem(str(getattr(row, "archivo_nombre", "") or "-"))
                year_item = QTableWidgetItem(str(getattr(row, "anio", "") or ""))
                rows_item = QTableWidgetItem(str(getattr(row, "filas", 0) or 0))
                state_item = QTableWidgetItem(str(getattr(row, "estado", "") or ""))
                lote_id = str(getattr(row, "lote_id", "") or "")
                for item in (created_item, file_item, year_item, rows_item, state_item):
                    item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
                    item.setData(Qt.ItemDataRole.UserRole, lote_id)
                    item.setForeground(QBrush(QColor("#14213D")))
                year_item.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
                rows_item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                state_item.setForeground(QBrush(QColor("#1D7D4D")))
                table.setItem(row_idx, 0, created_item)
                table.setItem(row_idx, 1, file_item)
                table.setItem(row_idx, 2, year_item)
                table.setItem(row_idx, 3, rows_item)
                table.setItem(row_idx, 4, state_item)
            return rows

        load_rows()
        layout.addWidget(table, 1)

        def selected_lote_id() -> str:
            current_row = table.currentRow()
            if current_row < 0:
                return ""
            item = table.item(current_row, 0) or table.item(current_row, 1)
            return str(item.data(Qt.ItemDataRole.UserRole) or "") if item is not None else ""

        def refresh_after_change() -> None:
            load_rows()
            if self._on_import_completed is not None:
                self._on_import_completed()
            self._refresh_history()

        def undo_selected() -> None:
            lote_id = selected_lote_id()
            if not lote_id:
                QMessageBox.information(dialog, "Importaciones clientes", "Selecciona un lote para revertir.")
                return
            selected_index = table.currentRow()
            file_name = str(table.item(selected_index, 1).text() if table.item(selected_index, 1) is not None else "")
            rows_count = str(table.item(selected_index, 3).text() if table.item(selected_index, 3) is not None else "0")
            confirm = QMessageBox.question(
                dialog,
                "Revertir lote",
                f"Vas a revertir el lote:\n{file_name}\n\nFilas a eliminar: {rows_count}\n\n¿Continuar?",
            )
            if confirm != QMessageBox.StandardButton.Yes:
                return
            result = self._sales_reconciliation_service.delete_clientes_import_lote(lote_id)
            self._record_history(
                action="revert",
                detail=f"{file_name} | Lote clientes",
                status="ok" if bool(getattr(result, "ok", False)) else "error",
                message=str(getattr(result, "message", "") or ""),
            )
            refresh_after_change()
            if bool(getattr(result, "ok", False)):
                QMessageBox.information(dialog, "Importaciones clientes", str(getattr(result, "message", "") or ""))
            else:
                QMessageBox.warning(dialog, "Importaciones clientes", str(getattr(result, "message", "") or ""))

        def clear_all() -> None:
            confirm = QMessageBox.question(
                dialog,
                "Vaciar importaciones",
                "Vas a eliminar todas las importaciones de clientes.\n\n¿Estás seguro?",
            )
            if confirm != QMessageBox.StandardButton.Yes:
                return
            result = self._sales_reconciliation_service.delete_all_clientes_imports()
            self._record_history(
                action="cleanup",
                detail="Vaciar importaciones clientes",
                status="ok" if bool(getattr(result, "ok", False)) else "error",
                message=str(getattr(result, "message", "") or ""),
            )
            refresh_after_change()
            if bool(getattr(result, "ok", False)):
                QMessageBox.information(dialog, "Importaciones clientes", str(getattr(result, "message", "") or ""))
            else:
                QMessageBox.warning(dialog, "Importaciones clientes", str(getattr(result, "message", "") or ""))

        table.cellDoubleClicked.connect(lambda *_: undo_selected())

        actions = QHBoxLayout()
        actions.addStretch(1)
        undo_btn = QPushButton("Deshacer lote")
        undo_btn.clicked.connect(undo_selected)
        actions.addWidget(undo_btn)
        clear_btn = QPushButton("Vaciar todo")
        clear_btn.clicked.connect(clear_all)
        actions.addWidget(clear_btn)
        close_btn = QPushButton("Cerrar")
        close_btn.clicked.connect(dialog.accept)
        actions.addWidget(close_btn)
        layout.addLayout(actions)

        dialog.exec()

    def _write_ireks_sales_workbook(self, destination: Path) -> tuple[int, list[str]]:
        tables = [
            ("ventas_import_lotes", "Ventas import lotes"),
            ("ventas_mensuales_raw", "Ventas mensuales raw"),
        ]
        workbook = Workbook()
        total_rows = 0
        used_tables: list[str] = []
        first_sheet = True
        for table_name, sheet_title in tables:
            columns = self._export_service.list_columns(table_name)
            if not columns:
                continue
            ws = workbook.active if first_sheet else workbook.create_sheet()
            first_sheet = False
            ws.title = sheet_title[:31]
            used_tables.append(table_name)
            ws.append(columns)
            header_row = ws.max_row
            for col_idx, header in enumerate(columns, start=1):
                cell = ws.cell(row=header_row, column=col_idx)
                cell.font = Font(bold=True, color="FF14213D")
                cell.fill = PatternFill("solid", fgColor="E8EEF7")
                cell.alignment = Alignment(horizontal="left", vertical="center")
            for row in self._sales_tools_service.read_table_rows(table_name, columns):
                ws.append([self._normalize_export_value(value) for value in row])
                total_rows += 1
            ws.freeze_panes = "A2"
            self._fit_export_sheet(ws)
        if not used_tables:
            raise ValueError("No se encontraron tablas de ventas IREKS para exportar.")
        destination.parent.mkdir(parents=True, exist_ok=True)
        workbook.save(destination)
        return total_rows, used_tables

    def _normalize_export_value(self, value):
        if isinstance(value, (date, datetime)):
            return value.isoformat()
        if isinstance(value, bytes):
            try:
                return value.decode("utf-8", errors="replace")
            except Exception:  # noqa: BLE001
                return str(value)
        return value

    def _fit_export_sheet(self, ws) -> None:
        for col_idx, column_cells in enumerate(ws.iter_cols(1, ws.max_column), start=1):
            values = [str(cell.value or "") for cell in column_cells]
            width = max([len(str(cell.value or "")) for cell in column_cells] + [10])
            ws.column_dimensions[get_column_letter(col_idx)].width = min(width + 2, 42)


class SalesPage(QWidget):
    def hideEvent(self, event) -> None:
        QToolTip.hideText()
        super().hideEvent(event)

    def __init__(self) -> None:
        super().__init__()
        self.sales_service = SalesReconciliationService()
        self.sales_summary_service = SalesAnnualComparisonService()
        self._report_export_service = ReportExportService()
        self._building = False
        self._building_igsa = False
        self._building_clientes = False
        self._clientes_selected_client_id = ""
        self._clientes_selected_client_name = "Todos los clientes"
        self._product_filter_timer = QTimer(self)
        self._product_filter_timer.setSingleShot(True)
        self._product_filter_timer.timeout.connect(self.reload)
        self._product_filter_timer_igsa = QTimer(self)
        self._product_filter_timer_igsa.setSingleShot(True)
        self._product_filter_timer_igsa.timeout.connect(self.reload_igsa)
        self._product_filter_timer_clientes = QTimer(self)
        self._product_filter_timer_clientes.setSingleShot(True)
        self._product_filter_timer_clientes.timeout.connect(self.reload_clientes)
        self._build_ui()
        self.reload()
        self.reload_igsa()
        self.reload_clientes()

    def _build_ui(self) -> None:
        root_layout = QVBoxLayout(self)
        root_layout.setSpacing(4)

        self.sales_tabs = QTabWidget()
        self.sales_tabs.currentChanged.connect(lambda _index: QToolTip.hideText())
        root_layout.addWidget(self.sales_tabs)

        ireks_tab = QWidget()
        self.sales_tabs.addTab(ireks_tab, "VENTAS IREKS")
        igsa_tab = QWidget()
        self.sales_tabs.addTab(igsa_tab, "VENTAS IGSA")

        igsa_layout = QVBoxLayout(igsa_tab)
        igsa_filters_top = QHBoxLayout()
        igsa_filters_top.setContentsMargins(0, 0, 0, 0)
        igsa_filters_top.setSpacing(18)

        def create_igsa_filter_group(label_text: str, combo: QComboBox) -> QWidget:
            group = QWidget()
            group_layout = QHBoxLayout(group)
            group_layout.setContentsMargins(0, 0, 0, 0)
            group_layout.setSpacing(4)
            group_label = QLabel(label_text)
            group_label.setStyleSheet("padding-right: 2px;")
            group_layout.addWidget(group_label)
            group_layout.addWidget(combo)
            group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
            return group

        igsa_year_group = QWidget()
        igsa_year_layout = QHBoxLayout(igsa_year_group)
        igsa_year_layout.setContentsMargins(0, 0, 0, 0)
        igsa_year_layout.setSpacing(4)
        igsa_year_label = QLabel("Año")
        igsa_year_label.setStyleSheet("padding-right: 2px;")
        igsa_year_layout.addWidget(igsa_year_label)
        self.year_filter_igsa = QComboBox()
        self.year_filter_igsa.currentIndexChanged.connect(self.reload_igsa)
        self.year_filter_igsa.setMinimumWidth(90)
        igsa_year_layout.addWidget(self.year_filter_igsa)
        igsa_year_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        igsa_filters_top.addWidget(igsa_year_group)

        igsa_month_group = QWidget()
        igsa_month_layout = QHBoxLayout(igsa_month_group)
        igsa_month_layout.setContentsMargins(0, 0, 0, 0)
        igsa_month_layout.setSpacing(4)
        igsa_month_label = QLabel("Mes")
        igsa_month_label.setStyleSheet("padding-right: 2px;")
        igsa_month_layout.addWidget(igsa_month_label)
        self.month_filter_igsa = QComboBox()
        self.month_filter_igsa.currentIndexChanged.connect(self.reload_igsa)
        self.month_filter_igsa.setMinimumWidth(125)
        igsa_month_layout.addWidget(self.month_filter_igsa)
        igsa_month_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        igsa_filters_top.addWidget(igsa_month_group)

        igsa_acumulado_group = QWidget()
        igsa_acumulado_layout = QHBoxLayout(igsa_acumulado_group)
        igsa_acumulado_layout.setContentsMargins(0, 0, 0, 0)
        igsa_acumulado_layout.setSpacing(4)
        igsa_acumulado_label = QLabel("Acumulado")
        igsa_acumulado_label.setStyleSheet("padding-right: 2px;")
        igsa_acumulado_layout.addWidget(igsa_acumulado_label)
        self.acumulado_check_igsa = QCheckBox()
        self.acumulado_check_igsa.toggled.connect(self.reload_igsa)
        igsa_acumulado_layout.addWidget(self.acumulado_check_igsa)
        igsa_acumulado_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        igsa_filters_top.addWidget(igsa_acumulado_group)

        self.manufacturer_filter_igsa = QComboBox()
        self.manufacturer_filter_igsa.currentIndexChanged.connect(self._on_manufacturer_changed_igsa)
        self.manufacturer_filter_igsa.setMinimumWidth(190)
        igsa_filters_top.addWidget(create_igsa_filter_group("Fabricante", self.manufacturer_filter_igsa))

        self.family_filter_igsa = QComboBox()
        self.family_filter_igsa.currentIndexChanged.connect(self._on_family_changed_igsa)
        self.family_filter_igsa.setMinimumWidth(190)
        igsa_filters_top.addWidget(create_igsa_filter_group("Familia", self.family_filter_igsa))

        self.subfamily_filter_igsa = QComboBox()
        self.subfamily_filter_igsa.currentIndexChanged.connect(self.reload_igsa)
        self.subfamily_filter_igsa.setMinimumWidth(190)
        igsa_filters_top.addWidget(create_igsa_filter_group("Subfamilia", self.subfamily_filter_igsa))
        igsa_layout.addLayout(igsa_filters_top)

        igsa_filters_bottom = QHBoxLayout()
        igsa_filters_bottom.addWidget(QLabel("Producto"))
        self.product_filter_igsa = QLineEdit()
        self.product_filter_igsa.setPlaceholderText("Buscar por código o descripción...")
        self.product_filter_igsa.textChanged.connect(self._schedule_product_reload_igsa)
        self.product_filter_igsa.setMinimumWidth(300)
        igsa_filters_bottom.addWidget(self.product_filter_igsa, 1)
        igsa_layout.addLayout(igsa_filters_bottom)
        igsa_action_button_width = 110
        igsa_action_button_height = 36

        def make_igsa_action_button(
            *,
            text: str,
            tooltip: str,
            icon_path: Path,
            background: str,
            border: str,
            hover_background: str,
            pressed_background: str,
            foreground: str = "#1F2937",
        ) -> QToolButton:
            button = QToolButton()
            button.setToolTip(tooltip)
            button.setIcon(QIcon(str(icon_path)))
            button.setIconSize(QSize(16, 16))
            button.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            button.setFixedSize(igsa_action_button_width, igsa_action_button_height)
            button.setText(text)
            button.setStyleSheet(
                f"""
                QToolButton {{
                    background-color: {background};
                    border: 1px solid {border};
                    border-radius: 8px;
                    color: {foreground};
                    padding: 0 8px;
                    font-size: 12px;
                    font-weight: 600;
                }}
                QToolButton:hover {{
                    background-color: {hover_background};
                }}
                QToolButton:pressed {{
                    background-color: {pressed_background};
                }}
                QToolButton:disabled {{
                    background-color: {background};
                    border-color: {border};
                    color: #6B7280;
                }}
                """
            )
            return button

        self.sales_chart_btn_igsa = make_igsa_action_button(
            text="Producto",
            tooltip="Ver gráfico del producto",
            icon_path=CHART_LINE_ICON_PATH,
            background="#9CC9F5",
            border="#7AAEE3",
            hover_background="#B0D4F8",
            pressed_background="#8AB8E6",
        )
        self.sales_chart_btn_igsa.clicked.connect(lambda: self._open_igsa_monthly_chart(product=True))

        self.sales_total_chart_btn_igsa = make_igsa_action_button(
            text="Total",
            tooltip="Ver gráfico total",
            icon_path=CHART_LINE_ICON_PATH,
            background="#A7E3D1",
            border="#83CBB5",
            hover_background="#B8E8DA",
            pressed_background="#91D2BE",
        )
        self.sales_total_chart_btn_igsa.clicked.connect(lambda: self._open_igsa_monthly_chart(product=False))

        self.sales_analysis_btn_igsa = make_igsa_action_button(
            text="Análisis",
            tooltip="Análisis",
            icon_path=BASE_DIR / "assets" / "icons" / "brain.svg",
            background="#F6E3A1",
            border="#E3C56D",
            hover_background="#F8E8B6",
            pressed_background="#EED88B",
        )
        self.sales_analysis_btn_igsa.clicked.connect(lambda: self._show_igsa_placeholder_action("Análisis"))

        self.sales_print_btn_igsa = make_igsa_action_button(
            text="Imprimir",
            tooltip="Imprimir",
            icon_path=PRINTER_ICON_PATH,
            background="#D6D0C8",
            border="#B8B1A8",
            hover_background="#E2DDD6",
            pressed_background="#C8C1B7",
        )
        self.sales_print_btn_igsa.clicked.connect(lambda: self._show_igsa_placeholder_action("Imprimir"))

        self.sales_pdf_btn_igsa = make_igsa_action_button(
            text="PDF",
            tooltip="Exportar a PDF",
            icon_path=FILE_TEXT_ICON_PATH,
            background="#F4B2A8",
            border="#D98E83",
            hover_background="#F7C0B8",
            pressed_background="#E89A8F",
        )
        self.sales_pdf_btn_igsa.clicked.connect(lambda: self._show_igsa_placeholder_action("PDF"))

        self.sales_excel_btn_igsa = make_igsa_action_button(
            text="Excel",
            tooltip="Exportar a Excel",
            icon_path=SHEET_ICON_PATH,
            background="#CBEA8B",
            border="#AFD268",
            hover_background="#D7F09D",
            pressed_background="#B9DE72",
        )
        self.sales_excel_btn_igsa.clicked.connect(self._export_sales_excel)

        self.sales_tools_btn_igsa = make_igsa_action_button(
            text="Tools",
            tooltip="Herramientas",
            icon_path=TOOLBOX_ICON_PATH,
            background="#D9C3F3",
            border="#BA9EE7",
            hover_background="#E3D2F7",
            pressed_background="#CBB2ED",
        )
        self.sales_tools_btn_igsa.clicked.connect(self._open_igsa_sales_tools_dialog)

        self.igsa_view_buttons = QButtonGroup(self)
        self.igsa_sales_view_btn = make_igsa_action_button(
            text="Ventas", tooltip="Volver a la tabla de ventas", icon_path=SHEET_ICON_PATH,
            background="#DCEBFA", border="#779FC8", hover_background="#C5DEF5", pressed_background="#A5C9ED")
        self.igsa_comparison_view_btn = make_igsa_action_button(
            text="Comparativa", tooltip="Comparar IGSA con el cliente IGSA de IREKS", icon_path=CHART_COLUMN_ICON_PATH,
            background="#C5DDFC", border="#729BCD", hover_background="#B3D0F5", pressed_background="#93B9E8")
        self.igsa_history_btn = make_igsa_action_button(
            text="Historial", tooltip="Historial de correcciones", icon_path=HISTORY_ICON_PATH,
            background="#E4D8FA", border="#AD91D6", hover_background="#D8C5F4", pressed_background="#C7ABE9")
        for button in (self.igsa_sales_view_btn, self.igsa_comparison_view_btn):
            button.setCheckable(True)
            button.setStyleSheet(button.styleSheet() + "QToolButton:checked {background:#2563A6; color:white; border:2px solid #163E6B;}")
            self.igsa_view_buttons.addButton(button)
        self.igsa_sales_view_btn.setChecked(True)
        self.igsa_sales_view_btn.clicked.connect(lambda: self.igsa_views.setCurrentIndex(0))
        self.igsa_comparison_view_btn.clicked.connect(self._show_igsa_comparison)
        self.igsa_history_btn.clicked.connect(self._show_igsa_correction_history)

        igsa_chart_actions_widget = QWidget()
        igsa_chart_band = QHBoxLayout(igsa_chart_actions_widget)
        igsa_chart_band.setContentsMargins(0, 0, 0, 0)
        igsa_chart_band.setSpacing(4)
        igsa_chart_band.addWidget(self.igsa_sales_view_btn)
        igsa_chart_band.addWidget(self.igsa_comparison_view_btn)
        igsa_chart_band.addWidget(self.igsa_history_btn)
        igsa_chart_band.addWidget(self.sales_chart_btn_igsa)
        igsa_chart_band.addWidget(self.sales_total_chart_btn_igsa)
        igsa_chart_band.addWidget(self.sales_analysis_btn_igsa)
        igsa_chart_band.addWidget(self.sales_print_btn_igsa)
        igsa_chart_band.addWidget(self.sales_pdf_btn_igsa)
        igsa_chart_band.addWidget(self.sales_excel_btn_igsa)
        igsa_chart_band.addWidget(self.sales_tools_btn_igsa)

        igsa_actions_band = QHBoxLayout()
        igsa_actions_band.setContentsMargins(0, 0, 0, 0)
        igsa_actions_band.setSpacing(8)
        igsa_actions_band.addWidget(igsa_chart_actions_widget)
        igsa_actions_band.addStretch(1)
        igsa_layout.addLayout(igsa_actions_band)

        igsa_separator_line = QFrame()
        igsa_separator_line.setFrameShape(QFrame.Shape.HLine)
        igsa_separator_line.setFrameShadow(QFrame.Shadow.Plain)
        igsa_separator_line.setStyleSheet("color: #D8E0EC; background: #D8E0EC;")
        igsa_separator_line.setFixedHeight(1)
        igsa_layout.addWidget(igsa_separator_line)

        group_header_style = """
            QTableWidget#salesGroupHeader {
                border: none;
                background: transparent;
                selection-background-color: transparent;
            }
            QTableWidget#salesGroupHeader::item,
            QTableWidget#salesGroupHeader::item:hover,
            QTableWidget#salesGroupHeader::item:selected,
            QTableWidget#salesGroupHeader::item:focus {
                border: none;
                background: transparent;
                outline: none;
            }
            """

        igsa_group_header_style = """
            QTableWidget#salesGroupHeaderIgsa {
                border: none;
                background: transparent;
                selection-background-color: transparent;
            }
            QTableWidget#salesGroupHeaderIgsa::item,
            QTableWidget#salesGroupHeaderIgsa::item:hover,
            QTableWidget#salesGroupHeaderIgsa::item:selected,
            QTableWidget#salesGroupHeaderIgsa::item:focus {
                border: none;
                background: transparent;
                outline: none;
            }
            """

        totals_table_style = """
            QTableWidget#salesTotalsTableIgsa {
                border: 1px solid #C9D1DC;
                border-radius: 0;
                background: #FFFFFF;
                gridline-color: #C9D1DC;
                selection-background-color: transparent;
            }
            QTableWidget#salesTotalsTableIgsa::viewport {
                border: none;
                border-radius: 0;
                background: #FFFFFF;
            }
            QTableWidget#salesTotalsTableIgsa::item,
            QTableWidget#salesTotalsTableIgsa::item:hover,
            QTableWidget#salesTotalsTableIgsa::item:selected,
            QTableWidget#salesTotalsTableIgsa::item:focus {
                border: none;
                background: #FFFFFF;
                outline: none;
                padding: 2px 6px;
            }
            QTableWidget#salesTotalsTableIgsa::item:selected:!active {
                background: #FFFFFF;
            }
            """

        self.group_header_igsa = QTableWidget(1, 12)
        self.group_header_igsa.setObjectName("salesGroupHeaderIgsa")
        self.group_header_igsa.setFixedHeight(36)
        self.group_header_igsa.horizontalHeader().setVisible(False)
        self.group_header_igsa.verticalHeader().setVisible(False)
        self.group_header_igsa.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.group_header_igsa.setSelectionMode(QTableWidget.SelectionMode.NoSelection)
        self.group_header_igsa.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.group_header_igsa.setShowGrid(False)
        self.group_header_igsa.verticalHeader().setDefaultSectionSize(34)
        self.group_header_igsa.setRowHeight(0, 34)
        self.group_header_igsa.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.group_header_igsa.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.group_header_igsa.viewport().setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.group_header_igsa.setStyleSheet(igsa_group_header_style)
        self.igsa_views = QStackedWidget()
        normal_view = QWidget()
        normal_layout = QVBoxLayout(normal_view)
        normal_layout.setContentsMargins(0, 0, 0, 0)
        normal_layout.setSpacing(0)
        self.igsa_views.addWidget(normal_view)
        igsa_layout.addWidget(self.igsa_views, 1)
        normal_layout.addWidget(self.group_header_igsa)

        self.sales_table_igsa = QTableWidget(0, 12)
        self.sales_table_igsa.itemSelectionChanged.connect(self._update_igsa_chart_buttons)
        self.sales_table_igsa.setItemDelegate(IgsaIncidentDelegate(self.sales_table_igsa))
        self.sales_table_igsa.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.sales_table_igsa.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.sales_table_igsa.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.sales_table_igsa.verticalHeader().setVisible(False)
        self.sales_table_igsa.setSortingEnabled(True)
        self.sales_table_igsa.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.sales_table_igsa.customContextMenuRequested.connect(
            lambda pos: self._open_sales_product_consumers_context_menu(
                self.sales_table_igsa,
                self._current_year_igsa(),
                pos,
            )
        )
        self.sales_table_igsa.setHorizontalHeaderLabels(
            [
                "Cod.",
                "Producto",
                "Kilos",
                "S/C",
                "Ventas",
                "Kilos",
                "S/C",
                "Ventas",
                "Δ kg",
                "Δ kg %",
                "Δ €",
                "Δ € %",
            ]
        )
        header_igsa = self.sales_table_igsa.horizontalHeader()
        header_igsa.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header_igsa.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        for idx in range(2, 12):
            header_igsa.setSectionResizeMode(idx, QHeaderView.ResizeMode.Fixed)
        header_igsa.sectionResized.connect(self._sync_aux_column_width_igsa)
        normal_layout.addWidget(self.sales_table_igsa, 1)

        self.totals_table_igsa = QTableWidget(1, 12)
        self.totals_table_igsa.setObjectName("salesTotalsTableIgsa")
        self.totals_table_igsa.horizontalHeader().setVisible(False)
        self.totals_table_igsa.verticalHeader().setVisible(False)
        self.totals_table_igsa.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.totals_table_igsa.setSelectionMode(QTableWidget.SelectionMode.NoSelection)
        self.totals_table_igsa.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.totals_table_igsa.setFrameShape(QTableWidget.Shape.NoFrame)
        self.totals_table_igsa.setFixedHeight(36)
        self.totals_table_igsa.verticalHeader().setDefaultSectionSize(36)
        self.totals_table_igsa.setRowHeight(0, 36)
        self.totals_table_igsa.setShowGrid(True)
        self.totals_table_igsa.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.totals_table_igsa.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.totals_table_igsa.setStyleSheet(totals_table_style)
        self.totals_table_igsa.viewport().setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        normal_layout.addWidget(self.totals_table_igsa)
        comparison_view = QWidget()
        comparison_layout = QVBoxLayout(comparison_view)
        comparison_layout.setContentsMargins(0, 0, 0, 0)
        self.igsa_comparison_message = QLabel()
        self.igsa_comparison_message.setWordWrap(True)
        comparison_layout.addWidget(self.igsa_comparison_message)
        self.igsa_comparison_table = QTableWidget(0, 10)
        self.igsa_comparison_table.setItemDelegate(IgsaIncidentDelegate(self.igsa_comparison_table))
        self.igsa_comparison_table.setHorizontalHeaderLabels(["Mes", "Código", "Producto", "Venta IGSA (kg)", "Venta IREKS (kg)", "Δ venta (kg)", "S/C IGSA (kg)", "S/C IREKS (kg)", "Δ S/C (kg)", "Estado"])
        self.igsa_comparison_table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.igsa_comparison_table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.igsa_comparison_table.setAlternatingRowColors(True)
        self.igsa_comparison_table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Interactive)
        for column, width in enumerate((80, 70, 210, 115, 120, 100, 110, 115, 100, 180)):
            self.igsa_comparison_table.setColumnWidth(column, width)
        self.igsa_comparison_table.horizontalHeader().setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        comparison_layout.addWidget(self.igsa_comparison_table)
        self.igsa_views.addWidget(comparison_view)
        self._igsa_comparison_error = ""


        clientes_tab = QWidget()
        self.sales_tabs.addTab(clientes_tab, "VENTAS CLIENTES")

        clientes_layout = QVBoxLayout(clientes_tab)
        clientes_layout.setSpacing(4)

        clientes_filters_top = QHBoxLayout()
        clientes_filters_top.setContentsMargins(0, 0, 0, 0)
        clientes_filters_top.setSpacing(18)

        def create_clientes_filter_group(label_text: str, combo: QComboBox) -> QWidget:
            group = QWidget()
            group_layout = QHBoxLayout(group)
            group_layout.setContentsMargins(0, 0, 0, 0)
            group_layout.setSpacing(4)
            group_label = QLabel(label_text)
            group_label.setStyleSheet("padding-right: 2px;")
            group_layout.addWidget(group_label)
            group_layout.addWidget(combo)
            group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
            return group

        clientes_year_group = QWidget()
        clientes_year_layout = QHBoxLayout(clientes_year_group)
        clientes_year_layout.setContentsMargins(0, 0, 0, 0)
        clientes_year_layout.setSpacing(4)
        clientes_year_label = QLabel("Año")
        clientes_year_label.setStyleSheet("padding-right: 2px;")
        clientes_year_layout.addWidget(clientes_year_label)
        self.year_filter_clientes = QComboBox()
        self.year_filter_clientes.currentIndexChanged.connect(self.reload_clientes)
        self.year_filter_clientes.setMinimumWidth(90)
        clientes_year_layout.addWidget(self.year_filter_clientes)
        clientes_year_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        clientes_filters_top.addWidget(clientes_year_group)

        clientes_month_group = QWidget()
        clientes_month_layout = QHBoxLayout(clientes_month_group)
        clientes_month_layout.setContentsMargins(0, 0, 0, 0)
        clientes_month_layout.setSpacing(4)
        clientes_month_label = QLabel("Mes")
        clientes_month_label.setStyleSheet("padding-right: 2px;")
        clientes_month_layout.addWidget(clientes_month_label)
        self.month_filter_clientes = QComboBox()
        self.month_filter_clientes.setEnabled(False)
        self.month_filter_clientes.setMinimumWidth(125)
        clientes_month_layout.addWidget(self.month_filter_clientes)
        clientes_month_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        clientes_filters_top.addWidget(clientes_month_group)

        clientes_acumulado_group = QWidget()
        clientes_acumulado_layout = QHBoxLayout(clientes_acumulado_group)
        clientes_acumulado_layout.setContentsMargins(0, 0, 0, 0)
        clientes_acumulado_layout.setSpacing(4)
        clientes_acumulado_label = QLabel("Acumulado")
        clientes_acumulado_label.setStyleSheet("padding-right: 2px;")
        clientes_acumulado_layout.addWidget(clientes_acumulado_label)
        self.acumulado_check_clientes = QCheckBox()
        self.acumulado_check_clientes.toggled.connect(self.reload_clientes)
        clientes_acumulado_layout.addWidget(self.acumulado_check_clientes)
        clientes_acumulado_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        clientes_filters_top.addWidget(clientes_acumulado_group)

        self.manufacturer_filter_clientes = QComboBox()
        self.manufacturer_filter_clientes.currentIndexChanged.connect(self._on_manufacturer_changed_clientes)
        self.manufacturer_filter_clientes.setMinimumWidth(190)
        clientes_filters_top.addWidget(create_clientes_filter_group("Fabricante", self.manufacturer_filter_clientes))

        self.family_filter_clientes = QComboBox()
        self.family_filter_clientes.currentIndexChanged.connect(self._on_family_changed_clientes)
        self.family_filter_clientes.setMinimumWidth(190)
        clientes_filters_top.addWidget(create_clientes_filter_group("Familia", self.family_filter_clientes))

        self.subfamily_filter_clientes = QComboBox()
        self.subfamily_filter_clientes.currentIndexChanged.connect(self.reload_clientes)
        self.subfamily_filter_clientes.setMinimumWidth(190)
        clientes_filters_top.addWidget(create_clientes_filter_group("Subfamilia", self.subfamily_filter_clientes))
        clientes_layout.addLayout(clientes_filters_top)

        clientes_filters_bottom = QHBoxLayout()
        clientes_filters_bottom.addWidget(QLabel("Cliente"))
        client_selector_widget = QWidget()
        client_selector_layout = QHBoxLayout(client_selector_widget)
        client_selector_layout.setContentsMargins(0, 0, 0, 0)
        client_selector_layout.setSpacing(6)
        self.client_filter_clientes_btn = QPushButton()
        self.client_filter_clientes_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.client_filter_clientes_btn.setMinimumWidth(348)
        self.client_filter_clientes_btn.setToolTip("Seleccionar cliente")
        self.client_filter_clientes_btn.clicked.connect(self._open_clientes_client_dialog)
        self.client_filter_clientes_btn.setText("Todos los clientes")
        client_selector_layout.addWidget(self.client_filter_clientes_btn, 1)
        self.client_filter_clientes_clear_btn = QPushButton("Todos")
        self.client_filter_clientes_clear_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.client_filter_clientes_clear_btn.setFixedWidth(72)
        self.client_filter_clientes_clear_btn.setToolTip("Limpiar cliente seleccionado")
        self.client_filter_clientes_clear_btn.clicked.connect(self._clear_clientes_client_selection)
        self.client_filter_clientes_clear_btn.setEnabled(False)
        client_selector_layout.addWidget(self.client_filter_clientes_clear_btn)
        self.client_selector_widget_clientes = client_selector_widget
        clientes_filters_bottom.addWidget(client_selector_widget, 1)

        clientes_filters_bottom.addWidget(QLabel("Producto"))
        self.product_filter_clientes = QLineEdit()
        self.product_filter_clientes.setPlaceholderText("Buscar por código o descripción...")
        self.product_filter_clientes.textChanged.connect(self._schedule_product_reload_clientes)
        self.product_filter_clientes.setMinimumWidth(250)
        clientes_filters_bottom.addWidget(self.product_filter_clientes, 1)
        self.client_filter_clientes_btn.setStyleSheet(
            """
            QPushButton {
                background-color: #FFFFFF;
                color: #253041;
                border: 1px solid #CCD6E2;
                border-radius: 6px;
                padding: 0 12px;
                min-height: 33px;
                max-height: 33px;
            }
            QPushButton:hover {
                background-color: #F7FAFD;
                border-color: #BFD0E0;
            }
            QPushButton:pressed {
                background-color: #EEF4F9;
            }
            QPushButton:disabled {
                background-color: #F5F7FA;
                color: #A7B1BD;
                border-color: #E1E7EE;
            }
            """
        )
        self.client_filter_clientes_clear_btn.setStyleSheet(
            """
            QPushButton {
                background-color: #FDECEC;
                color: #B42318;
                border: 1px solid #F5B5B1;
                border-radius: 6px;
                padding: 0 12px;
                min-height: 33px;
                max-height: 33px;
            }
            QPushButton:hover {
                background-color: #FAD8D5;
                border-color: #EAA4A0;
            }
            QPushButton:pressed {
                background-color: #F6C7C2;
            }
            QPushButton:disabled {
                background-color: #F7F1F0;
                color: #D08A84;
                border-color: #E8D8D6;
            }
            """
        )
        button_height = 35
        self.client_filter_clientes_clear_btn.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        self.client_filter_clientes_btn.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        self.client_filter_clientes_clear_btn.setFixedHeight(button_height)
        self.client_filter_clientes_btn.setFixedHeight(button_height)
        self.client_selector_widget_clientes.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        self.client_selector_widget_clientes.setFixedHeight(button_height)

        clientes_action_button_width = 110
        clientes_action_button_height = 36

        def make_clientes_action_button(
            *,
            text: str,
            tooltip: str,
            icon_path: Path,
            background: str,
            border: str,
            hover_background: str,
            pressed_background: str,
            foreground: str = "#1F2937",
        ) -> QToolButton:
            button = QToolButton()
            button.setToolTip(tooltip)
            button.setIcon(QIcon(str(icon_path)))
            button.setIconSize(QSize(16, 16))
            button.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            button.setFixedSize(clientes_action_button_width, clientes_action_button_height)
            button.setText(text)
            button.setStyleSheet(
                f"""
                QToolButton {{
                    background-color: {background};
                    border: 1px solid {border};
                    border-radius: 8px;
                    color: {foreground};
                    padding: 0 8px;
                    font-size: 12px;
                    font-weight: 600;
                }}
                QToolButton:hover {{
                    background-color: {hover_background};
                }}
                QToolButton:pressed {{
                    background-color: {pressed_background};
                }}
                QToolButton:disabled {{
                    background-color: {background};
                    border-color: {border};
                    color: #6B7280;
                }}
                """
            )
            return button

        self.sales_chart_btn_clientes = QToolButton()
        self.sales_chart_btn_clientes.setToolTip("Ver gráfico del producto")
        self.sales_chart_btn_clientes.setIcon(QIcon(str(CHART_LINE_ICON_PATH)))
        self.sales_chart_btn_clientes.setIconSize(QSize(16, 16))
        self.sales_chart_btn_clientes.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.sales_chart_btn_clientes.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sales_chart_btn_clientes.setFixedSize(clientes_action_button_width, clientes_action_button_height)
        self.sales_chart_btn_clientes.setEnabled(False)
        self.sales_chart_btn_clientes.setText("Producto")
        self.sales_chart_btn_clientes.setStyleSheet(
            """
            QToolButton {
                background-color: #9CC9F5;
                border: 1px solid #7AAEE3;
                border-radius: 8px;
                color: #1F2937;
                padding: 0 8px;
                font-size: 12px;
                font-weight: 600;
            }
            QToolButton:hover {
                background-color: #B0D4F8;
            }
            QToolButton:pressed {
                background-color: #8AB8E6;
            }
            QToolButton:disabled {
                background-color: #C7DFF5;
                border-color: #B1CBE5;
                color: #6B7280;
            }
            """
        )

        self.sales_total_chart_btn_clientes = QToolButton()
        self.sales_total_chart_btn_clientes.setToolTip("Ver gráfico total")
        self.sales_total_chart_btn_clientes.setIcon(QIcon(str(CHART_LINE_ICON_PATH)))
        self.sales_total_chart_btn_clientes.setIconSize(QSize(16, 16))
        self.sales_total_chart_btn_clientes.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.sales_total_chart_btn_clientes.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sales_total_chart_btn_clientes.setFixedSize(clientes_action_button_width, clientes_action_button_height)
        self.sales_total_chart_btn_clientes.setEnabled(False)
        self.sales_total_chart_btn_clientes.setText("Total")
        self.sales_total_chart_btn_clientes.setStyleSheet(
            """
            QToolButton {
                background-color: #A7E3D1;
                border: 1px solid #83CBB5;
                border-radius: 8px;
                color: #1F2937;
                padding: 0 8px;
                font-size: 12px;
                font-weight: 600;
            }
            QToolButton:hover {
                background-color: #B8E8DA;
            }
            QToolButton:pressed {
                background-color: #91D2BE;
            }
            QToolButton:disabled {
                background-color: #CDEFE4;
                border-color: #B8DCCD;
                color: #6B7280;
            }
            """
        )

        self.sales_analysis_btn_clientes = QToolButton()
        self.sales_analysis_btn_clientes.setToolTip("Análisis")
        self.sales_analysis_btn_clientes.setIcon(QIcon(str(BASE_DIR / "assets" / "icons" / "brain.svg")))
        self.sales_analysis_btn_clientes.setIconSize(QSize(16, 16))
        self.sales_analysis_btn_clientes.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.sales_analysis_btn_clientes.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sales_analysis_btn_clientes.setFixedSize(clientes_action_button_width, clientes_action_button_height)
        self.sales_analysis_btn_clientes.setEnabled(False)
        self.sales_analysis_btn_clientes.setText("Análisis")
        self.sales_analysis_btn_clientes.setStyleSheet(
            """
            QToolButton {
                background-color: #F6E3A1;
                border: 1px solid #E3C56D;
                border-radius: 8px;
                color: #111827;
                padding: 0 8px;
                font-size: 12px;
                font-weight: 600;
            }
            QToolButton:hover {
                background-color: #F8E8B6;
            }
            QToolButton:pressed {
                background-color: #EED88B;
            }
            QToolButton:disabled {
                background-color: #FAEDC5;
                border-color: #E8D79C;
                color: #6B7280;
            }
            """
        )

        self.sales_print_btn_clientes = make_clientes_action_button(
            text="Imprimir",
            tooltip="Imprimir",
            icon_path=PRINTER_ICON_PATH,
            background="#D6D0C8",
            border="#B8B1A8",
            hover_background="#E2DDD6",
            pressed_background="#C8C1B7",
        )
        self.sales_print_btn_clientes.setEnabled(False)

        self.sales_pdf_btn_clientes = make_clientes_action_button(
            text="PDF",
            tooltip="Exportar a PDF",
            icon_path=FILE_TEXT_ICON_PATH,
            background="#F4B2A8",
            border="#D98E83",
            hover_background="#F7C0B8",
            pressed_background="#E89A8F",
        )
        self.sales_pdf_btn_clientes.setEnabled(False)

        self.sales_excel_btn_clientes = make_clientes_action_button(
            text="Excel",
            tooltip="Exportar a Excel",
            icon_path=SHEET_ICON_PATH,
            background="#CBEA8B",
            border="#AFD268",
            hover_background="#D7F09D",
            pressed_background="#B9DE72",
        )
        excel_menu = QMenu(self.sales_excel_btn_clientes)
        excel_menu.addAction("Exportar listado en pantalla", self._export_clientes_listing_excel)
        excel_menu.addAction("Exportar con filtros…", self._export_sales_excel)
        self.sales_excel_btn_clientes.setMenu(excel_menu)
        self.sales_excel_btn_clientes.setPopupMode(QToolButton.ToolButtonPopupMode.InstantPopup)

        self.sales_tools_btn_clientes = make_clientes_action_button(
            text="Tools",
            tooltip="Herramientas",
            icon_path=TOOLBOX_ICON_PATH,
            background="#D9C3F3",
            border="#BA9EE7",
            hover_background="#E3D2F7",
            pressed_background="#CBB2ED",
        )
        self.sales_tools_btn_clientes.clicked.connect(self._open_clientes_sales_tools_dialog)

        clientes_chart_actions_widget = QWidget()
        clientes_chart_band = QHBoxLayout(clientes_chart_actions_widget)
        clientes_chart_band.setContentsMargins(0, 0, 0, 0)
        clientes_chart_band.setSpacing(4)
        clientes_chart_band.addWidget(self.sales_chart_btn_clientes)
        clientes_chart_band.addWidget(self.sales_total_chart_btn_clientes)
        clientes_chart_band.addWidget(self.sales_analysis_btn_clientes)
        clientes_chart_band.addWidget(self.sales_print_btn_clientes)
        clientes_chart_band.addWidget(self.sales_pdf_btn_clientes)
        clientes_chart_band.addWidget(self.sales_excel_btn_clientes)
        clientes_chart_band.addWidget(self.sales_tools_btn_clientes)

        clientes_layout.addLayout(clientes_filters_bottom)

        clientes_actions_band = QHBoxLayout()
        clientes_actions_band.setContentsMargins(0, 0, 0, 0)
        clientes_actions_band.setSpacing(8)
        clientes_actions_band.addWidget(clientes_chart_actions_widget)
        clientes_actions_band.addStretch(1)
        clientes_layout.addLayout(clientes_actions_band)

        clientes_separator_line = QFrame()
        clientes_separator_line.setFrameShape(QFrame.Shape.HLine)
        clientes_separator_line.setFrameShadow(QFrame.Shadow.Plain)
        clientes_separator_line.setStyleSheet("color: #D8E0EC; background: #D8E0EC;")
        clientes_separator_line.setFixedHeight(1)
        clientes_layout.addWidget(clientes_separator_line)

        self.group_header_clientes = QTableWidget(1, 12)
        self.group_header_clientes.setObjectName("salesGroupHeaderClientes")
        self.group_header_clientes.setFixedHeight(36)
        self.group_header_clientes.horizontalHeader().setVisible(False)
        self.group_header_clientes.verticalHeader().setVisible(False)
        self.group_header_clientes.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.group_header_clientes.setSelectionMode(QTableWidget.SelectionMode.NoSelection)
        self.group_header_clientes.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.group_header_clientes.setShowGrid(False)
        self.group_header_clientes.verticalHeader().setDefaultSectionSize(34)
        self.group_header_clientes.setRowHeight(0, 34)
        self.group_header_clientes.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.group_header_clientes.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.group_header_clientes.viewport().setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.group_header_clientes.setStyleSheet(
            """
            QTableWidget#salesGroupHeaderClientes {
                border: none;
                background: transparent;
                selection-background-color: transparent;
            }
            QTableWidget#salesGroupHeaderClientes::item,
            QTableWidget#salesGroupHeaderClientes::item:hover,
            QTableWidget#salesGroupHeaderClientes::item:selected,
            QTableWidget#salesGroupHeaderClientes::item:focus {
                border: none;
                background: transparent;
                outline: none;
            }
            """
        )

        clientes_layout.addWidget(self.group_header_clientes)

        self.sales_table_clientes = QTableWidget(0, 12)
        self.sales_table_clientes.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.sales_table_clientes.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.sales_table_clientes.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.sales_table_clientes.verticalHeader().setVisible(False)
        self.sales_table_clientes.setSortingEnabled(True)
        self.sales_table_clientes.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.sales_table_clientes.customContextMenuRequested.connect(
            lambda pos: self._open_sales_product_consumers_context_menu(
                self.sales_table_clientes,
                self._current_year_clientes(),
                pos,
            )
        )
        self.sales_table_clientes.setHorizontalHeaderLabels(
            [
                "Cod.",
                "Producto",
                "Kilos",
                "S/C",
                "Ventas",
                "Kilos",
                "S/C",
                "Ventas",
                "Δ kg",
                "Δ kg %",
                "Δ €",
                "Δ € %",
            ]
        )
        clientes_header = self.sales_table_clientes.horizontalHeader()
        clientes_header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        clientes_header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        for idx in range(2, 12):
            clientes_header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Fixed)
        clientes_header.sectionResized.connect(self._sync_aux_column_width_clientes)
        clientes_layout.addWidget(self.sales_table_clientes, 1)

        self.totals_table_clientes = QTableWidget(1, 12)
        self.totals_table_clientes.setObjectName("salesTotalsTableClientes")
        self.totals_table_clientes.horizontalHeader().setVisible(False)
        self.totals_table_clientes.verticalHeader().setVisible(False)
        self.totals_table_clientes.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.totals_table_clientes.setSelectionMode(QTableWidget.SelectionMode.NoSelection)
        self.totals_table_clientes.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.totals_table_clientes.setFrameShape(QTableWidget.Shape.NoFrame)
        self.totals_table_clientes.setFixedHeight(36)
        self.totals_table_clientes.verticalHeader().setDefaultSectionSize(36)
        self.totals_table_clientes.setRowHeight(0, 36)
        self.totals_table_clientes.setShowGrid(True)
        self.totals_table_clientes.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.totals_table_clientes.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.totals_table_clientes.setStyleSheet(
            """
            QTableWidget#salesTotalsTableClientes {
                border: 1px solid #C9D1DC;
                border-radius: 0;
                background: #FFFFFF;
                gridline-color: #C9D1DC;
                selection-background-color: transparent;
            }
            QTableWidget#salesTotalsTableClientes::viewport {
                border: none;
                border-radius: 0;
                background: #FFFFFF;
            }
            QTableWidget#salesTotalsTableClientes::item,
            QTableWidget#salesTotalsTableClientes::item:hover,
            QTableWidget#salesTotalsTableClientes::item:selected,
            QTableWidget#salesTotalsTableClientes::item:focus {
                border: none;
                background: #FFFFFF;
                outline: none;
                padding: 2px 6px;
            }
            QTableWidget#salesTotalsTableClientes::item:selected:!active {
                background: #FFFFFF;
            }
            """
        )
        self.totals_table_clientes.viewport().setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        clientes_layout.addWidget(self.totals_table_clientes)

        layout = QVBoxLayout(ireks_tab)
        layout.setSpacing(4)

        filters_top = QHBoxLayout()
        filters_top.setContentsMargins(0, 0, 0, 0)
        filters_top.setSpacing(18)

        def create_filter_group(label_text: str, combo: QComboBox) -> QWidget:
            group = QWidget()
            group_layout = QHBoxLayout(group)
            group_layout.setContentsMargins(0, 0, 0, 0)
            group_layout.setSpacing(4)
            group_label = QLabel(label_text)
            group_label.setStyleSheet("padding-right: 2px;")
            group_layout.addWidget(group_label)
            group_layout.addWidget(combo)
            group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
            return group

        year_group = QWidget()
        year_layout = QHBoxLayout(year_group)
        year_layout.setContentsMargins(0, 0, 0, 0)
        year_layout.setSpacing(4)
        year_label = QLabel("Año")
        year_label.setStyleSheet("padding-right: 2px;")
        year_layout.addWidget(year_label)
        self.year_filter = QComboBox()
        self.year_filter.currentIndexChanged.connect(self.reload)
        self.year_filter.setMinimumWidth(90)
        year_layout.addWidget(self.year_filter)
        year_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        filters_top.addWidget(year_group)

        month_group = QWidget()
        month_layout = QHBoxLayout(month_group)
        month_layout.setContentsMargins(0, 0, 0, 0)
        month_layout.setSpacing(4)
        month_label = QLabel("Mes")
        month_label.setStyleSheet("padding-right: 2px;")
        month_layout.addWidget(month_label)
        self.month_filter = QComboBox()
        self.month_filter.currentIndexChanged.connect(self.reload)
        self.month_filter.setMinimumWidth(125)
        month_layout.addWidget(self.month_filter)
        month_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        filters_top.addWidget(month_group)

        acumulado_group = QWidget()
        acumulado_layout = QHBoxLayout(acumulado_group)
        acumulado_layout.setContentsMargins(0, 0, 0, 0)
        acumulado_layout.setSpacing(4)
        acumulado_label = QLabel("Acumulado")
        acumulado_label.setStyleSheet("padding-right: 2px;")
        acumulado_layout.addWidget(acumulado_label)
        self.acumulado_check = QCheckBox()
        self.acumulado_check.toggled.connect(self.reload)
        acumulado_layout.addWidget(self.acumulado_check)
        acumulado_group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        filters_top.addWidget(acumulado_group)

        self.manufacturer_filter = QComboBox()
        self.manufacturer_filter.currentIndexChanged.connect(self._on_manufacturer_changed)
        self.manufacturer_filter.setMinimumWidth(190)
        filters_top.addWidget(create_filter_group("Fabricante", self.manufacturer_filter))

        self.family_filter = QComboBox()
        self.family_filter.currentIndexChanged.connect(self._on_family_changed)
        self.family_filter.setMinimumWidth(190)
        filters_top.addWidget(create_filter_group("Familia", self.family_filter))

        self.subfamily_filter = QComboBox()
        self.subfamily_filter.currentIndexChanged.connect(self.reload)
        self.subfamily_filter.setMinimumWidth(190)
        filters_top.addWidget(create_filter_group("Subfamilia", self.subfamily_filter))

        layout.addLayout(filters_top)

        filters_bottom = QHBoxLayout()
        filters_bottom.addWidget(QLabel("Cliente"))
        self.client_filter = QComboBox()
        self.client_filter.currentIndexChanged.connect(self.reload)
        self.client_filter.setMinimumWidth(260)
        filters_bottom.addWidget(self.client_filter, 1)

        filters_bottom.addWidget(QLabel("Producto"))
        self.product_filter = QLineEdit()
        self.product_filter.setPlaceholderText("Buscar por código o descripción...")
        self.product_filter.textChanged.connect(self._schedule_product_reload)
        self.product_filter.setMinimumWidth(300)
        filters_bottom.addWidget(self.product_filter, 1)

        action_button_width = 110
        action_button_height = 36

        def make_action_button(
            *,
            text: str,
            tooltip: str,
            icon_path: Path,
            background: str,
            border: str,
            hover_background: str,
            pressed_background: str,
            foreground: str = "#1F2937",
        ) -> QToolButton:
            button = QToolButton()
            button.setToolTip(tooltip)
            button.setIcon(QIcon(str(icon_path)))
            button.setIconSize(QSize(16, 16))
            button.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            button.setFixedSize(action_button_width, action_button_height)
            button.setText(text)
            button.setStyleSheet(
                f"""
                QToolButton {{
                    background-color: {background};
                    border: 1px solid {border};
                    border-radius: 8px;
                    color: {foreground};
                    padding: 0 8px;
                    font-size: 12px;
                    font-weight: 600;
                }}
                QToolButton:hover {{
                    background-color: {hover_background};
                }}
                QToolButton:pressed {{
                    background-color: {pressed_background};
                }}
                QToolButton:disabled {{
                    background-color: {background};
                    border-color: {border};
                    color: #6B7280;
                }}
                """
            )
            return button

        self.sales_chart_btn = QToolButton()
        self.sales_chart_btn.setToolTip("Ver gráfico del producto")
        self.sales_chart_btn.setIcon(QIcon(str(CHART_LINE_ICON_PATH)))
        self.sales_chart_btn.setIconSize(QSize(16, 16))
        self.sales_chart_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.sales_chart_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sales_chart_btn.setFixedSize(action_button_width, action_button_height)
        self.sales_chart_btn.setEnabled(False)
        self.sales_chart_btn.setText("Producto")
        self.sales_chart_btn.setStyleSheet(
            """
            QToolButton {
                background-color: #9CC9F5;
                border: 1px solid #7AAEE3;
                border-radius: 8px;
                color: #1F2937;
                padding: 0 8px;
                font-size: 12px;
                font-weight: 600;
            }
            QToolButton:hover {
                background-color: #B0D4F8;
            }
            QToolButton:pressed {
                background-color: #8AB8E6;
            }
            QToolButton:disabled {
                background-color: #C7DFF5;
                border-color: #B1CBE5;
                color: #6B7280;
            }
            """
        )
        self.sales_chart_btn.clicked.connect(self._open_selected_monthly_sales_dialog)

        self.sales_total_chart_btn = QToolButton()
        self.sales_total_chart_btn.setToolTip("Ver gráfico total")
        self.sales_total_chart_btn.setIcon(QIcon(str(CHART_LINE_ICON_PATH)))
        self.sales_total_chart_btn.setIconSize(QSize(16, 16))
        self.sales_total_chart_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.sales_total_chart_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sales_total_chart_btn.setFixedSize(action_button_width, action_button_height)
        self.sales_total_chart_btn.setEnabled(False)
        self.sales_total_chart_btn.setText("Total")
        self.sales_total_chart_btn.setStyleSheet(
            """
            QToolButton {
                background-color: #A7E3D1;
                border: 1px solid #83CBB5;
                border-radius: 8px;
                color: #1F2937;
                padding: 0 8px;
                font-size: 12px;
                font-weight: 600;
            }
            QToolButton:hover {
                background-color: #B8E8DA;
            }
            QToolButton:pressed {
                background-color: #91D2BE;
            }
            QToolButton:disabled {
                background-color: #CDEFE4;
                border-color: #B8DCCD;
                color: #6B7280;
            }
            """
        )
        self.sales_total_chart_btn.clicked.connect(self._open_total_monthly_sales_dialog)

        self.sales_analysis_btn = QToolButton()
        self.sales_analysis_btn.setToolTip("Análisis")
        self.sales_analysis_btn.setIcon(QIcon(str(BASE_DIR / "assets" / "icons" / "brain.svg")))
        self.sales_analysis_btn.setIconSize(QSize(16, 16))
        self.sales_analysis_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.sales_analysis_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.sales_analysis_btn.setFixedSize(action_button_width, action_button_height)
        self.sales_analysis_btn.setEnabled(False)
        self.sales_analysis_btn.setText("Análisis")
        self.sales_analysis_btn.setStyleSheet(
            """
            QToolButton {
                background-color: #F6E3A1;
                border: 1px solid #E3C56D;
                border-radius: 8px;
                color: #111827;
                padding: 0 8px;
                font-size: 12px;
                font-weight: 600;
            }
            QToolButton:hover {
                background-color: #F8E8B6;
            }
            QToolButton:pressed {
                background-color: #EED88B;
            }
            QToolButton:disabled {
                background-color: #FAEDC5;
                border-color: #E8D79C;
                color: #6B7280;
            }
            """
        )
        self.sales_analysis_btn.clicked.connect(self._open_sales_analysis_dialog)

        self.sales_print_btn = make_action_button(
            text="Imprimir",
            tooltip="Imprimir",
            icon_path=PRINTER_ICON_PATH,
            background="#D6D0C8",
            border="#B8B1A8",
            hover_background="#E2DDD6",
            pressed_background="#C8C1B7",
        )

        self.sales_pdf_btn = make_action_button(
            text="PDF",
            tooltip="Exportar a PDF",
            icon_path=FILE_TEXT_ICON_PATH,
            background="#F4B2A8",
            border="#D98E83",
            hover_background="#F7C0B8",
            pressed_background="#E89A8F",
        )

        self.sales_excel_btn = make_action_button(
            text="Excel",
            tooltip="Exportar a Excel",
            icon_path=SHEET_ICON_PATH,
            background="#CBEA8B",
            border="#AFD268",
            hover_background="#D7F09D",
            pressed_background="#B9DE72",
        )

        self.sales_tools_btn = make_action_button(
            text="Tools",
            tooltip="Herramientas",
            icon_path=TOOLBOX_ICON_PATH,
            background="#D9C3F3",
            border="#BA9EE7",
            hover_background="#E3D2F7",
            pressed_background="#CBB2ED",
        )
        self.sales_tools_btn.clicked.connect(self._open_sales_tools_dialog)
        self.sales_excel_btn.clicked.connect(self._export_sales_excel)

        self.chart_actions_widget = QWidget()
        chart_band = QHBoxLayout(self.chart_actions_widget)
        chart_band.setContentsMargins(0, 0, 0, 0)
        chart_band.setSpacing(4)
        chart_band.addWidget(self.sales_chart_btn)
        chart_band.addWidget(self.sales_total_chart_btn)
        chart_band.addWidget(self.sales_analysis_btn)
        chart_band.addWidget(self.sales_print_btn)
        chart_band.addWidget(self.sales_pdf_btn)
        chart_band.addWidget(self.sales_excel_btn)
        chart_band.addWidget(self.sales_tools_btn)

        layout.addLayout(filters_bottom)

        actions_band = QHBoxLayout()
        actions_band.setContentsMargins(0, 0, 0, 0)
        actions_band.setSpacing(8)
        actions_band.addWidget(self.chart_actions_widget)
        actions_band.addStretch(1)
        layout.addLayout(actions_band)

        separator_line = QFrame()
        separator_line.setFrameShape(QFrame.Shape.HLine)
        separator_line.setFrameShadow(QFrame.Shadow.Plain)
        separator_line.setStyleSheet("color: #D8E0EC; background: #D8E0EC;")
        separator_line.setFixedHeight(1)
        layout.addWidget(separator_line)

        self.group_header = QTableWidget(1, 12)
        self.group_header.setObjectName("salesGroupHeader")
        self.group_header.setFixedHeight(36)
        self.group_header.horizontalHeader().setVisible(False)
        self.group_header.verticalHeader().setVisible(False)
        self.group_header.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.group_header.setSelectionMode(QTableWidget.SelectionMode.NoSelection)
        self.group_header.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.group_header.setShowGrid(False)
        self.group_header.verticalHeader().setDefaultSectionSize(34)
        self.group_header.setRowHeight(0, 34)
        self.group_header.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.group_header.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.group_header.viewport().setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.group_header.setStyleSheet(
            """
            QTableWidget#salesGroupHeader {
                border: none;
                background: transparent;
                selection-background-color: transparent;
            }
            QTableWidget#salesGroupHeader::item,
            QTableWidget#salesGroupHeader::item:hover,
            QTableWidget#salesGroupHeader::item:selected,
            QTableWidget#salesGroupHeader::item:focus {
                border: none;
                background: transparent;
                outline: none;
            }
            """
        )

        layout.addWidget(self.group_header)

        self.sales_table = QTableWidget(0, 12)
        self.sales_table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.sales_table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.sales_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.sales_table.verticalHeader().setVisible(False)
        self.sales_table.setSortingEnabled(True)
        self.sales_table.itemSelectionChanged.connect(self._update_sales_chart_button_state)
        self.sales_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.sales_table.customContextMenuRequested.connect(
            lambda pos: self._open_sales_product_consumers_context_menu(
                self.sales_table,
                self._current_year(),
                pos,
            )
        )
        self.sales_table.setHorizontalHeaderLabels(
            [
                "Cod.",
                "Producto",
                "Kilos",
                "S/C",
                "Ventas",
                "Kilos",
                "S/C",
                "Ventas",
                "Δ kg",
                "Δ kg %",
                "Δ €",
                "Δ € %",
            ]
        )
        header = self.sales_table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        for idx in range(2, 12):
            header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Fixed)
        header.sectionResized.connect(self._sync_aux_column_width)
        layout.addWidget(self.sales_table, 1)

        self.totals_table = QTableWidget(1, 12)
        self.totals_table.setObjectName("salesTotalsTable")
        self.totals_table.horizontalHeader().setVisible(False)
        self.totals_table.verticalHeader().setVisible(False)
        self.totals_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.totals_table.setSelectionMode(QTableWidget.SelectionMode.NoSelection)
        self.totals_table.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.totals_table.setFrameShape(QTableWidget.Shape.NoFrame)
        self.totals_table.setFixedHeight(36)
        self.totals_table.verticalHeader().setDefaultSectionSize(36)
        self.totals_table.setRowHeight(0, 36)
        self.totals_table.setShowGrid(True)
        self.totals_table.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.totals_table.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.totals_table.setStyleSheet(
            """
            QTableWidget#salesTotalsTable {
                border: 1px solid #C9D1DC;
                border-radius: 0;
                background: #FFFFFF;
                gridline-color: #C9D1DC;
                selection-background-color: transparent;
            }
            QTableWidget#salesTotalsTable::viewport {
                border: none;
                border-radius: 0;
                background: #FFFFFF;
            }
            QTableWidget#salesTotalsTable::item,
            QTableWidget#salesTotalsTable::item:hover,
            QTableWidget#salesTotalsTable::item:selected,
            QTableWidget#salesTotalsTable::item:focus {
                border: none;
                background: #FFFFFF;
                outline: none;
                padding: 2px 6px;
            }
            QTableWidget#salesTotalsTable::item:selected:!active {
                background: #FFFFFF;
            }
            """
        )
        self.totals_table.viewport().setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        layout.addWidget(self.totals_table)
        self._apply_column_widths()

        self.sales_table.horizontalScrollBar().valueChanged.connect(self.group_header.horizontalScrollBar().setValue)
        self.sales_table.horizontalScrollBar().valueChanged.connect(self.totals_table.horizontalScrollBar().setValue)
        self.sales_table_igsa.horizontalScrollBar().valueChanged.connect(self.group_header_igsa.horizontalScrollBar().setValue)
        self.sales_table_igsa.horizontalScrollBar().valueChanged.connect(self.totals_table_igsa.horizontalScrollBar().setValue)
        self.sales_table_clientes.horizontalScrollBar().valueChanged.connect(self.group_header_clientes.horizontalScrollBar().setValue)
        self.sales_table_clientes.horizontalScrollBar().valueChanged.connect(self.totals_table_clientes.horizontalScrollBar().setValue)
        self._apply_column_widths_igsa()
        self._apply_column_widths_clientes()

    def _export_clientes_listing_excel(self) -> None:
        table = self.sales_table_clientes
        if not table.rowCount():
            QMessageBox.warning(self, "Ventas", "No hay datos en el listado para exportar a Excel.")
            return

        year = self._current_year_clientes()
        title = f"Ventas clientes {year} - Listado en pantalla"
        headers = [table.horizontalHeaderItem(col).text() for col in range(table.columnCount())]
        for first_column, period in ((2, year - 1), (5, year)):
            for col in range(first_column, first_column + 3):
                headers[col] = f"{headers[col]} {period}"

        def cell_value(item: QTableWidgetItem | None, col: int) -> str | float | None:
            if item is None or not item.text():
                return None
            if isinstance(item, NumericTableWidgetItem):
                return item.value / 100.0 if col in (9, 11) else item.value
            return item.text()

        rows = [
            [cell_value(table.item(row, col), col) for col in range(table.columnCount())]
            for row in range(table.rowCount())
        ]
        rows.append(["TOTAL", None] + [
            cell_value(self.totals_table_clientes.item(0, col), col) for col in range(2, table.columnCount())
        ])
        path, _ = QFileDialog.getSaveFileName(
            self,
            "Exportar listado de ventas clientes a Excel",
            str(self._report_export_service.default_path(title, "xlsx", folder="sales")),
            "Excel (*.xlsx)",
            options=QFileDialog.Option.DontUseNativeDialog,
        )
        if not path:
            return
        if not path.lower().endswith(".xlsx"):
            path = f"{path}.xlsx"

        number, euros, percent = '#,##0.00', '#,##0.00 "€"', '0.00%'
        QApplication.setOverrideCursor(QCursor(Qt.CursorShape.WaitCursor))
        try:
            out = self._report_export_service.export_excel(
                path, title, headers, rows, sheet_title="Ventas clientes",
                column_formats=("@", "@", number, number, euros, number, number, euros, number, percent, euros, percent),
            )
        except Exception as exc:  # pragma: no cover - GUI safeguard
            QMessageBox.critical(self, "Ventas", f"No se pudo exportar a Excel:\n{exc}")
            return
        finally:
            QApplication.restoreOverrideCursor()
        QMessageBox.information(self, "Ventas", f"Excel exportado:\n{out}")

    def _export_sales_excel(self) -> None:
        state = self._sales_export_state()
        if state is None:
            QMessageBox.warning(self, "Ventas", "No hay datos disponibles para exportar a Excel.")
            return

        dialog = SalesExcelExportDialog(
            str(state["source_label"]),
            client_groupable=bool(state.get("customer_groupable", False)),
            parent=self,
        )
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return

        options = dialog.export_options()
        sections, grand_rows, grand_total_label = self._sales_export_sections_v2(state, options)
        if not sections or all(not rows for _title, rows in sections):
            QMessageBox.warning(self, "Ventas", "No hay datos para exportar con los filtros seleccionados.")
            return

        title = f"Ventas {state['source_label']} {state['year']}"
        subtitle = self._sales_export_subtitle_v2(state, options)
        default = str(self._report_export_service.default_path(title, "xlsx", folder="sales"))
        save_options = QFileDialog.Option.DontUseNativeDialog
        path, _ = QFileDialog.getSaveFileName(
            self,
            "Exportar ventas a Excel",
            default,
            "Excel (*.xlsx)",
            options=save_options,
        )
        if not path:
            return
        if not path.lower().endswith(".xlsx"):
            path = f"{path}.xlsx"
        QApplication.setOverrideCursor(QCursor(Qt.CursorShape.WaitCursor))
        try:
            try:
                out = self._write_sales_export_workbook_v2(
                    path=path,
                    title=title,
                    subtitle=subtitle,
                    sections=sections,
                    grand_rows=grand_rows,
                    grand_total_label=grand_total_label,
                    sort_by=str(options["sort_by"]),
                    direction=str(options["direction"]),
                    group_levels=list(options["group_levels"]),
                    include_subtotals=bool(options["subtotals"]),
                    state=state,
                )
            except Exception as exc:  # pragma: no cover - GUI safeguard
                QMessageBox.critical(self, "Ventas", f"No se pudo exportar a Excel:\n{exc}")
                return
        finally:
            QApplication.restoreOverrideCursor()
        QMessageBox.information(self, "Ventas", f"Excel exportado:\n{out}")

    def _open_sales_tools_dialog(self) -> None:
        dialog = SalesToolsDialog(on_import_completed=self.reload, parent=self)
        dialog.exec()

    def _open_igsa_sales_tools_dialog(self) -> None:
        dialog = SalesToolsDialog(mode="igsa", on_import_completed=self.reload_igsa, parent=self)
        dialog.exec()

    def _open_clientes_sales_tools_dialog(self) -> None:
        dialog = SalesToolsDialog(mode="clientes", on_import_completed=self.reload_clientes, parent=self)
        dialog.exec()

    def _update_igsa_chart_buttons(self) -> None:
        valid_year = self._current_year_igsa() > 0
        self.sales_chart_btn_igsa.setEnabled(valid_year and bool(self.sales_table_igsa.selectionModel().selectedRows()))
        self.sales_total_chart_btn_igsa.setEnabled(valid_year)

    def _open_igsa_monthly_chart(self, *, product: bool) -> None:
        year = self._current_year_igsa()
        if year <= 0:
            return
        articulo_id = codigo = ""
        label = "Total de productos filtrados"
        if product:
            selected = self.sales_table_igsa.selectionModel().selectedRows()
            if not selected:
                return
            row = selected[0].row()
            item = self.sales_table_igsa.item(row, 0)
            if item is None:
                return
            articulo_id = str(item.data(SALES_PRODUCT_ID_ROLE) or "").strip()
            codigo = item.text().strip()
            if not articulo_id and not codigo:
                return
            name = self.sales_table_igsa.item(row, 1)
            label = f"{codigo} · {name.text() if name else ''}"
        filters = dict(
            producto_texto=self._current_product_text_igsa(),
            fabricante_id=self._current_manufacturer_id_igsa(),
            familia_id=self._current_family_id_igsa(),
            subfamilia_id=self._current_subfamily_id_igsa(),
        )
        points = self.sales_summary_service.listar_ventas_mensuales_igsa_comparativa(
            year=year, articulo_id=articulo_id, codigo=codigo, **filters,
        )
        descriptions = [label, "Año completo · kg vendidos · sin filtro de mes/acumulado"]
        if filters["producto_texto"]:
            descriptions.append(f"Búsqueda: {filters['producto_texto']}")
        for key, combo in (("fabricante_id", self.manufacturer_filter_igsa),
                           ("familia_id", self.family_filter_igsa),
                           ("subfamilia_id", self.subfamily_filter_igsa)):
            if filters[key]:
                descriptions.append(combo.currentText())
        dialog = MonthlySalesDialog(
            title=f"Ventas IGSA · {year - 1} / {year}", subtitle=" | ".join(descriptions),
            points=points, parent=self, explicit_modes=True,
        )
        dialog.exec()

    def _show_igsa_placeholder_action(self, action_name: str) -> None:
        QMessageBox.information(
            self,
            "Ventas IGSA",
            f"La acción '{action_name}' todavía no está disponible en la pestaña Ventas IGSA.",
        )

    def _sales_export_state(self) -> dict[str, object] | None:
        if not hasattr(self, "sales_tabs"):
            return None
        tab_index = self.sales_tabs.currentIndex()
        if tab_index == 1:
            year = self._current_year_igsa()
            if year <= 0:
                return None
            return {
                "source_key": "igsa",
                "source_label": "IGSA",
                "year": year,
                "month": self._current_month_igsa(),
                "acumulado": bool(self.acumulado_check_igsa.isChecked()),
                "cliente_id": "",
                "cliente_texto": "",
                "producto_texto": self._current_product_text_igsa(),
                "fabricante_id": self._current_manufacturer_id_igsa(),
                "familia_id": self._current_family_id_igsa(),
                "subfamilia_id": self._current_subfamily_id_igsa(),
                "customer_groupable": False,
            }
        if tab_index == 2:
            year = self._current_year_clientes()
            if year <= 0:
                return None
            return {
                "source_key": "clientes",
                "source_label": "CLIENTES",
                "year": year,
                "month": self._current_month_clientes(),
                "acumulado": bool(self.acumulado_check_clientes.isChecked()),
                "cliente_id": self._current_client_id_clientes(),
                "cliente_texto": self._current_client_name_clientes() if self._current_client_id_clientes() else "",
                "producto_texto": self._current_product_text_clientes(),
                "fabricante_id": self._current_manufacturer_id_clientes(),
                "familia_id": self._current_family_id_clientes(),
                "subfamilia_id": self._current_subfamily_id_clientes(),
                "customer_groupable": False,
            }
        year = self._current_year()
        if year <= 0:
            return None
        return {
            "source_key": "ireks",
            "source_label": "IREKS",
            "year": year,
            "month": self._current_month(),
            "acumulado": bool(self.acumulado_check.isChecked()),
            "cliente_id": self._current_client_id(),
            "cliente_texto": self._current_client_name() if self._current_client_id() else "",
            "producto_texto": self._current_product_text(),
            "fabricante_id": self._current_manufacturer_id(),
            "familia_id": self._current_family_id(),
            "subfamilia_id": self._current_subfamily_id(),
            "customer_groupable": not bool(self._current_client_id()),
        }

    def _sales_export_subtitle_v2(self, state: dict[str, object], options: dict[str, object]) -> str:
        month_value = int(state["month"] or 0)
        if bool(state["acumulado"]):
            if 1 <= month_value <= 12:
                month_text = f"Enero a {self._sales_export_month_label(month_value)}"
            else:
                month_text = "Enero a Diciembre"
        else:
            month_text = self._sales_export_month_label(month_value)
        parts = [
            f"Año: {state['year']}",
            f"Mes: {month_text}",
            f"Acumulado: {'Sí' if bool(state['acumulado']) else 'No'}",
            f"Agrupar por: {self._sales_export_group_levels_label(list(options['group_levels']))}",
            f"Ordenar por: {self._sales_export_sort_label(str(options['sort_by']))}",
            f"Dirección: {'Descendente' if str(options['direction']) == 'desc' else 'Ascendente'}",
        ]
        if state["source_key"] in {"ireks", "clientes"}:
            cliente = str(state.get("cliente_texto") or "").strip()
            if cliente:
                parts.append(f"Cliente: {cliente}")
        producto = str(state.get("producto_texto") or "").strip()
        if producto:
            parts.append(f"Producto: {producto}")
        fabricante = str(state.get("fabricante_id") or "").strip()
        family = str(state.get("familia_id") or "").strip()
        subfamily = str(state.get("subfamilia_id") or "").strip()
        if fabricante:
            parts.append(f"Fabricante ID: {fabricante}")
        if family:
            parts.append(f"Familia ID: {family}")
        if subfamily:
            parts.append(f"Subfamilia ID: {subfamily}")
        return " | ".join(parts)

    def _sales_export_month_label(self, month: int) -> str:
        if 1 <= month <= 12:
            return MONTH_NAMES[month - 1]
        return "Todos"

    def _sales_export_group_label(self, group_by: str) -> str:
        return {
            "none": "Sin agrupar",
            "month": "Mes",
            "manufacturer": "Fabricante",
            "family": "Familia",
            "subfamily": "Subfamilia",
        }.get(group_by, "Sin agrupar")

    def _sales_export_sort_label(self, sort_by: str) -> str:
        return {
            "codigo": "Código",
            "nombre": "Producto",
            "kilos_prev": "Kilos anterior",
            "sc_prev": "S/C anterior",
            "ventas_prev": "Ventas anterior",
            "kilos_curr": "Kilos actual",
            "sc_curr": "S/C actual",
            "ventas_curr": "Ventas actual",
            "delta_kg": "Delta kg",
            "delta_kg_pct": "Delta kg %",
            "delta_ventas": "Delta €",
            "delta_ventas_pct": "Delta € %",
        }.get(sort_by, "Ventas actual")

    def _sales_export_months(self, month: int, acumulado: bool) -> list[int]:
        clean_month = int(month or 0)
        if 1 <= clean_month <= 12:
            return list(range(1, clean_month + 1)) if acumulado else [clean_month]
        return list(range(1, 13))

    def _sales_export_load_rows(
        self,
        state: dict[str, object],
        *,
        month: int,
    ) -> list[SalesComparisonRow]:
        year = int(state["year"] or 0)
        acumulado = bool(state["acumulado"])
        source_key = str(state["source_key"] or "")
        if source_key == "igsa":
            return self.sales_summary_service.listar_resumen_anual_igsa(
                year=year,
                month=month,
                acumulado=acumulado,
                producto_texto=str(state["producto_texto"] or ""),
                fabricante_id=str(state["fabricante_id"] or ""),
                familia_id=str(state["familia_id"] or ""),
                subfamilia_id=str(state["subfamilia_id"] or ""),
            )
        if source_key == "clientes":
            return self.sales_summary_service.listar_resumen_anual_clientes(
                year=year,
                cliente_id=str(state["cliente_id"] or ""),
                producto_texto=str(state["producto_texto"] or ""),
                fabricante_id=str(state["fabricante_id"] or ""),
                familia_id=str(state["familia_id"] or ""),
                subfamilia_id=str(state["subfamilia_id"] or ""),
            )
        return self.sales_summary_service.listar_resumen_anual(
            year=year,
            month=month,
            acumulado=acumulado,
            cliente_id=str(state["cliente_id"] or ""),
            cliente_texto=str(state["cliente_texto"] or ""),
            articulo_id="",
            producto_texto=str(state["producto_texto"] or ""),
            fabricante_id=str(state["fabricante_id"] or ""),
            familia_id=str(state["familia_id"] or ""),
            subfamilia_id=str(state["subfamilia_id"] or ""),
        )

    def _sales_export_sort_rows(self, rows: list[SalesComparisonRow], sort_by: str, direction: str) -> None:
        reverse = direction == "desc"
        metric_map = {
            "codigo": lambda row: str(row.codigo or "").strip().lower(),
            "nombre": lambda row: str(row.nombre or "").strip().lower(),
            "kilos_prev": lambda row: float(row.kilos_prev or 0.0),
            "sc_prev": lambda row: float(row.sc_prev or 0.0),
            "ventas_prev": lambda row: float(row.ventas_prev or 0.0),
            "kilos_curr": lambda row: float(row.kilos_curr or 0.0),
            "sc_curr": lambda row: float(row.sc_curr or 0.0),
            "ventas_curr": lambda row: float(row.ventas_curr or 0.0),
            "delta_kg": lambda row: float(row.delta_kg or 0.0),
            "delta_kg_pct": lambda row: float(row.delta_kg_pct or 0.0),
            "delta_ventas": lambda row: float(row.delta_ventas or 0.0),
            "delta_ventas_pct": lambda row: float(row.delta_ventas_pct or 0.0),
        }
        primary = metric_map.get(sort_by, metric_map["ventas_curr"])
        rows.sort(
            key=lambda row: (
                primary(row),
                str(row.nombre or "").strip().lower(),
                str(row.codigo or "").strip().lower(),
            ),
            reverse=reverse,
        )

    def _sales_export_group_maps(self, source_key: str) -> dict[str, dict[str, str]]:
        if source_key == "igsa":
            manufacturers = self.sales_summary_service.list_filter_manufacturers_igsa()
            families = self.sales_summary_service.list_filter_families_igsa("")
            subfamilies = self.sales_summary_service.list_filter_subfamilies_igsa("")
            clients = []
        elif source_key == "clientes":
            manufacturers = self.sales_summary_service.list_filter_manufacturers()
            families = self.sales_summary_service.list_filter_families("")
            subfamilies = self.sales_summary_service.list_filter_subfamilies("")
            clients = self.sales_summary_service.list_filter_clients_indirect()
        else:
            manufacturers = self.sales_summary_service.list_filter_manufacturers()
            families = self.sales_summary_service.list_filter_families("")
            subfamilies = self.sales_summary_service.list_filter_subfamilies("")
            clients = self.sales_summary_service.list_filter_clients()

        def build_map(rows, id_attr: str, label_attr: str) -> dict[str, str]:
            result: dict[str, str] = {}
            for row in rows:
                key = str(getattr(row, id_attr, "") or "").strip()
                if not key:
                    continue
                label = str(getattr(row, label_attr, "") or "").strip() or key
                result[key] = label
            return result

        def build_client_map(rows) -> dict[str, str]:
            result: dict[str, str] = {}
            for row in rows:
                key = str(getattr(row, "cliente_id", "") or "").strip()
                if not key:
                    continue
                label = str(
                    getattr(row, "cliente_nombre_comercial", "") or getattr(row, "cliente_nombre_fiscal", "") or key
                ).strip()
                result[key] = label or key
            return result

        return {
            "client": build_client_map(clients),
            "manufacturer": build_map(manufacturers, "fabricante_id", "fabricante_nombre"),
            "family": build_map(families, "articulo_familia_id", "articulo_familia_nombre"),
            "subfamily": build_map(subfamilies, "articulo_subfamilia_id", "articulo_subfamilia_nombre"),
        }

    def _sales_export_group_section_title(self, group_by: str, label: str, month: int | None = None, acumulado: bool = False) -> str:
        if group_by == "month" and month is not None:
            month_label = self._sales_export_month_label(month)
            return f"{month_label} (acumulado)" if acumulado else month_label
        prefix = self._sales_export_group_label(group_by)
        return f"{prefix}: {label}" if label else prefix

    def _sales_export_sections(
        self,
        state: dict[str, object],
        options: dict[str, object],
    ) -> tuple[list[tuple[str, list[SalesComparisonRow]]], list[SalesComparisonRow], str]:
        group_by = str(options["group_by"] or "none")
        sort_by = str(options["sort_by"] or "ventas_curr")
        direction = str(options["direction"] or "desc")
        acumulado = bool(state["acumulado"])
        source_key = str(state["source_key"] or "")
        sections: list[tuple[str, list[SalesComparisonRow]]] = []
        grand_rows: list[SalesComparisonRow] = []
        grand_total_label = "TOTAL GENERAL"
        maps = self._sales_export_group_maps(source_key)

        if group_by == "month":
            months = self._sales_export_months(int(state["month"] or 0), acumulado)
            for month in months:
                rows = self._sales_export_load_rows(state, month=month)
                self._sales_export_sort_rows(rows, sort_by, direction)
                sections.append((self._sales_export_group_section_title("month", "", month, acumulado), rows))
            if months:
                if acumulado:
                    grand_rows = list(sections[-1][1])
                    grand_total_label = f"TOTAL HASTA {self._sales_export_month_label(months[-1]).upper()}"
                else:
                    for _section_title, rows in sections:
                        grand_rows.extend(rows)
                    grand_total_label = "TOTAL GENERAL"
            return sections, grand_rows, grand_total_label

        rows = self._sales_export_load_rows(state, month=int(state["month"] or 0))
        self._sales_export_sort_rows(rows, sort_by, direction)
        grand_rows = list(rows)

        if group_by in {"manufacturer", "family", "subfamily"}:
            grouped: dict[str, list[SalesComparisonRow]] = {}
            for row in rows:
                if group_by == "manufacturer":
                    raw_id = str(row.fabricante_id or "").strip()
                    label = maps["manufacturer"].get(raw_id, raw_id or "Sin fabricante")
                elif group_by == "family":
                    raw_id = str(row.familia_id or "").strip()
                    label = maps["family"].get(raw_id, raw_id or "Sin familia")
                else:
                    raw_id = str(row.subfamilia_id or "").strip()
                    label = maps["subfamily"].get(raw_id, raw_id or "Sin subfamilia")
                grouped.setdefault(label, []).append(row)

            def sort_label(label: str) -> tuple[int, str]:
                fallback = label.startswith("Sin ")
                return (1 if fallback else 0, label.casefold())

            for label in sorted(grouped.keys(), key=sort_label):
                group_rows = grouped[label]
                self._sales_export_sort_rows(group_rows, sort_by, direction)
                sections.append((self._sales_export_group_section_title(group_by, label), group_rows))
        else:
            sections.append(("Resultados", rows))

        return sections, grand_rows, grand_total_label

    def _sales_export_totals(self, rows: list[SalesComparisonRow]) -> dict[str, float]:
        totals = {
            "kilos_prev": 0.0,
            "sc_prev": 0.0,
            "ventas_prev": 0.0,
            "kilos_curr": 0.0,
            "sc_curr": 0.0,
            "ventas_curr": 0.0,
        }
        for row in rows:
            totals["kilos_prev"] += float(row.kilos_prev or 0.0)
            totals["sc_prev"] += float(row.sc_prev or 0.0)
            totals["ventas_prev"] += float(row.ventas_prev or 0.0)
            totals["kilos_curr"] += float(row.kilos_curr or 0.0)
            totals["sc_curr"] += float(row.sc_curr or 0.0)
            totals["ventas_curr"] += float(row.ventas_curr or 0.0)
        return totals

    def _write_sales_export_workbook(
        self,
        *,
        path: str,
        title: str,
        subtitle: str,
        sections: list[tuple[str, list[SalesComparisonRow]]],
        grand_rows: list[SalesComparisonRow],
        grand_total_label: str,
        group_by: str,
        sort_by: str,
        direction: str,
        include_subtotals: bool,
    ) -> Path:
        headers = [
            "Cod.",
            "Producto",
            "Kilos",
            "S/C",
            "Ventas",
            "Kilos",
            "S/C",
            "Ventas",
            "Δ kg",
            "Δ kg %",
            "Δ €",
            "Δ € %",
        ]
        wb = Workbook()
        ws = wb.active
        ws.title = f"{self._sales_export_group_label(group_by)} {str(title.split()[-1]) if title.split() else ''}"[:31]
        ws.sheet_view.showGridLines = False

        title_fill = PatternFill("solid", fgColor="1F3A5F")
        section_fill = PatternFill("solid", fgColor="E8EEF7")
        header_fill = PatternFill("solid", fgColor="D9E5F4")
        subtotal_fill = PatternFill("solid", fgColor="F3F7FC")
        grand_fill = PatternFill("solid", fgColor="D7E3F4")
        border = Border(
            left=Side(style="thin", color="C9D1DC"),
            right=Side(style="thin", color="C9D1DC"),
            top=Side(style="thin", color="C9D1DC"),
            bottom=Side(style="thin", color="C9D1DC"),
        )

        text_widths = [len(header) for header in headers]

        def set_row_style(row_idx: int, *, fill: PatternFill | None = None, bold: bool = False, font_color: str = "FF111827") -> None:
            for col_idx in range(1, 13):
                cell = ws.cell(row=row_idx, column=col_idx)
                cell.border = border
                if fill is not None:
                    cell.fill = fill
                cell.font = Font(bold=bold, color=font_color)
                if col_idx >= 3:
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                else:
                    cell.alignment = Alignment(horizontal="left", vertical="center")

        def write_spanned_row(text: str, fill: PatternFill, bold: bool = True, font_color: str = "111827") -> None:
            row_idx = ws.max_row + 1
            ws.append([text] + [""] * 11)
            ws.merge_cells(start_row=row_idx, start_column=1, end_row=row_idx, end_column=12)
            cell = ws.cell(row=row_idx, column=1)
            cell.fill = fill
            cell.border = border
            cell.font = Font(bold=bold, color=font_color)
            cell.alignment = Alignment(horizontal="left", vertical="center")
            text_widths[0] = max(text_widths[0], len(text))

        def update_widths(values: list[str]) -> None:
            for idx, value in enumerate(values):
                text_widths[idx] = max(text_widths[idx], len(str(value or "")))

        def write_column_header() -> None:
            header_row = ws.max_row + 1
            ws.append(headers)
            update_widths(headers)
            for col_idx in range(1, 13):
                cell = ws.cell(row=header_row, column=col_idx)
                cell.border = border
                cell.fill = header_fill
                cell.font = Font(bold=True, color="FF111827")
                cell.alignment = Alignment(horizontal="left" if col_idx <= 2 else "right", vertical="center")

        def write_data_row(row: SalesComparisonRow) -> None:
            row_idx = ws.max_row + 1
            values = [
                str(row.codigo or ""),
                str(row.nombre or ""),
                float(row.kilos_prev or 0.0),
                float(row.sc_prev or 0.0),
                float(row.ventas_prev or 0.0),
                float(row.kilos_curr or 0.0),
                float(row.sc_curr or 0.0),
                float(row.ventas_curr or 0.0),
                float(row.delta_kg or 0.0),
                float(row.delta_kg_pct or 0.0),
                float(row.delta_ventas or 0.0),
                float(row.delta_ventas_pct or 0.0),
            ]
            display_values = [
                values[0],
                values[1],
                self._fmt_num(values[2]),
                self._fmt_num(values[3]),
                self._fmt_money(values[4]),
                self._fmt_num(values[5]),
                self._fmt_num(values[6]),
                self._fmt_money(values[7]),
                self._fmt_num(values[8]),
                self._fmt_pct(values[9]),
                self._fmt_money(values[10]),
                self._fmt_pct(values[11]),
            ]
            ws.append(values)
            update_widths(display_values)
            for col_idx, _display in enumerate(display_values, start=1):
                cell = ws.cell(row=row_idx, column=col_idx)
                cell.border = border
                if col_idx <= 2:
                    cell.alignment = Alignment(horizontal="left", vertical="center")
                else:
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                if col_idx == 9 and float(row.delta_kg or 0.0) != 0.0:
                    cell.font = Font(color="FF067647")
                elif col_idx == 10 and float(row.delta_kg_pct or 0.0) != 0.0:
                    cell.font = Font(color="FF067647" if float(row.delta_kg_pct or 0.0) > 0 else "FFB42318")
                elif col_idx == 11 and float(row.delta_ventas or 0.0) != 0.0:
                    cell.font = Font(color="FF067647" if float(row.delta_ventas or 0.0) > 0 else "FFB42318")
                elif col_idx == 12 and float(row.delta_ventas_pct or 0.0) != 0.0:
                    cell.font = Font(color="FF067647" if float(row.delta_ventas_pct or 0.0) > 0 else "FFB42318")
                else:
                    cell.font = Font(color="FF111827")
                if col_idx == 3:
                    cell.number_format = '#,##0.00'
                elif col_idx == 4:
                    cell.number_format = '#,##0.00'
                elif col_idx == 5:
                    cell.number_format = '#,##0.00 "€"'
                elif col_idx == 6:
                    cell.number_format = '#,##0.00'
                elif col_idx == 7:
                    cell.number_format = '#,##0.00'
                elif col_idx == 8:
                    cell.number_format = '#,##0.00 "€"'
                elif col_idx == 9:
                    cell.number_format = '#,##0.00'
                elif col_idx in {10, 12}:
                    cell.number_format = '0.00"%"'
                elif col_idx == 11:
                    cell.number_format = '#,##0.00 "€"'

        def write_totals_row(label: str, rows: list[SalesComparisonRow], fill: PatternFill) -> None:
            totals = self._sales_export_totals(rows)
            prev_total_kg = totals["kilos_prev"] + totals["sc_prev"]
            curr_total_kg = totals["kilos_curr"] + totals["sc_curr"]
            delta_kg = curr_total_kg - prev_total_kg
            delta_sales = totals["ventas_curr"] - totals["ventas_prev"]
            delta_kg_pct = 0.0 if abs(prev_total_kg) <= 1e-9 else delta_kg / prev_total_kg * 100.0
            delta_sales_pct = 0.0 if abs(totals["ventas_prev"]) <= 1e-9 else delta_sales / totals["ventas_prev"] * 100.0
            row_idx = ws.max_row + 1
            values = [
                label,
                "",
                totals["kilos_prev"],
                totals["sc_prev"],
                totals["ventas_prev"],
                totals["kilos_curr"],
                totals["sc_curr"],
                totals["ventas_curr"],
                delta_kg,
                delta_kg_pct,
                delta_sales,
                delta_sales_pct,
            ]
            display_values = [
                label,
                "",
                self._fmt_num(values[2]),
                self._fmt_num(values[3]),
                self._fmt_money(values[4]),
                self._fmt_num(values[5]),
                self._fmt_num(values[6]),
                self._fmt_money(values[7]),
                self._fmt_num(values[8]),
                self._fmt_pct(values[9]),
                self._fmt_money(values[10]),
                self._fmt_pct(values[11]),
            ]
            ws.append(values)
            update_widths(display_values)
            for col_idx in range(1, 13):
                cell = ws.cell(row=row_idx, column=col_idx)
                cell.border = border
                cell.fill = fill
                cell.font = Font(bold=True, color="FF111827")
                cell.alignment = Alignment(horizontal="right" if col_idx >= 3 else "left", vertical="center")
                if col_idx in {3, 4, 6, 7, 9}:
                    cell.number_format = '#,##0.00'
                elif col_idx in {5, 8, 11}:
                    cell.number_format = '#,##0.00 "€"'
                elif col_idx in {10, 12}:
                    cell.number_format = '0.00"%"'

        write_spanned_row(title, title_fill, True, "FFFFFFFF")
        write_spanned_row(subtitle, PatternFill("solid", fgColor="F8FAFC"), False, "FF4B5563")
        ws.append([""] * 12)

        for section_title, rows in sections:
            if not rows:
                continue
            write_spanned_row(section_title, section_fill, True, "FF111827")
            header_row = ws.max_row + 1
            ws.append(headers)
            update_widths(headers)
            set_row_style(header_row, fill=header_fill, bold=True, font_color="FF111827")
            for row in rows:
                write_data_row(row)
            if include_subtotals and group_by != "none":
                write_totals_row(f"TOTAL {section_title}", rows, subtotal_fill)
            ws.append([""] * 12)

        if grand_rows:
            write_totals_row(grand_total_label, grand_rows, grand_fill)

        for idx, width in enumerate(text_widths, start=1):
            ws.column_dimensions[get_column_letter(idx)].width = min(max(width + 2, 10), 42 if idx != 2 else 48)

        ws.freeze_panes = "A4"
        out = Path(path)
        out.parent.mkdir(parents=True, exist_ok=True)
        wb.save(out)
        return out

    def _sales_export_group_level_label(self, key: str) -> str:
        return {
            "month": "Mes",
            "client": "Cliente",
            "manufacturer": "Fabricante",
            "family": "Familia",
            "subfamily": "Subfamilia",
        }.get(key, key)

    def _sales_export_group_levels_label(self, keys: list[str]) -> str:
        levels = [self._sales_export_group_level_label(key) for key in keys if str(key or "").strip()]
        return " > ".join(levels) if levels else "Sin agrupar"

    def _sales_export_group_value_label(
        self,
        level: str,
        row: SalesExportRow,
        group_maps: dict[str, dict[str, str]],
    ) -> str:
        if level == "client":
            raw = str(row.cliente_id or "").strip()
            label = str(row.cliente_nombre or "").strip() or group_maps.get("client", {}).get(raw, "")
            return str(label or raw or "Sin cliente").strip() or "Sin cliente"
        if level == "manufacturer":
            raw = str(row.fabricante_id or "").strip()
            return group_maps["manufacturer"].get(raw, raw or "Sin fabricante")
        if level == "family":
            raw = str(row.familia_id or "").strip()
            return group_maps["family"].get(raw, raw or "Sin familia")
        if level == "subfamily":
            raw = str(row.subfamilia_id or "").strip()
            return group_maps["subfamily"].get(raw, raw or "Sin subfamilia")
        return ""

    def _sales_export_selected_levels(self, state: dict[str, object], levels: list[str]) -> list[str]:
        allowed = {"month", "manufacturer", "family", "subfamily"}
        if bool(state.get("customer_groupable", False)):
            allowed.add("client")
        ordered = ["month", "client", "manufacturer", "family", "subfamily"]
        requested = {str(level or "").strip() for level in levels}
        return [level for level in ordered if level in requested and level in allowed]

    def _sales_export_rows_igsa_v2(self, state: dict[str, object], month: int) -> list[SalesExportRow]:
        rows = self.sales_summary_service.listar_resumen_anual_igsa(
            year=int(state["year"] or 0),
            month=month,
            acumulado=bool(state["acumulado"]),
            producto_texto=str(state["producto_texto"] or ""),
            fabricante_id=str(state["fabricante_id"] or ""),
            familia_id=str(state["familia_id"] or ""),
            subfamilia_id=str(state["subfamilia_id"] or ""),
        )
        result: list[SalesExportRow] = []
        for row in rows:
            result.append(
                SalesExportRow(
                    cliente_id="",
                    cliente_nombre="",
                    articulo_id=str(row.articulo_id or ""),
                    codigo=str(row.codigo or ""),
                    nombre=str(row.nombre or ""),
                    fabricante_id=str(row.fabricante_id or ""),
                    familia_id=str(row.familia_id or ""),
                    subfamilia_id=str(row.subfamilia_id or ""),
                    kilos_prev=float(row.kilos_prev or 0.0),
                    sc_prev=float(row.sc_prev or 0.0),
                    ventas_prev=float(row.ventas_prev or 0.0),
                    kilos_curr=float(row.kilos_curr or 0.0),
                    sc_curr=float(row.sc_curr or 0.0),
                    ventas_curr=float(row.ventas_curr or 0.0),
                    delta_kg=float(row.delta_kg or 0.0),
                    delta_kg_pct=float(row.delta_kg_pct or 0.0),
                    delta_ventas=float(row.delta_ventas or 0.0),
                    delta_ventas_pct=float(row.delta_ventas_pct or 0.0),
                )
            )
        return result

    def _sales_export_rows_ireks_v2(self, state: dict[str, object], month: int, selected_levels: list[str]) -> list[SalesExportRow]:
        year = int(state["year"] or 0)
        if year <= 0:
            return []
        include_client = "client" in selected_levels
        cliente_id = str(state["cliente_id"] or "")
        filters = {
            "cliente_id": cliente_id,
            "cliente_texto": "",
            "articulo_id": "",
            "producto_texto": str(state["producto_texto"] or ""),
            "fabricante_id": str(state["fabricante_id"] or ""),
            "familia_id": str(state["familia_id"] or ""),
            "subfamilia_id": str(state["subfamilia_id"] or ""),
        }
        prev_rows = self.sales_summary_service.listar_detalle_ventas(
            year=year - 1,
            month=month,
            acumulado=bool(state["acumulado"]),
            **filters,
        )
        curr_rows = self.sales_summary_service.listar_detalle_ventas(
            year=year,
            month=month,
            acumulado=bool(state["acumulado"]),
            **filters,
        )
        buckets: dict[tuple[str, str], dict[str, object]] = {}
        client_map = {
            str(client.cliente_id or "").strip(): str(
                client.cliente_nombre_comercial or client.cliente_nombre_fiscal or client.cliente_id or ""
            ).strip()
            for client in self.sales_summary_service.list_filter_clients()
            if str(client.cliente_id or "").strip()
        }

        def ensure_bucket(row: SalesDetailRow, suffix: str) -> dict[str, object]:
            client_id = str(row.cliente_id or "").strip() if include_client else ""
            product_id = str(row.articulo_id or "").strip() or str(row.codigo or "").strip() or str(row.nombre or "").strip()
            key = (client_id, product_id)
            bucket = buckets.setdefault(
                key,
                {
                    "cliente_id": client_id,
                    "cliente_nombre": str(row.cliente_nombre or client_map.get(client_id, "") or "").strip() if include_client else "",
                    "articulo_id": product_id,
                    "codigo": str(row.codigo or "").strip(),
                    "nombre": str(row.nombre or "").strip(),
                    "fabricante_id": str(row.fabricante_id or "").strip(),
                    "familia_id": str(row.familia_id or "").strip(),
                    "subfamilia_id": str(row.subfamilia_id or "").strip(),
                    "kilos_prev": 0.0,
                    "sc_prev": 0.0,
                    "ventas_prev": 0.0,
                    "kilos_curr": 0.0,
                    "sc_curr": 0.0,
                    "ventas_curr": 0.0,
                },
            )
            if include_client and not str(bucket["cliente_nombre"] or "").strip():
                bucket["cliente_nombre"] = str(row.cliente_nombre or client_map.get(client_id, "") or row.cliente_id or "").strip()
            if not str(bucket["codigo"] or "").strip():
                bucket["codigo"] = str(row.codigo or "").strip()
            if not str(bucket["nombre"] or "").strip():
                bucket["nombre"] = str(row.nombre or "").strip()
            if not str(bucket["fabricante_id"] or "").strip():
                bucket["fabricante_id"] = str(row.fabricante_id or "").strip()
            if not str(bucket["familia_id"] or "").strip():
                bucket["familia_id"] = str(row.familia_id or "").strip()
            if not str(bucket["subfamilia_id"] or "").strip():
                bucket["subfamilia_id"] = str(row.subfamilia_id or "").strip()
            return bucket

        for row in prev_rows:
            bucket = ensure_bucket(row, "prev")
            bucket["kilos_prev"] = float(bucket["kilos_prev"] or 0.0) + float(row.kilos or 0.0)
            bucket["sc_prev"] = float(bucket["sc_prev"] or 0.0) + float(row.sc or 0.0)
            bucket["ventas_prev"] = float(bucket["ventas_prev"] or 0.0) + float(row.ventas or 0.0)

        for row in curr_rows:
            bucket = ensure_bucket(row, "curr")
            bucket["kilos_curr"] = float(bucket["kilos_curr"] or 0.0) + float(row.kilos or 0.0)
            bucket["sc_curr"] = float(bucket["sc_curr"] or 0.0) + float(row.sc or 0.0)
            bucket["ventas_curr"] = float(bucket["ventas_curr"] or 0.0) + float(row.ventas or 0.0)

        result: list[SalesExportRow] = []
        client_map = {
            str(client.cliente_id or "").strip(): str(
                client.cliente_nombre_comercial or client.cliente_nombre_fiscal or client.cliente_id or ""
            ).strip()
            for client in self.sales_summary_service.list_filter_clients()
            if str(client.cliente_id or "").strip()
        }
        for values in buckets.values():
            kilos_prev = float(values["kilos_prev"] or 0.0)
            sc_prev = float(values["sc_prev"] or 0.0)
            ventas_prev = float(values["ventas_prev"] or 0.0)
            kilos_curr = float(values["kilos_curr"] or 0.0)
            sc_curr = float(values["sc_curr"] or 0.0)
            ventas_curr = float(values["ventas_curr"] or 0.0)
            total_prev = kilos_prev + sc_prev
            total_curr = kilos_curr + sc_curr
            delta_kg = total_curr - total_prev
            delta_ventas = ventas_curr - ventas_prev
            result.append(
                SalesExportRow(
                    cliente_id=str(values["cliente_id"] or ""),
                    cliente_nombre=str(client_map.get(str(values["cliente_id"] or "").strip(), "") or values["cliente_nombre"] or ""),
                    articulo_id=str(values["articulo_id"] or ""),
                    codigo=str(values["codigo"] or ""),
                    nombre=str(values["nombre"] or ""),
                    fabricante_id=str(values["fabricante_id"] or ""),
                    familia_id=str(values["familia_id"] or ""),
                    subfamilia_id=str(values["subfamilia_id"] or ""),
                    kilos_prev=kilos_prev,
                    sc_prev=sc_prev,
                    ventas_prev=ventas_prev,
                    kilos_curr=kilos_curr,
                    sc_curr=sc_curr,
                    ventas_curr=ventas_curr,
                    delta_kg=delta_kg,
                    delta_kg_pct=self._sales_export_pct(delta_kg, total_prev),
                    delta_ventas=delta_ventas,
                    delta_ventas_pct=self._sales_export_pct(delta_ventas, ventas_prev),
                )
            )

        result.sort(
            key=lambda row: (
                str(row.cliente_nombre or "").strip().lower(),
                str(row.nombre or "").strip().lower(),
                str(row.codigo or "").strip().lower(),
            )
        )
        return result

    def _sales_export_pct(self, delta: float, base: float) -> float:
        if abs(float(base or 0.0)) <= 1e-9:
            return 0.0
        return float(delta or 0.0) / float(base or 0.0) * 100.0

    def _sales_export_rows_v2(self, state: dict[str, object], month: int, selected_levels: list[str]) -> list[SalesExportRow]:
        if str(state["source_key"] or "") == "igsa":
            return self._sales_export_rows_igsa_v2(state, month)
        return self._sales_export_rows_ireks_v2(state, month, selected_levels)

    def _sales_export_sections_v2(
        self,
        state: dict[str, object],
        options: dict[str, object],
    ) -> tuple[list[tuple[str, list[SalesExportRow]]], list[SalesExportRow], str]:
        selected_levels = self._sales_export_selected_levels(state, list(options.get("group_levels") or []))
        group_levels = [level for level in selected_levels if level != "month"]
        sections: list[tuple[str, list[SalesExportRow]]] = []
        grand_rows: list[SalesExportRow] = []
        grand_total_label = "TOTAL GENERAL"
        if "month" in selected_levels:
            months = self._sales_export_months(int(state["month"] or 0), bool(state["acumulado"]))
            for month in months:
                rows = self._sales_export_rows_v2(state, month, group_levels)
                self._sales_export_sort_rows(rows, str(options["sort_by"] or "ventas_curr"), str(options["direction"] or "desc"))
                sections.append(
                    (f"Mes: {self._sales_export_month_label(month)}" + (" (acumulado)" if bool(state["acumulado"]) else ""), rows)
                )
            if months:
                if bool(state["acumulado"]):
                    grand_rows = list(sections[-1][1])
                    grand_total_label = f"TOTAL HASTA {self._sales_export_month_label(months[-1]).upper()}"
                else:
                    for _section_title, rows in sections:
                        grand_rows.extend(rows)
                    grand_total_label = "TOTAL GENERAL"
            return sections, grand_rows, grand_total_label

        rows = self._sales_export_rows_v2(state, int(state["month"] or 0), group_levels)
        self._sales_export_sort_rows(rows, str(options["sort_by"] or "ventas_curr"), str(options["direction"] or "desc"))
        sections.append(("Resultados", rows))
        grand_rows = list(rows)
        return sections, grand_rows, grand_total_label

    def _write_sales_export_workbook_v2(
        self,
        *,
        path: str,
        title: str,
        subtitle: str,
        sections: list[tuple[str, list[SalesExportRow]]],
        grand_rows: list[SalesExportRow],
        grand_total_label: str,
        sort_by: str,
        direction: str,
        group_levels: list[str],
        include_subtotals: bool,
        state: dict[str, object],
    ) -> Path:
        headers = [
            "Cod.",
            "Producto",
            "Kilos",
            "S/C",
            "Ventas",
            "Kilos",
            "S/C",
            "Ventas",
            "Δ kg",
            "Δ kg %",
            "Δ €",
            "Δ € %",
        ]
        wb = Workbook()
        ws = wb.active
        ws.title = f"{state['source_label']} {state['year']}"[:31]
        ws.sheet_view.showGridLines = False

        title_fill = PatternFill("solid", fgColor="1F3A5F")
        section_fill = PatternFill("solid", fgColor="E8EEF7")
        header_fill = PatternFill("solid", fgColor="D9E5F4")
        subtotal_fill = PatternFill("solid", fgColor="F3F7FC")
        grand_fill = PatternFill("solid", fgColor="D7E3F4")
        border = Border(
            left=Side(style="thin", color="C9D1DC"),
            right=Side(style="thin", color="C9D1DC"),
            top=Side(style="thin", color="C9D1DC"),
            bottom=Side(style="thin", color="C9D1DC"),
        )

        text_widths = [len(header) for header in headers]
        group_maps = self._sales_export_group_maps(str(state["source_key"] or ""))
        level_titles = {
            "month": "Mes",
            "client": "Cliente",
            "manufacturer": "Fabricante",
            "family": "Familia",
            "subfamily": "Subfamilia",
        }
        level_fills = {
            "month": PatternFill("solid", fgColor="DDEEFF"),
            "client": PatternFill("solid", fgColor="E4F4E8"),
            "manufacturer": PatternFill("solid", fgColor="FDECD7"),
            "family": PatternFill("solid", fgColor="F1E3FA"),
            "subfamily": PatternFill("solid", fgColor="FFE5D8"),
        }
        level_subtotal_fills = {
            "month": PatternFill("solid", fgColor="CFE3FF"),
            "client": PatternFill("solid", fgColor="D4EFD9"),
            "manufacturer": PatternFill("solid", fgColor="FBDDBF"),
            "family": PatternFill("solid", fgColor="E9D6F6"),
            "subfamily": PatternFill("solid", fgColor="FFD6C4"),
        }

        def write_spanned_row(text: str, fill: PatternFill, bold: bool = True, font_color: str = "FF111827") -> None:
            row_idx = ws.max_row + 1
            ws.append([text] + [""] * 11)
            ws.merge_cells(start_row=row_idx, start_column=1, end_row=row_idx, end_column=12)
            cell = ws.cell(row=row_idx, column=1)
            cell.fill = fill
            cell.border = border
            cell.font = Font(bold=bold, color=font_color)
            cell.alignment = Alignment(horizontal="left", vertical="center")
            text_widths[0] = max(text_widths[0], len(str(text or "")))

        def update_widths(values: list[str]) -> None:
            for idx, value in enumerate(values):
                text_widths[idx] = max(text_widths[idx], len(str(value or "")))

        def write_data_row(row: SalesExportRow) -> None:
            row_idx = ws.max_row + 1
            values = [
                str(row.codigo or ""),
                str(row.nombre or ""),
                float(row.kilos_prev or 0.0),
                float(row.sc_prev or 0.0),
                float(row.ventas_prev or 0.0),
                float(row.kilos_curr or 0.0),
                float(row.sc_curr or 0.0),
                float(row.ventas_curr or 0.0),
                float(row.delta_kg or 0.0),
                float(row.delta_kg_pct or 0.0),
                float(row.delta_ventas or 0.0),
                float(row.delta_ventas_pct or 0.0),
            ]
            display_values = [
                values[0],
                values[1],
                self._fmt_num(values[2]),
                self._fmt_num(values[3]),
                self._fmt_money(values[4]),
                self._fmt_num(values[5]),
                self._fmt_num(values[6]),
                self._fmt_money(values[7]),
                self._fmt_num(values[8]),
                self._fmt_pct(values[9]),
                self._fmt_money(values[10]),
                self._fmt_pct(values[11]),
            ]
            ws.append(values)
            update_widths(display_values)
            for col_idx in range(1, 13):
                cell = ws.cell(row=row_idx, column=col_idx)
                cell.border = border
                cell.alignment = Alignment(horizontal="left" if col_idx <= 2 else "right", vertical="center")
                if col_idx == 9:
                    metric = float(row.delta_kg or 0.0)
                    cell.font = Font(color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                elif col_idx == 10:
                    metric = float(row.delta_kg_pct or 0.0)
                    cell.font = Font(color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                elif col_idx == 11:
                    metric = float(row.delta_ventas or 0.0)
                    cell.font = Font(color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                elif col_idx == 12:
                    metric = float(row.delta_ventas_pct or 0.0)
                    cell.font = Font(color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                else:
                    cell.font = Font(color="FF111827")
                if col_idx in {3, 4, 6, 7, 9}:
                    cell.number_format = '#,##0.00'
                elif col_idx in {5, 8, 11}:
                    cell.number_format = '#,##0.00 "€"'
                elif col_idx in {10, 12}:
                    cell.number_format = '0.00"%"'

        def write_totals_row(label: str, rows: list[SalesExportRow], fill: PatternFill) -> None:
            totals = self._sales_export_totals(rows)
            prev_total_kg = totals["kilos_prev"] + totals["sc_prev"]
            curr_total_kg = totals["kilos_curr"] + totals["sc_curr"]
            delta_kg = curr_total_kg - prev_total_kg
            delta_sales = totals["ventas_curr"] - totals["ventas_prev"]
            delta_kg_pct = 0.0 if abs(prev_total_kg) <= 1e-9 else delta_kg / prev_total_kg * 100.0
            delta_sales_pct = 0.0 if abs(totals["ventas_prev"]) <= 1e-9 else delta_sales / totals["ventas_prev"] * 100.0
            row_idx = ws.max_row + 1
            values = [
                label,
                "",
                totals["kilos_prev"],
                totals["sc_prev"],
                totals["ventas_prev"],
                totals["kilos_curr"],
                totals["sc_curr"],
                totals["ventas_curr"],
                delta_kg,
                delta_kg_pct,
                delta_sales,
                delta_sales_pct,
            ]
            display_values = [
                label,
                "",
                self._fmt_num(values[2]),
                self._fmt_num(values[3]),
                self._fmt_money(values[4]),
                self._fmt_num(values[5]),
                self._fmt_num(values[6]),
                self._fmt_money(values[7]),
                self._fmt_num(values[8]),
                self._fmt_pct(values[9]),
                self._fmt_money(values[10]),
                self._fmt_pct(values[11]),
            ]
            ws.append(values)
            update_widths(display_values)
            for col_idx in range(1, 13):
                cell = ws.cell(row=row_idx, column=col_idx)
                cell.border = border
                cell.fill = fill
                cell.font = Font(bold=True, color="FF111827")
                cell.alignment = Alignment(horizontal="left" if col_idx <= 2 else "right", vertical="center")
                if col_idx == 9:
                    metric = float(delta_kg or 0.0)
                    cell.font = Font(bold=True, color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                elif col_idx == 10:
                    metric = float(delta_kg_pct or 0.0)
                    cell.font = Font(bold=True, color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                elif col_idx == 11:
                    metric = float(delta_sales or 0.0)
                    cell.font = Font(bold=True, color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                elif col_idx == 12:
                    metric = float(delta_sales_pct or 0.0)
                    cell.font = Font(bold=True, color="FF067647" if metric > 0 else "FFB42318" if metric < 0 else "FF111827")
                if col_idx in {3, 4, 6, 7, 9}:
                    cell.number_format = '#,##0.00'
                elif col_idx in {5, 8, 11}:
                    cell.number_format = '#,##0.00 "€"'
                elif col_idx in {10, 12}:
                    cell.number_format = '0.00"%"'

        def write_group_rows(rows: list[SalesExportRow], levels: list[str]) -> list[SalesExportRow]:
            while levels and levels[0] == "month":
                levels = levels[1:]
            if not levels:
                header_row = ws.max_row + 1
                ws.append(headers)
                update_widths(headers)
                for col_idx in range(1, 13):
                    cell = ws.cell(row=header_row, column=col_idx)
                    cell.border = border
                    cell.fill = header_fill
                    cell.font = Font(bold=True, color="FF111827")
                    cell.alignment = Alignment(horizontal="left" if col_idx <= 2 else "right", vertical="center")
                self._sales_export_sort_rows(rows, sort_by, direction)
                for row in rows:
                    write_data_row(row)
                return rows

            level = levels[0]
            grouped: dict[str, list[SalesExportRow]] = {}
            order: list[str] = []
            for row in rows:
                label = self._sales_export_group_value_label(level, row, group_maps)
                if label not in grouped:
                    grouped[label] = []
                    order.append(label)
                grouped[label].append(row)

            def sort_label(label: str) -> tuple[int, str]:
                return (1 if str(label or "").startswith("Sin ") else 0, str(label or "").casefold())

            total_rows: list[SalesExportRow] = []
            for label in sorted(order, key=sort_label):
                if not str(label or "").strip():
                    child_rows = write_group_rows(grouped[label], levels[1:])
                    total_rows.extend(child_rows)
                    continue
                level_fill = level_fills.get(level, section_fill)
                subtotal_level_fill = level_subtotal_fills.get(level, subtotal_fill)
                write_spanned_row(f"{level_titles.get(level, level.title())}: {label}", level_fill, True, "FF111827")
                child_rows = write_group_rows(grouped[label], levels[1:])
                total_rows.extend(child_rows)
                if include_subtotals:
                    write_totals_row(f"TOTAL {level_titles.get(level, level.title())}: {label}", child_rows, subtotal_level_fill)
            return total_rows

        write_spanned_row(title, title_fill, True, "FFFFFFFF")
        write_spanned_row(subtitle, PatternFill("solid", fgColor="F8FAFC"), False, "FF4B5563")
        ws.append([""] * 12)

        for section_title, rows in sections:
            if not rows:
                continue
            write_spanned_row(section_title, section_fill, True, "FF111827")
            section_leaf_rows = write_group_rows(rows, group_levels)
            if include_subtotals and group_levels:
                write_totals_row(f"TOTAL {section_title}", section_leaf_rows, subtotal_fill)
            ws.append([""] * 12)

        if grand_rows:
            write_totals_row(grand_total_label, grand_rows, grand_fill)

        for idx, width in enumerate(text_widths, start=1):
            ws.column_dimensions[get_column_letter(idx)].width = min(max(width + 2, 10), 42 if idx != 2 else 48)

        ws.freeze_panes = "A4"
        out = Path(path)
        out.parent.mkdir(parents=True, exist_ok=True)
        wb.save(out)
        return out

    def _current_year(self) -> int:
        return int(self.year_filter.currentData() or 0)

    def _current_month(self) -> int:
        return int(self.month_filter.currentData() or 0)

    def _current_client_id(self) -> str:
        return str(self.client_filter.currentData() or "").strip()

    def _current_client_name(self) -> str:
        label = str(self.client_filter.currentText() or "").strip()
        if not label:
            return "Todos los clientes"
        if label.lower() == "todos":
            return "Todos los clientes"
        if label.endswith(")") and " (" in label:
            trimmed = label.rsplit(" (", 1)[0].strip()
            return trimmed or label
        return label

    def _current_product_text(self) -> str:
        return str(self.product_filter.text() or "").strip()

    def _current_manufacturer_id(self) -> str:
        return str(self.manufacturer_filter.currentData() or "").strip()

    def _current_family_id(self) -> str:
        return str(self.family_filter.currentData() or "").strip()

    def _current_subfamily_id(self) -> str:
        return str(self.subfamily_filter.currentData() or "").strip()

    def _on_manufacturer_changed(self) -> None:
        if self._building:
            return
        self.family_filter.blockSignals(True)
        self.family_filter.setCurrentIndex(0 if self.family_filter.count() else -1)
        self.family_filter.blockSignals(False)
        self.subfamily_filter.blockSignals(True)
        self.subfamily_filter.setCurrentIndex(0 if self.subfamily_filter.count() else -1)
        self.subfamily_filter.blockSignals(False)
        self.product_filter.blockSignals(True)
        self.product_filter.clear()
        self.product_filter.blockSignals(False)
        self.reload()

    def _on_family_changed(self) -> None:
        if self._building:
            return
        self.subfamily_filter.blockSignals(True)
        self.subfamily_filter.setCurrentIndex(0 if self.subfamily_filter.count() else -1)
        self.subfamily_filter.blockSignals(False)
        self.product_filter.blockSignals(True)
        self.product_filter.clear()
        self.product_filter.blockSignals(False)
        self.reload()

    def reload(self) -> None:
        if self._building:
            return
        self._building = True
        try:
            self._reload_filters()
            year = self._current_year()
            if year <= 0:
                self.sales_table.setRowCount(0)
                self._fill_group_headers(date.today().year)
                self._fill_totals_row(0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
                return
            rows = self.sales_summary_service.listar_resumen_anual(
                year=year,
                month=self._current_month(),
                acumulado=bool(self.acumulado_check.isChecked()),
                cliente_id=self._current_client_id(),
                producto_texto=self._current_product_text(),
                fabricante_id=self._current_manufacturer_id(),
                familia_id=self._current_family_id(),
                subfamilia_id=self._current_subfamily_id(),
            )
            self._fill_sales(rows, year)
        finally:
            self._building = False

    def _reload_filters(self) -> None:
        current_year = self._current_year()
        current_month = self._current_month()
        current_client_id = self._current_client_id()
        current_manufacturer_id = self._current_manufacturer_id()
        current_family_id = self._current_family_id()
        current_subfamily_id = self._current_subfamily_id()

        years = self.sales_summary_service.list_years()
        if not years:
            years = [date.today().year]
        clients = self.sales_summary_service.list_filter_clients()
        manufacturers = self.sales_summary_service.list_filter_manufacturers()
        families = self.sales_summary_service.list_filter_families(current_manufacturer_id)
        family_ids = {str(getattr(row, "articulo_familia_id", "") or "").strip() for row in families}
        effective_family_id = current_family_id if current_family_id in family_ids else ""
        subfamilies = self.sales_summary_service.list_filter_subfamilies(effective_family_id)
        subfamily_ids = {str(getattr(row, "articulo_subfamilia_id", "") or "").strip() for row in subfamilies}
        effective_subfamily_id = current_subfamily_id if current_subfamily_id in subfamily_ids else ""

        self.year_filter.blockSignals(True)
        self.year_filter.clear()
        for year in years:
            self.year_filter.addItem(str(year), int(year))
        idx = self.year_filter.findData(current_year if current_year else years[0])
        self.year_filter.setCurrentIndex(idx if idx >= 0 else 0)
        self.year_filter.blockSignals(False)

        self.month_filter.blockSignals(True)
        self.month_filter.clear()
        self.month_filter.addItem("Todos", 0)
        for month, label in enumerate(MONTH_NAMES, start=1):
            self.month_filter.addItem(label, month)
        m_idx = self.month_filter.findData(current_month)
        self.month_filter.setCurrentIndex(m_idx if m_idx >= 0 else 0)
        self.month_filter.blockSignals(False)

        self.client_filter.blockSignals(True)
        self.client_filter.clear()
        self.client_filter.addItem("Todos", "")
        for client in clients:
            cliente_id = str(getattr(client, "cliente_id", "") or "").strip()
            if not cliente_id:
                continue
            label = str(getattr(client, "cliente_nombre_comercial", "") or "").strip() or str(
                getattr(client, "cliente_nombre_fiscal", "") or ""
            ).strip()
            tipo = str(getattr(client, "cliente_tipo", "") or "").strip()
            display = f"{label or cliente_id} ({tipo})" if tipo else label or cliente_id
            self.client_filter.addItem(display, cliente_id)
        c_idx = self.client_filter.findData(current_client_id)
        self.client_filter.setCurrentIndex(c_idx if c_idx >= 0 else 0)
        self.client_filter.blockSignals(False)

        self.manufacturer_filter.blockSignals(True)
        self.manufacturer_filter.clear()
        self.manufacturer_filter.addItem("Todos", "")
        for manufacturer in manufacturers:
            manufacturer_id = str(getattr(manufacturer, "fabricante_id", "") or "").strip()
            if not manufacturer_id:
                continue
            label = str(getattr(manufacturer, "fabricante_nombre", "") or "").strip() or manufacturer_id
            self.manufacturer_filter.addItem(label, manufacturer_id)
        mfg_idx = self.manufacturer_filter.findData(current_manufacturer_id)
        self.manufacturer_filter.setCurrentIndex(mfg_idx if mfg_idx >= 0 else 0)
        self.manufacturer_filter.blockSignals(False)

        self.family_filter.blockSignals(True)
        self.family_filter.clear()
        self.family_filter.addItem("Todas", "")
        for family in families:
            family_id = str(getattr(family, "articulo_familia_id", "") or "").strip()
            if not family_id:
                continue
            label = str(getattr(family, "articulo_familia_nombre", "") or "").strip() or family_id
            self.family_filter.addItem(label, family_id)
        f_idx = self.family_filter.findData(effective_family_id)
        self.family_filter.setCurrentIndex(f_idx if f_idx >= 0 else 0)
        self.family_filter.blockSignals(False)

        self.subfamily_filter.blockSignals(True)
        self.subfamily_filter.clear()
        self.subfamily_filter.addItem("Todas", "")
        for subfamily in subfamilies:
            subfamily_id = str(getattr(subfamily, "articulo_subfamilia_id", "") or "").strip()
            if not subfamily_id:
                continue
            label = str(getattr(subfamily, "articulo_subfamilia_nombre", "") or "").strip() or subfamily_id
            self.subfamily_filter.addItem(label, subfamily_id)
        s_idx = self.subfamily_filter.findData(effective_subfamily_id)
        self.subfamily_filter.setCurrentIndex(s_idx if s_idx >= 0 else 0)
        self.subfamily_filter.blockSignals(False)

    def _schedule_product_reload(self) -> None:
        if self._building:
            return
        self._product_filter_timer.start(250)

    def _current_year_igsa(self) -> int:
        return int(self.year_filter_igsa.currentData() or 0)

    def _current_month_igsa(self) -> int:
        return int(self.month_filter_igsa.currentData() or 0)

    def _current_product_text_igsa(self) -> str:
        return str(self.product_filter_igsa.text() or "").strip()

    def _current_manufacturer_id_igsa(self) -> str:
        return str(self.manufacturer_filter_igsa.currentData() or "").strip()

    def _current_family_id_igsa(self) -> str:
        return str(self.family_filter_igsa.currentData() or "").strip()

    def _current_subfamily_id_igsa(self) -> str:
        return str(self.subfamily_filter_igsa.currentData() or "").strip()

    def _on_manufacturer_changed_igsa(self) -> None:
        if self._building_igsa:
            return
        self.family_filter_igsa.blockSignals(True)
        self.family_filter_igsa.setCurrentIndex(0 if self.family_filter_igsa.count() else -1)
        self.family_filter_igsa.blockSignals(False)
        self.subfamily_filter_igsa.blockSignals(True)
        self.subfamily_filter_igsa.setCurrentIndex(0 if self.subfamily_filter_igsa.count() else -1)
        self.subfamily_filter_igsa.blockSignals(False)
        self.product_filter_igsa.blockSignals(True)
        self.product_filter_igsa.clear()
        self.product_filter_igsa.blockSignals(False)
        self.reload_igsa()

    def _on_family_changed_igsa(self) -> None:
        if self._building_igsa:
            return
        self.subfamily_filter_igsa.blockSignals(True)
        self.subfamily_filter_igsa.setCurrentIndex(0 if self.subfamily_filter_igsa.count() else -1)
        self.subfamily_filter_igsa.blockSignals(False)
        self.product_filter_igsa.blockSignals(True)
        self.product_filter_igsa.clear()
        self.product_filter_igsa.blockSignals(False)
        self.reload_igsa()

    def _schedule_product_reload_igsa(self) -> None:
        if self._building_igsa:
            return
        self._product_filter_timer_igsa.start(250)

    def reload_igsa(self) -> None:
        if self._building_igsa:
            return
        self._building_igsa = True
        try:
            self._reload_filters_igsa()
            year = self._current_year_igsa()
            if year <= 0:
                self._igsa_comparisons = []
                self._igsa_detail_rows = []
                self._igsa_comparison_error = "No hay un año disponible para comparar."
                self._fill_igsa_comparison_view()
                self.sales_table_igsa.setRowCount(0)
                self._fill_group_headers_igsa(date.today().year)
                self._fill_totals_row_igsa(0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
                return
            rows = self.sales_summary_service.listar_resumen_anual_igsa(
                year=year,
                month=self._current_month_igsa(),
                acumulado=bool(self.acumulado_check_igsa.isChecked()),
                producto_texto=self._current_product_text_igsa(),
                fabricante_id=self._current_manufacturer_id_igsa(),
                familia_id=self._current_family_id_igsa(),
                subfamilia_id=self._current_subfamily_id_igsa(),
            )
            self._fill_sales_igsa(rows, year)
        finally:
            self._building_igsa = False
            self._update_igsa_chart_buttons()

    def _reload_filters_igsa(self) -> None:
        current_year = self._current_year_igsa()
        current_month = self._current_month_igsa()
        current_manufacturer_id = self._current_manufacturer_id_igsa()
        current_family_id = self._current_family_id_igsa()
        current_subfamily_id = self._current_subfamily_id_igsa()

        years = self.sales_summary_service.list_years_igsa()
        if not years:
            years = [date.today().year]
        manufacturers = self.sales_summary_service.list_filter_manufacturers_igsa()
        families = self.sales_summary_service.list_filter_families_igsa(current_manufacturer_id)
        family_ids = {str(getattr(row, "articulo_familia_id", "") or "").strip() for row in families}
        effective_family_id = current_family_id if current_family_id in family_ids else ""
        subfamilies = self.sales_summary_service.list_filter_subfamilies_igsa(effective_family_id)
        subfamily_ids = {str(getattr(row, "articulo_subfamilia_id", "") or "").strip() for row in subfamilies}
        effective_subfamily_id = current_subfamily_id if current_subfamily_id in subfamily_ids else ""

        self.year_filter_igsa.blockSignals(True)
        self.year_filter_igsa.clear()
        for year in years:
            self.year_filter_igsa.addItem(str(year), int(year))
        idx = self.year_filter_igsa.findData(current_year if current_year else years[0])
        self.year_filter_igsa.setCurrentIndex(idx if idx >= 0 else 0)
        self.year_filter_igsa.blockSignals(False)

        self.month_filter_igsa.blockSignals(True)
        self.month_filter_igsa.clear()
        self.month_filter_igsa.addItem("Todos", 0)
        for month, label in enumerate(MONTH_NAMES, start=1):
            self.month_filter_igsa.addItem(label, month)
        m_idx = self.month_filter_igsa.findData(current_month)
        self.month_filter_igsa.setCurrentIndex(m_idx if m_idx >= 0 else 0)
        self.month_filter_igsa.blockSignals(False)

        self.manufacturer_filter_igsa.blockSignals(True)
        self.manufacturer_filter_igsa.clear()
        self.manufacturer_filter_igsa.addItem("Todos", "")
        for manufacturer in manufacturers:
            manufacturer_id = str(getattr(manufacturer, "fabricante_id", "") or "").strip()
            if not manufacturer_id:
                continue
            label = str(getattr(manufacturer, "fabricante_nombre", "") or "").strip() or manufacturer_id
            self.manufacturer_filter_igsa.addItem(label, manufacturer_id)
        mfg_idx = self.manufacturer_filter_igsa.findData(current_manufacturer_id)
        self.manufacturer_filter_igsa.setCurrentIndex(mfg_idx if mfg_idx >= 0 else 0)
        self.manufacturer_filter_igsa.blockSignals(False)

        self.family_filter_igsa.blockSignals(True)
        self.family_filter_igsa.clear()
        self.family_filter_igsa.addItem("Todas", "")
        for family in families:
            family_id = str(getattr(family, "articulo_familia_id", "") or "").strip()
            if not family_id:
                continue
            label = str(getattr(family, "articulo_familia_nombre", "") or "").strip() or family_id
            self.family_filter_igsa.addItem(label, family_id)
        f_idx = self.family_filter_igsa.findData(effective_family_id)
        self.family_filter_igsa.setCurrentIndex(f_idx if f_idx >= 0 else 0)
        self.family_filter_igsa.blockSignals(False)

        self.subfamily_filter_igsa.blockSignals(True)
        self.subfamily_filter_igsa.clear()
        self.subfamily_filter_igsa.addItem("Todas", "")
        for subfamily in subfamilies:
            subfamily_id = str(getattr(subfamily, "articulo_subfamilia_id", "") or "").strip()
            if not subfamily_id:
                continue
            label = str(getattr(subfamily, "articulo_subfamilia_nombre", "") or "").strip() or subfamily_id
            self.subfamily_filter_igsa.addItem(label, subfamily_id)
        s_idx = self.subfamily_filter_igsa.findData(effective_subfamily_id)
        self.subfamily_filter_igsa.setCurrentIndex(s_idx if s_idx >= 0 else 0)
        self.subfamily_filter_igsa.blockSignals(False)

    def _apply_column_widths_igsa(self) -> None:
        widths = {
            0: 84,
            2: 95,
            3: 78,
            4: 118,
            5: 95,
            6: 78,
            7: 118,
            8: 95,
            9: 88,
            10: 118,
            11: 84,
        }
        for col, width in widths.items():
            self.sales_table_igsa.setColumnWidth(col, width)
            if col in {0, 1}:
                self.group_header_igsa.setColumnWidth(col, self.sales_table_igsa.columnWidth(col))
            else:
                self.group_header_igsa.setColumnWidth(col, width)
            self.totals_table_igsa.setColumnWidth(col, width)
        self.group_header_igsa.setColumnWidth(0, self.sales_table_igsa.columnWidth(0))
        self.group_header_igsa.setColumnWidth(1, self.sales_table_igsa.columnWidth(1))
        self.totals_table_igsa.setColumnWidth(0, self.sales_table_igsa.columnWidth(0))
        self.totals_table_igsa.setColumnWidth(1, self.sales_table_igsa.columnWidth(1))

    def _sync_aux_column_width_igsa(self, logical_index: int, _old_size: int, new_size: int) -> None:
        self.group_header_igsa.setColumnWidth(logical_index, new_size)
        self.totals_table_igsa.setColumnWidth(logical_index, new_size)

    def _set_group_item_igsa(self, column: int, text: str, color: str, span: int = 1) -> None:
        if span > 1:
            self.group_header_igsa.setSpan(0, column, 1, span)
        self.group_header_igsa.setCellWidget(0, column, self._make_band_label(text, color))

    def _fill_group_headers_igsa(self, year: int) -> None:
        self.group_header_igsa.clearSpans()
        self.group_header_igsa.clearContents()
        for col in range(12):
            self.group_header_igsa.removeCellWidget(0, col)
            label = QLabel("")
            label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
            if col in {0, 1}:
                label.setStyleSheet("background-color: transparent; border: none; padding: 0;")
            else:
                label.setStyleSheet("background-color: transparent; border: none; padding: 0;")
            self.group_header_igsa.setCellWidget(0, col, label)
        self._set_group_item_igsa(2, str(year - 1), "#3E5064", 3)
        self._set_group_item_igsa(5, str(year), "#0F766E", 3)
        self._set_group_item_igsa(8, "Diferencias", "#111827", 4)

    def _fill_sales_igsa(self, rows: list[SalesComparisonRow], year: int) -> None:
        from app.services.igsa_sale_details_service import IgsaSaleDetailsService

        self._igsa_detail_rows = IgsaSaleDetailsService(self.sales_summary_service._engine).list_lines(
            year, self._current_month_igsa(), bool(self.acumulado_check_igsa.isChecked())
        )
        service = IgsaSaleDetailsService(self.sales_summary_service._engine)
        self._igsa_comparison_error = ""
        try:
            party_id = service.igsa_party_id()
        except ValueError as exc:
            self._igsa_comparison_error = str(exc)
            self._igsa_comparisons = []
        else:
            self._igsa_comparisons = service.compare(
                year, self._current_month_igsa(), bool(self.acumulado_check_igsa.isChecked()),
                cliente_id=party_id, producto_texto=self._current_product_text_igsa(),
                fabricante_id=self._current_manufacturer_id_igsa(), familia_id=self._current_family_id_igsa(),
                subfamilia_id=self._current_subfamily_id_igsa(),
            )
        self._fill_igsa_comparison_view()
        self._fill_group_headers_igsa(year)
        self.sales_table_igsa.setSortingEnabled(False)
        self.sales_table_igsa.setRowCount(len(rows))
        total_prev_kg = 0.0
        total_prev_sc = 0.0
        total_curr_kg = 0.0
        total_curr_sc = 0.0
        total_prev_sales = 0.0
        total_curr_sales = 0.0

        for idx, row in enumerate(rows):
            lines = self._igsa_product_lines(row.articulo_id, row.codigo)
            differences = [r for r in self._igsa_comparisons if r["estado"] != "Coincide"
                           and (r["articulo_id"] == row.articulo_id if row.articulo_id else r["codigo"] == row.codigo)]
            issues = sorted({issue for line in lines for issue in line["incidencias"]})
            incident_years = {line["periodo"][:4] for line in lines if line["incidencias"]}
            total_prev_kg += row.kilos_prev
            total_prev_sc += row.sc_prev
            total_curr_kg += row.kilos_curr
            total_curr_sc += row.sc_curr
            total_prev_sales += row.ventas_prev
            total_curr_sales += row.ventas_curr
            values = [
                row.codigo,
                row.nombre,
                (self._fmt_num(row.kilos_prev), row.kilos_prev),
                (self._fmt_num(row.sc_prev), row.sc_prev),
                (self._fmt_money(row.ventas_prev), row.ventas_prev),
                (self._fmt_num(row.kilos_curr), row.kilos_curr),
                (self._fmt_num(row.sc_curr), row.sc_curr),
                (self._fmt_money(row.ventas_curr), row.ventas_curr),
                (self._fmt_num(row.delta_kg), row.delta_kg),
                (self._fmt_pct(row.delta_kg_pct), row.delta_kg_pct),
                (self._fmt_money(row.delta_ventas), row.delta_ventas),
                (self._fmt_pct(row.delta_ventas_pct), row.delta_ventas_pct),
            ]
            for col, value in enumerate(values):
                if isinstance(value, tuple):
                    item = NumericTableWidgetItem(value[0], value[1])
                    item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                    item.setToolTip(value[0])
                    if col in {8, 9, 10, 11}:
                        if value[1] > 0:
                            item.setForeground(QColor("#067647"))
                        elif value[1] < 0:
                            item.setForeground(QColor("#B42318"))
                else:
                    if col == 0:
                        item = CodeTableWidgetItem(str(value or ""))
                        item.setData(SALES_PRODUCT_ID_ROLE, row.articulo_id)
                    else:
                        item = QTableWidgetItem(str(value or ""))
                    item.setToolTip(str(value or ""))
                if issues and (col in {0, 1} or (col == 4 and str(year - 1) in incident_years)
                               or (col == 7 and str(year) in incident_years)):
                    item.setData(INCIDENT_ROLE, True)
                    item.setForeground(QColor("#854D0E"))
                    item.setBackground(QBrush(QColor("#FEF3C7")))
                    item.setToolTip("")
                if any((col in {0, 1} or col == ({"Kg vendidos": 2, "Kg sin cargo": 3}[r["dato"]]
                       + (3 if r["periodo"].startswith(str(year)) else 0))) for r in differences):
                    item.setData(COMPARISON_ROLE, True)
                    item.setBackground(QBrush(QColor("#FFEDD5")))
                    item.setForeground(QColor("#9A3412"))
                    item.setToolTip("")
                self.sales_table_igsa.setItem(idx, col, item)
        self.sales_table_igsa.setSortingEnabled(True)
        self._fill_totals_row_igsa(total_prev_kg, total_prev_sc, total_prev_sales, total_curr_kg, total_curr_sc, total_curr_sales)

    def _fill_totals_row_igsa(
        self,
        prev_kg: float,
        prev_sc: float,
        prev_sales: float,
        curr_kg: float,
        curr_sc: float,
        curr_sales: float,
    ) -> None:
        self.totals_table_igsa.clearSpans()
        self.totals_table_igsa.clearContents()
        for col in range(12):
            self.totals_table_igsa.removeCellWidget(0, col)

        prev_total_kg = prev_kg + prev_sc
        curr_total_kg = curr_kg + curr_sc
        delta_kg = curr_total_kg - prev_total_kg
        delta_sales = curr_sales - prev_sales
        delta_kg_pct = 0.0 if abs(prev_total_kg) <= 1e-9 else delta_kg / prev_total_kg * 100.0
        delta_sales_pct = 0.0 if abs(prev_sales) <= 1e-9 else delta_sales / prev_sales * 100.0
        self.totals_table_igsa.setSpan(0, 0, 1, 2)
        values = {
            2: (self._fmt_num(prev_kg), float(prev_kg or 0.0)),
            3: (self._fmt_num(prev_sc), float(prev_sc or 0.0)),
            4: (self._fmt_money(prev_sales), float(prev_sales or 0.0)),
            5: (self._fmt_num(curr_kg), float(curr_kg or 0.0)),
            6: (self._fmt_num(curr_sc), float(curr_sc or 0.0)),
            7: (self._fmt_money(curr_sales), float(curr_sales or 0.0)),
            8: (self._fmt_num(delta_kg), float(delta_kg or 0.0)),
            9: (self._fmt_pct(delta_kg_pct), float(delta_kg_pct or 0.0)),
            10: (self._fmt_money(delta_sales), float(delta_sales or 0.0)),
            11: (self._fmt_pct(delta_sales_pct), float(delta_sales_pct or 0.0)),
        }
        total_label = QLabel("TOTAL")
        total_label.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
        total_label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
        total_font = QFont()
        total_font.setBold(True)
        total_font.setPointSize(12)
        total_font.setFamilies(["Arial Narrow", "Bahnschrift Condensed", "Roboto Condensed", "Segoe UI", "Arial"])
        total_font.setStretch(QFont.Stretch.Condensed)
        total_label.setFont(total_font)
        total_label.setStyleSheet(
            "background-color: #FFFFFF; color: #111827; border: none; border-radius: 0; padding: 2px 6px;"
        )
        self.totals_table_igsa.setCellWidget(0, 0, total_label)
        self.totals_table_igsa.setCurrentCell(-1, -1)
        self.totals_table_igsa.clearSelection()
        self.totals_table_igsa.clearFocus()
        self.totals_table_igsa.viewport().clearFocus()

        for col, (value_text, numeric_value) in values.items():
            item = QTableWidgetItem(value_text)
            item.setBackground(QColor("#FFFFFF"))
            metric = float(numeric_value or 0.0)
            item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            item.setToolTip(value_text)
            if col in {8, 9, 10, 11}:
                if metric > 0:
                    item.setForeground(QColor("#067647"))
                elif metric < 0:
                    item.setForeground(QColor("#B42318"))
                else:
                    item.setForeground(QColor("#111827"))
            else:
                item.setForeground(QColor("#111827"))
            font = item.font()
            font.setBold(True)
            font.setPointSize(12)
            font.setFamilies(["Arial Narrow", "Bahnschrift Condensed", "Roboto Condensed", "Segoe UI", "Arial"])
            font.setStretch(QFont.Stretch.Condensed)
            item.setFont(font)
            self.totals_table_igsa.setItem(0, col, item)

    def _current_year_clientes(self) -> int:
        return int(self.year_filter_clientes.currentData() or 0)

    def _current_month_clientes(self) -> int:
        return int(self.month_filter_clientes.currentData() or 0)

    def _current_client_id_clientes(self) -> str:
        return str(self._clientes_selected_client_id or "").strip()

    def _current_client_name_clientes(self) -> str:
        label = str(self._clientes_selected_client_name or "").strip()
        return label or "Todos los clientes"

    def _current_product_text_clientes(self) -> str:
        return str(self.product_filter_clientes.text() or "").strip()

    def _current_manufacturer_id_clientes(self) -> str:
        return str(self.manufacturer_filter_clientes.currentData() or "").strip()

    def _current_family_id_clientes(self) -> str:
        return str(self.family_filter_clientes.currentData() or "").strip()

    def _current_subfamily_id_clientes(self) -> str:
        return str(self.subfamily_filter_clientes.currentData() or "").strip()

    def _on_manufacturer_changed_clientes(self) -> None:
        if self._building_clientes:
            return
        self.family_filter_clientes.blockSignals(True)
        self.family_filter_clientes.setCurrentIndex(0 if self.family_filter_clientes.count() else -1)
        self.family_filter_clientes.blockSignals(False)
        self.subfamily_filter_clientes.blockSignals(True)
        self.subfamily_filter_clientes.setCurrentIndex(0 if self.subfamily_filter_clientes.count() else -1)
        self.subfamily_filter_clientes.blockSignals(False)
        self.product_filter_clientes.blockSignals(True)
        self.product_filter_clientes.clear()
        self.product_filter_clientes.blockSignals(False)
        self.reload_clientes()

    def _on_family_changed_clientes(self) -> None:
        if self._building_clientes:
            return
        self.subfamily_filter_clientes.blockSignals(True)
        self.subfamily_filter_clientes.setCurrentIndex(0 if self.subfamily_filter_clientes.count() else -1)
        self.subfamily_filter_clientes.blockSignals(False)
        self.product_filter_clientes.blockSignals(True)
        self.product_filter_clientes.clear()
        self.product_filter_clientes.blockSignals(False)
        self.reload_clientes()

    def _schedule_product_reload_clientes(self) -> None:
        if self._building_clientes:
            return
        self._product_filter_timer_clientes.start(250)

    def _set_clientes_client_selection(self, cliente_id: str, cliente_name: str, *, reload: bool = True) -> None:
        self._clientes_selected_client_id = str(cliente_id or "").strip()
        self._clientes_selected_client_name = str(cliente_name or "").strip() or "Todos los clientes"
        if hasattr(self, "client_filter_clientes_btn"):
            label = self._clientes_selected_client_name if self._clientes_selected_client_id else "Todos los clientes"
            self.client_filter_clientes_btn.setText(label)
            self.client_filter_clientes_btn.setToolTip(label)
        if hasattr(self, "client_filter_clientes_clear_btn"):
            self.client_filter_clientes_clear_btn.setEnabled(bool(self._clientes_selected_client_id))
        if reload and not self._building_clientes:
            self.reload_clientes()

    def _open_clientes_client_dialog(self) -> None:
        clients = self._build_clientes_selection_rows()
        dialog = SalesClientSelectDialog(
            clients,
            selected_client_id=self._current_client_id_clientes(),
            parent=self,
        )
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return
        cliente_id, cliente_name = dialog.selected_client()
        self._set_clientes_client_selection(cliente_id, cliente_name)

    def _clear_clientes_client_selection(self) -> None:
        self._set_clientes_client_selection("", "Todos los clientes")

    def _build_clientes_selection_rows(self) -> list[SalesClientSelectionRow]:
        clients = self.sales_summary_service.list_filter_clients_indirect()
        rows: list[SalesClientSelectionRow] = []
        for client in clients:
            cliente_id = str(getattr(client, "cliente_id", "") or "").strip()
            if not cliente_id:
                continue
            cliente_nombre = str(getattr(client, "cliente_nombre_comercial", "") or "").strip() or str(
                getattr(client, "cliente_nombre_fiscal", "") or ""
            ).strip()
            cliente_tipo = str(getattr(client, "cliente_tipo", "") or "").strip()
            search_text = self._normalize_clientes_search_text(
                " ".join(
                    [
                        cliente_id,
                        cliente_nombre,
                        cliente_tipo,
                        str(getattr(client, "cliente_nombre_fiscal", "") or ""),
                        str(getattr(client, "cliente_abreviatura", "") or ""),
                        str(getattr(client, "cliente_codigo", "") or ""),
                    ]
                )
            )
            rows.append(
                SalesClientSelectionRow(
                    cliente_id=cliente_id,
                    cliente_nombre=cliente_nombre or cliente_id,
                    cliente_tipo=cliente_tipo,
                    search_text=search_text,
                )
            )
        rows.sort(key=lambda row: (row.cliente_nombre.casefold(), row.cliente_id.casefold()))
        return rows

    def _normalize_clientes_search_text(self, text: str) -> str:
        cleaned = unicodedata.normalize("NFKD", str(text or ""))
        return "".join(ch for ch in cleaned if not unicodedata.combining(ch)).casefold().strip()

    def reload_clientes(self) -> None:
        if self._building_clientes:
            return
        self._building_clientes = True
        try:
            self._reload_filters_clientes()
            year = self._current_year_clientes()
            if year <= 0:
                self.sales_table_clientes.setRowCount(0)
                self._fill_group_headers_clientes(date.today().year)
                self._fill_totals_row_clientes(0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
                return
            rows = self.sales_summary_service.listar_resumen_anual_clientes(
                year=year,
                cliente_id=self._current_client_id_clientes(),
                producto_texto=self._current_product_text_clientes(),
                fabricante_id=self._current_manufacturer_id_clientes(),
                familia_id=self._current_family_id_clientes(),
                subfamilia_id=self._current_subfamily_id_clientes(),
            )
            self._fill_sales_clientes(rows, year)
        finally:
            self._building_clientes = False

    def _reload_filters_clientes(self) -> None:
        current_year = self._current_year_clientes()
        current_client_id = self._current_client_id_clientes()
        current_manufacturer_id = self._current_manufacturer_id_clientes()
        current_family_id = self._current_family_id_clientes()
        current_subfamily_id = self._current_subfamily_id_clientes()

        years = self.sales_summary_service.list_years_clientes()
        if not years:
            years = [date.today().year]
        clients = self.sales_summary_service.list_filter_clients_indirect()
        client_ids = {
            str(getattr(client, "cliente_id", "") or "").strip()
            for client in clients
            if str(getattr(client, "cliente_id", "") or "").strip()
        }
        if current_client_id and current_client_id not in client_ids:
            current_client_id = ""
            self._set_clientes_client_selection("", "Todos los clientes", reload=False)
        manufacturers = self.sales_summary_service.list_filter_manufacturers()
        families = self.sales_summary_service.list_filter_families(current_manufacturer_id)
        family_ids = {str(getattr(row, "articulo_familia_id", "") or "").strip() for row in families}
        effective_family_id = current_family_id if current_family_id in family_ids else ""
        subfamilies = self.sales_summary_service.list_filter_subfamilies(effective_family_id)
        subfamily_ids = {str(getattr(row, "articulo_subfamilia_id", "") or "").strip() for row in subfamilies}
        effective_subfamily_id = current_subfamily_id if current_subfamily_id in subfamily_ids else ""

        self.year_filter_clientes.blockSignals(True)
        self.year_filter_clientes.clear()
        for year in years:
            self.year_filter_clientes.addItem(str(year), int(year))
        idx = self.year_filter_clientes.findData(current_year if current_year else years[0])
        self.year_filter_clientes.setCurrentIndex(idx if idx >= 0 else 0)
        self.year_filter_clientes.blockSignals(False)

        self.month_filter_clientes.blockSignals(True)
        self.month_filter_clientes.clear()
        self.month_filter_clientes.addItem("Todos", 0)
        for month, label in enumerate(MONTH_NAMES, start=1):
            self.month_filter_clientes.addItem(label, month)
        self.month_filter_clientes.setCurrentIndex(0)
        self.month_filter_clientes.blockSignals(False)

        self.manufacturer_filter_clientes.blockSignals(True)
        self.manufacturer_filter_clientes.clear()
        self.manufacturer_filter_clientes.addItem("Todos", "")
        for manufacturer in manufacturers:
            manufacturer_id = str(getattr(manufacturer, "fabricante_id", "") or "").strip()
            if not manufacturer_id:
                continue
            label = str(getattr(manufacturer, "fabricante_nombre", "") or "").strip() or manufacturer_id
            self.manufacturer_filter_clientes.addItem(label, manufacturer_id)
        mfg_idx = self.manufacturer_filter_clientes.findData(current_manufacturer_id)
        self.manufacturer_filter_clientes.setCurrentIndex(mfg_idx if mfg_idx >= 0 else 0)
        self.manufacturer_filter_clientes.blockSignals(False)

        self.family_filter_clientes.blockSignals(True)
        self.family_filter_clientes.clear()
        self.family_filter_clientes.addItem("Todas", "")
        for family in families:
            family_id = str(getattr(family, "articulo_familia_id", "") or "").strip()
            if not family_id:
                continue
            label = str(getattr(family, "articulo_familia_nombre", "") or "").strip() or family_id
            self.family_filter_clientes.addItem(label, family_id)
        f_idx = self.family_filter_clientes.findData(effective_family_id)
        self.family_filter_clientes.setCurrentIndex(f_idx if f_idx >= 0 else 0)
        self.family_filter_clientes.blockSignals(False)

        self.subfamily_filter_clientes.blockSignals(True)
        self.subfamily_filter_clientes.clear()
        self.subfamily_filter_clientes.addItem("Todas", "")
        for subfamily in subfamilies:
            subfamily_id = str(getattr(subfamily, "articulo_subfamilia_id", "") or "").strip()
            if not subfamily_id:
                continue
            label = str(getattr(subfamily, "articulo_subfamilia_nombre", "") or "").strip() or subfamily_id
            self.subfamily_filter_clientes.addItem(label, subfamily_id)
        s_idx = self.subfamily_filter_clientes.findData(effective_subfamily_id)
        self.subfamily_filter_clientes.setCurrentIndex(s_idx if s_idx >= 0 else 0)
        self.subfamily_filter_clientes.blockSignals(False)
        if hasattr(self, "client_filter_clientes_btn"):
            self.client_filter_clientes_btn.setText(self._current_client_name_clientes())
            self.client_filter_clientes_btn.setToolTip(self._current_client_name_clientes())
        if hasattr(self, "client_filter_clientes_clear_btn"):
            self.client_filter_clientes_clear_btn.setEnabled(bool(self._current_client_id_clientes()))

    def _sync_aux_column_width_clientes(self, logical_index: int, _old_size: int, new_size: int) -> None:
        self.group_header_clientes.setColumnWidth(logical_index, new_size)
        self.totals_table_clientes.setColumnWidth(logical_index, new_size)

    def _set_group_item_clientes(self, column: int, text: str, color: str, span: int = 1) -> None:
        if span > 1:
            self.group_header_clientes.setSpan(0, column, 1, span)
        self.group_header_clientes.setCellWidget(0, column, self._make_band_label(text, color))

    def _fill_group_headers_clientes(self, year: int) -> None:
        self.group_header_clientes.clearSpans()
        self.group_header_clientes.clearContents()
        for col in range(12):
            self.group_header_clientes.removeCellWidget(0, col)
            label = QLabel("")
            label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
            if col in {0, 1}:
                label.setStyleSheet("background-color: transparent; border: none; padding: 0;")
            else:
                label.setStyleSheet("background-color: #F3F6FA; border: 1px solid #000000; border-radius: 0; padding: 0;")
            self.group_header_clientes.setCellWidget(0, col, label)
        self._set_group_item_clientes(2, str(year - 1), "#3E5064", 3)
        self._set_group_item_clientes(5, str(year), "#0F766E", 3)
        self._set_group_item_clientes(8, "Diferencias", "#111827", 4)

    def _fill_sales_clientes(self, rows: list[SalesComparisonRow], year: int) -> None:
        self._fill_group_headers_clientes(year)
        self.sales_table_clientes.setSortingEnabled(False)
        self.sales_table_clientes.setRowCount(len(rows))
        total_prev_kg = 0.0
        total_prev_sc = 0.0
        total_curr_kg = 0.0
        total_curr_sc = 0.0
        total_prev_sales = 0.0
        total_curr_sales = 0.0

        for idx, row in enumerate(rows):
            total_prev_kg += row.kg_prev
            total_curr_kg += row.kg_curr
            total_prev_sales += row.euros_prev
            total_curr_sales += row.euros_curr

            values = [
                row.codigo,
                row.nombre,
                (self._fmt_num(row.kg_prev), row.kg_prev),
                "",
                (self._fmt_money(row.euros_prev), row.euros_prev),
                (self._fmt_num(row.kg_curr), row.kg_curr),
                "",
                (self._fmt_money(row.euros_curr), row.euros_curr),
                (self._fmt_num(row.delta_kg), row.delta_kg),
                (self._fmt_pct(row.delta_kg_pct), row.delta_kg_pct),
                (self._fmt_money(row.delta_euros), row.delta_euros),
                (self._fmt_pct(row.delta_euros_pct), row.delta_euros_pct),
            ]
            for col, value in enumerate(values):
                if isinstance(value, tuple):
                    item = NumericTableWidgetItem(value[0], value[1])
                    item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                    item.setToolTip(value[0])
                    if col in {8, 9, 10, 11}:
                        if value[1] > 0:
                            item.setForeground(QColor("#067647"))
                        elif value[1] < 0:
                            item.setForeground(QColor("#B42318"))
                else:
                    item = QTableWidgetItem(str(value or ""))
                    item.setToolTip(str(value or ""))
                    if col == 0:
                        item.setData(Qt.ItemDataRole.UserRole, row.articulo_id)
                        item.setData(SALES_PRODUCT_ID_ROLE, row.articulo_id)
                    elif col == 1:
                        item.setData(Qt.ItemDataRole.UserRole, row.nombre)
                self.sales_table_clientes.setItem(idx, col, item)

        self.sales_table_clientes.setSortingEnabled(True)
        self._fill_totals_row_clientes(total_prev_kg, total_prev_sc, total_prev_sales, total_curr_kg, total_curr_sc, total_curr_sales)

    def _fill_totals_row_clientes(
        self,
        prev_kg: float,
        prev_sc: float,
        prev_sales: float,
        curr_kg: float,
        curr_sc: float,
        curr_sales: float,
    ) -> None:
        self.totals_table_clientes.clearSpans()
        self.totals_table_clientes.clearContents()
        for col in range(12):
            self.totals_table_clientes.removeCellWidget(0, col)

        prev_total_kg = prev_kg + prev_sc
        curr_total_kg = curr_kg + curr_sc
        delta_kg = curr_total_kg - prev_total_kg
        delta_sales = curr_sales - prev_sales
        delta_kg_pct = 0.0 if abs(prev_total_kg) <= 1e-9 else delta_kg / prev_total_kg * 100.0
        delta_sales_pct = 0.0 if abs(prev_sales) <= 1e-9 else delta_sales / prev_sales * 100.0
        self.totals_table_clientes.setSpan(0, 0, 1, 2)
        values = {
            2: (self._fmt_num(prev_kg), float(prev_kg or 0.0)),
            3: ("", 0.0),
            4: (self._fmt_money(prev_sales), float(prev_sales or 0.0)),
            5: (self._fmt_num(curr_kg), float(curr_kg or 0.0)),
            6: ("", 0.0),
            7: (self._fmt_money(curr_sales), float(curr_sales or 0.0)),
            8: (self._fmt_num(delta_kg), float(delta_kg or 0.0)),
            9: (self._fmt_pct(delta_kg_pct), float(delta_kg_pct or 0.0)),
            10: (self._fmt_money(delta_sales), float(delta_sales or 0.0)),
            11: (self._fmt_pct(delta_sales_pct), float(delta_sales_pct or 0.0)),
        }
        total_label = QLabel("TOTAL")
        total_label.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
        total_label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
        total_font = QFont()
        total_font.setBold(True)
        total_font.setPointSize(12)
        total_font.setFamilies(["Arial Narrow", "Bahnschrift Condensed", "Roboto Condensed", "Segoe UI", "Arial"])
        total_font.setStretch(QFont.Stretch.Condensed)
        total_label.setFont(total_font)
        total_label.setStyleSheet(
            "background-color: #FFFFFF; color: #111827; border: none; border-radius: 0; padding: 2px 6px;"
        )
        self.totals_table_clientes.setCellWidget(0, 0, total_label)
        self.totals_table_clientes.setCurrentCell(-1, -1)
        self.totals_table_clientes.clearSelection()
        self.totals_table_clientes.clearFocus()
        self.totals_table_clientes.viewport().clearFocus()

        for col, (value_text, numeric_value) in values.items():
            item = NumericTableWidgetItem(value_text, numeric_value)
            item.setBackground(QColor("#FFFFFF"))
            metric = float(numeric_value or 0.0)
            item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            item.setToolTip(value_text)
            if col in {8, 9, 10, 11}:
                if metric > 0:
                    item.setForeground(QColor("#067647"))
                elif metric < 0:
                    item.setForeground(QColor("#B42318"))
                else:
                    item.setForeground(QColor("#111827"))
            else:
                item.setForeground(QColor("#111827"))
            font = item.font()
            font.setBold(True)
            font.setPointSize(12)
            font.setFamilies(["Arial Narrow", "Bahnschrift Condensed", "Roboto Condensed", "Segoe UI", "Arial"])
            font.setStretch(QFont.Stretch.Condensed)
            item.setFont(font)
            self.totals_table_clientes.setItem(0, col, item)

    @staticmethod
    def _sales_product_reference_from_row(table: QTableWidget, row: int) -> tuple[str, str, str] | None:
        product_id_item = table.item(row, 0)
        product_name_item = table.item(row, 1)
        if product_id_item is None:
            return None
        product_id = str(product_id_item.data(SALES_PRODUCT_ID_ROLE) or "").strip()
        if not product_id:
            legacy_product_id = product_id_item.data(Qt.ItemDataRole.UserRole)
            if isinstance(legacy_product_id, str):
                product_id = legacy_product_id.strip()
        product_code = str(product_id_item.text() or "").strip()
        product_name = str(product_name_item.text() if product_name_item is not None else "").strip()
        if not product_id and not product_code:
            return None
        return product_id, product_code, product_name

    def _open_sales_product_consumers_context_menu(self, table: QTableWidget, year: int, pos) -> None:
        item = table.itemAt(pos)
        if item is None:
            return
        row = item.row()
        product_reference = self._sales_product_reference_from_row(table, row)
        if product_reference is None:
            return
        product_id, product_code, product_name = product_reference
        table.selectRow(row)

        menu = QMenu(self)
        action = menu.addAction("Ver clientes que compran este producto")
        incident_action = detail_action = None
        lines = []
        if table is getattr(self, "sales_table_igsa", None):
            lines = self._igsa_product_lines(product_id, product_code)
            menu.addSeparator()
            incident_action = menu.addAction(QIcon(str(ALERT_ICON_PATH)), "Ver incidencia")
            incident_action.setEnabled(any(line["incidencias"] for line in lines) or any(
                r["estado"] != "Coincide" and (r["articulo_id"] == product_id if product_id else r["codigo"] == product_code)
                for r in getattr(self, "_igsa_comparisons", [])))
            detail_action = menu.addAction(QIcon(str(FILE_TEXT_ICON_PATH)), "Detalle de ventas")
        selected = menu.exec(table.viewport().mapToGlobal(pos))
        if selected is None:
            return
        if selected == action:
            self._show_product_consumers_dialog(year, product_id, product_code, product_name)
        elif selected in (incident_action, detail_action):
            from app.ui.widgets.igsa_sale_details_dialog import IgsaSaleDetailsDialog

            from app.services.igsa_sale_details_service import IgsaSaleDetailsService
            dialog = IgsaSaleDetailsDialog(
                product_code, product_name, lines, self,
                incidents_only=selected == incident_action,
                service=IgsaSaleDetailsService(self.sales_summary_service._engine),
                comparisons=[r for r in getattr(self, "_igsa_comparisons", [])
                             if (r["articulo_id"] == product_id if product_id else r["codigo"] == product_code)],
            )
            if dialog.exec() == QDialog.DialogCode.Accepted:
                self.reload_igsa()

    def _show_igsa_correction_history(self):
        from app.services.igsa_sale_details_service import IgsaSaleDetailsService
        from app.ui.widgets.igsa_sale_details_dialog import show_correction_history
        show_correction_history(IgsaSaleDetailsService(self.sales_summary_service._engine), self)

    def _show_igsa_comparison(self):
        self.igsa_views.setCurrentIndex(1)
        self.igsa_comparison_view_btn.setChecked(True)
        self._fill_igsa_comparison_view()

    def _fill_igsa_comparison_view(self):
        rows = getattr(self, "_igsa_comparisons", [])
        message = getattr(self, "_igsa_comparison_error", "")
        if (getattr(self, "_igsa_rendered_rows", None) is rows
                and getattr(self, "_igsa_rendered_error", None) == message):
            return
        self._igsa_rendered_rows = rows
        self._igsa_rendered_error = message
        if not message:
            message = "IGSA / IREKS (cliente IGSA) · filtros actuales · diferencia IGSA − IREKS · tolerancia 0,001 kg."
            message += " Amarillo: documento · Naranja: comparación. Vuelve con «Ventas»."
            if not rows:
                message += " No hay datos para los filtros seleccionados."
        self.igsa_comparison_message.setText(message)
        table = self.igsa_comparison_table
        table.setUpdatesEnabled(False)
        table.blockSignals(True)
        try:
            grouped = {}
            for row in rows:
                key = (row["periodo"], row.get("articulo_id") or row["codigo"])
                grouped.setdefault(key, {})[row["dato"]] = row
            table.setRowCount(len(grouped))
            for i, concepts in enumerate(grouped.values()):
                reference = next(iter(concepts.values()))
                values = [reference["periodo"], reference["codigo"], reference["nombre"]]
                highlighted = set()
                states = []
                for concept, offset in (("Kg vendidos", 3), ("Kg sin cargo", 6)):
                    row = concepts.get(concept)
                    values.extend([row[key] if row else None for key in ("igsa", "ireks", "diferencia")])
                    state = row["estado"] if row else "Sin datos para comparar"
                    if state not in states:
                        states.append(state)
                    if state != "Coincide":
                        highlighted.update(range(offset, offset + 3))
                values.append(" · ".join(state for state in states if state != "Coincide") or "Coincide")
                for j, value in enumerate(values):
                    item = QTableWidgetItem("—" if value is None else self._fmt_num3(value) if isinstance(value, (int, float)) else str(value))
                    if isinstance(value, (int, float)):
                        item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                    if j in highlighted:
                        item.setData(COMPARISON_ROLE, True)
                        item.setForeground(QColor("#9A3412"))
                        item.setBackground(QBrush(QColor("#FFEDD5")))
                    table.setItem(i, j, item)
        finally:
            table.blockSignals(False)
            table.setUpdatesEnabled(True)


    def _igsa_product_lines(self, product_id: str, product_code: str) -> list[dict]:
        return [line for line in getattr(self, "_igsa_detail_rows", [])
                if (line["articulo_id"] == product_id if product_id
                    else str(line["codigo"]) == product_code)]

    def _show_product_consumers_dialog(
        self,
        year: int,
        articulo_id: str,
        articulo_codigo: str,
        articulo_nombre: str,
    ) -> None:
        rows = self.sales_summary_service.listar_clientes_consumidores_producto(
            year,
            articulo_id,
            articulo_codigo,
            articulo_nombre,
        )
        from app.ui.widgets.product_consumers_dialog import ProductConsumersDialog

        dialog = ProductConsumersDialog(
            year, articulo_codigo or articulo_id, articulo_nombre, rows, self
        )
        dialog.exec()

    def _apply_column_widths_clientes(self) -> None:
        widths = {
            0: 84,
            2: 95,
            3: 78,
            4: 118,
            5: 95,
            6: 78,
            7: 118,
            8: 95,
            9: 88,
            10: 118,
            11: 84,
        }
        for col, width in widths.items():
            self.sales_table_clientes.setColumnWidth(col, width)
            if col in {0, 1}:
                self.group_header_clientes.setColumnWidth(col, self.sales_table_clientes.columnWidth(col))
            else:
                self.group_header_clientes.setColumnWidth(col, width)
            self.totals_table_clientes.setColumnWidth(col, width)
        self.group_header_clientes.setColumnWidth(0, self.sales_table_clientes.columnWidth(0))
        self.group_header_clientes.setColumnWidth(1, self.sales_table_clientes.columnWidth(1))
        self.totals_table_clientes.setColumnWidth(0, self.sales_table_clientes.columnWidth(0))
        self.totals_table_clientes.setColumnWidth(1, self.sales_table_clientes.columnWidth(1))

    def _apply_column_widths(self) -> None:
        widths = {
            0: 84,
            2: 95,
            3: 78,
            4: 118,
            5: 95,
            6: 78,
            7: 118,
            8: 95,
            9: 88,
            10: 118,
            11: 84,
        }
        for col, width in widths.items():
            self.sales_table.setColumnWidth(col, width)
            if col in {0, 1}:
                self.group_header.setColumnWidth(col, self.sales_table.columnWidth(col))
            else:
                self.group_header.setColumnWidth(col, width)
            self.totals_table.setColumnWidth(col, width)
        self.group_header.setColumnWidth(0, self.sales_table.columnWidth(0))
        self.group_header.setColumnWidth(1, self.sales_table.columnWidth(1))
        self.totals_table.setColumnWidth(0, self.sales_table.columnWidth(0))
        self.totals_table.setColumnWidth(1, self.sales_table.columnWidth(1))
        self._sync_chart_actions_width()
        QTimer.singleShot(0, self._sync_chart_actions_width)

    def _sync_aux_column_width(self, logical_index: int, _old_size: int, new_size: int) -> None:
        if not hasattr(self, "group_header") or not hasattr(self, "totals_table"):
            return
        self.group_header.setColumnWidth(logical_index, new_size)
        self.totals_table.setColumnWidth(logical_index, new_size)
        if logical_index in {0, 1}:
            self._sync_chart_actions_width()

    def _sync_chart_actions_width(self) -> None:
        if not hasattr(self, "chart_actions_widget") or not hasattr(self, "sales_table"):
            return
        left_width = self.sales_table.columnWidth(0) + self.sales_table.columnWidth(1)
        widget_width = self.chart_actions_widget.sizeHint().width()
        left_width = max(left_width, widget_width)
        self.chart_actions_widget.setFixedWidth(left_width)
        self.chart_actions_widget.updateGeometry()

    def resizeEvent(self, event) -> None:  # type: ignore[override]
        super().resizeEvent(event)
        self._sync_chart_actions_width()
        QTimer.singleShot(0, self._sync_chart_actions_width)

    def _make_band_label(
        self,
        text: str,
        color: str,
        align: Qt.AlignmentFlag = Qt.AlignmentFlag.AlignCenter,
        bold: bool = True,
        border_color: str = "#000000",
    ) -> QLabel:
        label = QLabel(text)
        label.setAlignment(align)
        label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
        font = QFont()
        font.setBold(bold)
        label.setFont(font)
        label.setStyleSheet(
            f"background-color: {color}; color: #FFFFFF; border: 1px solid {border_color}; border-radius: 0; padding: 0;"
        )
        return label

    def _set_group_item(self, column: int, text: str, color: str, span: int = 1) -> None:
        if span > 1:
            self.group_header.setSpan(0, column, 1, span)
        self.group_header.setCellWidget(0, column, self._make_band_label(text, color))

    def _fill_group_headers(self, year: int) -> None:
        self.group_header.clearSpans()
        self.group_header.clearContents()
        for col in range(12):
            self.group_header.removeCellWidget(0, col)
            label = QLabel("")
            label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
            if col in {0, 1}:
                label.setStyleSheet("background-color: transparent; border: none; padding: 0;")
            else:
                label.setStyleSheet("background-color: #F3F6FA; border: 1px solid #000000; border-radius: 0; padding: 0;")
            self.group_header.setCellWidget(0, col, label)
        self._set_group_item(2, str(year - 1), "#3E5064", 3)
        self._set_group_item(5, str(year), "#0F766E", 3)
        self._set_group_item(8, "Diferencias", "#111827", 4)

    def _fill_sales(self, rows: list[SalesComparisonRow], year: int) -> None:
        self._fill_group_headers(year)
        self.sales_table.setSortingEnabled(False)
        self.sales_table.setRowCount(len(rows))
        total_prev_kg = 0.0
        total_prev_sc = 0.0
        total_curr_kg = 0.0
        total_curr_sc = 0.0
        total_prev_sales = 0.0
        total_curr_sales = 0.0

        for idx, row in enumerate(rows):
            total_prev_kg += row.kilos_prev
            total_prev_sc += row.sc_prev
            total_curr_kg += row.kilos_curr
            total_curr_sc += row.sc_curr
            total_prev_sales += row.ventas_prev
            total_curr_sales += row.ventas_curr

            values = [
                row.codigo,
                row.nombre,
                (self._fmt_num(row.kilos_prev), row.kilos_prev),
                (self._fmt_num(row.sc_prev), row.sc_prev),
                (self._fmt_money(row.ventas_prev), row.ventas_prev),
                (self._fmt_num(row.kilos_curr), row.kilos_curr),
                (self._fmt_num(row.sc_curr), row.sc_curr),
                (self._fmt_money(row.ventas_curr), row.ventas_curr),
                (self._fmt_num(row.delta_kg), row.delta_kg),
                (self._fmt_pct(row.delta_kg_pct), row.delta_kg_pct),
                (self._fmt_money(row.delta_ventas), row.delta_ventas),
                (self._fmt_pct(row.delta_ventas_pct), row.delta_ventas_pct),
            ]
            for col, value in enumerate(values):
                if isinstance(value, tuple):
                    item = NumericTableWidgetItem(value[0], value[1])
                    item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                    item.setToolTip(value[0])
                    if col in {8, 9, 10, 11}:
                        if value[1] > 0:
                            item.setForeground(QColor("#067647"))
                        elif value[1] < 0:
                            item.setForeground(QColor("#B42318"))
                else:
                    item = QTableWidgetItem(str(value or ""))
                    item.setToolTip(str(value or ""))
                    if col == 0:
                        item.setData(Qt.ItemDataRole.UserRole, row.articulo_id)
                        item.setData(SALES_PRODUCT_ID_ROLE, row.articulo_id)
                    elif col == 1:
                        item.setData(Qt.ItemDataRole.UserRole, row.nombre)
                self.sales_table.setItem(idx, col, item)

        self.sales_table.setSortingEnabled(True)
        self._fill_totals_row(total_prev_kg, total_prev_sc, total_prev_sales, total_curr_kg, total_curr_sc, total_curr_sales)
        self._update_sales_chart_button_state()

    def _fill_totals_row(
        self,
        prev_kg: float,
        prev_sc: float,
        prev_sales: float,
        curr_kg: float,
        curr_sc: float,
        curr_sales: float,
    ) -> None:
        self.totals_table.clearSpans()
        self.totals_table.clearContents()
        for col in range(12):
            self.totals_table.removeCellWidget(0, col)

        prev_total_kg = prev_kg + prev_sc
        curr_total_kg = curr_kg + curr_sc
        delta_kg = curr_total_kg - prev_total_kg
        delta_sales = curr_sales - prev_sales
        delta_kg_pct = 0.0 if abs(prev_total_kg) <= 1e-9 else delta_kg / prev_total_kg * 100.0
        delta_sales_pct = 0.0 if abs(prev_sales) <= 1e-9 else delta_sales / prev_sales * 100.0
        self.totals_table.setSpan(0, 0, 1, 2)
        self.totals_table.setCellWidget(
            0,
            0,
            self._make_band_label(
                "TOTAL",
                "#FFFFFF",
                Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter,
                True,
                "#C9D1DC",
            ),
        )
        values = {
            2: (self._fmt_num(prev_kg), float(prev_kg or 0.0)),
            3: (self._fmt_num(prev_sc), float(prev_sc or 0.0)),
            4: (self._fmt_money(prev_sales), float(prev_sales or 0.0)),
            5: (self._fmt_num(curr_kg), float(curr_kg or 0.0)),
            6: (self._fmt_num(curr_sc), float(curr_sc or 0.0)),
            7: (self._fmt_money(curr_sales), float(curr_sales or 0.0)),
            8: (self._fmt_num(delta_kg), float(delta_kg or 0.0)),
            9: (self._fmt_pct(delta_kg_pct), float(delta_kg_pct or 0.0)),
            10: (self._fmt_money(delta_sales), float(delta_sales or 0.0)),
            11: (self._fmt_pct(delta_sales_pct), float(delta_sales_pct or 0.0)),
        }
        total_label = QLabel("TOTAL")
        total_label.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
        total_label.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
        total_font = QFont()
        total_font.setBold(True)
        total_font.setPointSize(12)
        total_font.setFamilies(["Arial Narrow", "Bahnschrift Condensed", "Roboto Condensed", "Segoe UI", "Arial"])
        total_font.setStretch(QFont.Stretch.Condensed)
        total_label.setFont(total_font)
        total_label.setStyleSheet(
            "background-color: #FFFFFF; color: #111827; border: none; border-radius: 0; padding: 2px 6px;"
        )
        self.totals_table.setCellWidget(0, 0, total_label)
        self.totals_table.setCurrentCell(-1, -1)
        self.totals_table.clearSelection()
        self.totals_table.clearFocus()
        self.totals_table.viewport().clearFocus()

        for col, (value_text, numeric_value) in values.items():
            item = QTableWidgetItem(value_text)
            item.setBackground(QColor("#FFFFFF"))
            metric = float(numeric_value or 0.0)
            if col in {8, 9, 10, 11}:
                if metric > 0:
                    item.setForeground(QColor("#067647"))
                elif metric < 0:
                    item.setForeground(QColor("#B42318"))
                else:
                    item.setForeground(QColor("#111827"))
            else:
                item.setForeground(QColor("#111827"))
            item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            item.setToolTip(value_text)
            font = item.font()
            font.setBold(True)
            font.setPointSize(12)
            font.setFamilies(["Arial Narrow", "Bahnschrift Condensed", "Roboto Condensed", "Segoe UI", "Arial"])
            font.setStretch(QFont.Stretch.Condensed)
            item.setFont(font)
            self.totals_table.setItem(0, col, item)
        self._update_sales_chart_button_state()

    def _selected_sales_row(self) -> tuple[str, str, str] | None:
        row_idx = self.sales_table.currentRow()
        if row_idx < 0:
            return None
        code_item = self.sales_table.item(row_idx, 0)
        name_item = self.sales_table.item(row_idx, 1)
        if code_item is None:
            return None
        articulo_id = str(code_item.data(Qt.ItemDataRole.UserRole) or "").strip()
        if not articulo_id:
            return None
        codigo = str(code_item.text() or "").strip()
        nombre = str((name_item.text() if name_item is not None else "") or "").strip()
        return articulo_id, codigo, nombre

    def _update_sales_chart_button_state(self) -> None:
        has_year = self._current_year() > 0
        self.sales_chart_btn.setEnabled(self._selected_sales_row() is not None and has_year)
        self.sales_total_chart_btn.setEnabled(has_year)
        self.sales_analysis_btn.setEnabled(has_year)

    def _open_selected_monthly_sales_dialog(self) -> None:
        row = self._selected_sales_row()
        year = self._current_year()
        if row is None or year <= 0:
            return
        articulo_id, codigo, nombre = row
        points = self.sales_summary_service.listar_ventas_mensuales_ireks_comparativa(
            year=year,
            articulo_id=articulo_id,
            cliente_id=self._current_client_id(),
        )
        client_name = self._current_client_name()
        subtitle_parts = [part for part in [codigo, nombre, f"{year - 1} vs {year}"] if part]
        dialog = MonthlySalesDialog(
            title=f"Ventas mensuales {year - 1} / {year} | {client_name}",
            subtitle=" | ".join(subtitle_parts),
            points=points,
            parent=self,
        )
        dialog.exec()

    def _open_total_monthly_sales_dialog(self) -> None:
        year = self._current_year()
        if year <= 0:
            return
        points = self.sales_summary_service.listar_ventas_mensuales_ireks_totales_comparativa(
            year=year,
            cliente_id=self._current_client_id(),
        )
        client_name = self._current_client_name()
        dialog = MonthlySalesDialog(
            title=f"Ventas totales mensuales {year - 1} / {year} | {client_name}",
            subtitle=f"Todos los productos | {year - 1} vs {year}",
            points=points,
            parent=self,
        )
        dialog.exec()

    def _open_sales_analysis_dialog(self) -> None:
        year = self._current_year()
        if year <= 0:
            return
        client_name = self._current_client_name() or "Todos los clientes"
        dialog = SalesAnalysisDialog(
            title=f"Análisis de ventas {year} | {client_name}",
            defaults=self._build_sales_analysis_defaults(),
            sales_service=self.sales_summary_service,
            parent=self,
        )
        dialog.exec()

    def _build_sales_analysis_defaults(self) -> dict[str, object]:
        selected = self._selected_sales_row()
        client_id = self._current_client_id()
        client_name = self._current_client_name()
        product_text = self._current_product_text()
        manufacturer_id = self._current_manufacturer_id()
        family_id = self._current_family_id()
        subfamily_id = self._current_subfamily_id()
        defaults: dict[str, object] = {
            "year": self._current_year(),
            "month": self._current_month(),
            "acumulado": bool(getattr(self, "acumulado_check", None) and self.acumulado_check.isChecked()),
            "cliente_id": client_id,
            "cliente_texto": client_name if client_id else "",
            "articulo_id": selected[0] if selected is not None else "",
            "producto_texto": product_text,
            "fabricante_id": manufacturer_id,
            "familia_id": family_id,
            "subfamilia_id": subfamily_id,
            "limit": 200,
        }
        if client_name == "Todos los clientes":
            defaults["cliente_texto"] = ""
        if not product_text:
            defaults["producto_texto"] = ""
        return defaults

    def _fmt_num(self, value) -> str:
        number = float(value or 0.0)
        return f"{number:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")

    def _fmt_num3(self, value) -> str:
        number = float(value or 0.0)
        return f"{number:,.3f}".replace(",", "X").replace(".", ",").replace("X", ".")

    def _fmt_money(self, value) -> str:
        return f"{self._fmt_num(value)} €"

    def _fmt_pct(self, value) -> str:
        return f"{self._fmt_num(value)} %"

    def _fmt_signed_num(self, value) -> str:
        number = float(value or 0.0)
        sign = "+" if number > 0 else ""
        return f"{sign}{self._fmt_num(number)}"

    def _fmt_signed_money(self, value) -> str:
        return f"{self._fmt_signed_num(value)} €"


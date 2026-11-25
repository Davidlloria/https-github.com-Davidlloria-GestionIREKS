"""Preview the fixed IGSA receipt reversal, or apply a reviewed fingerprint."""
import argparse
import json
from pathlib import Path
import sqlite3
import sys

from sqlmodel import create_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.warehouse_receipt_reversal_service import WarehouseReceiptReversalService


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="Ruta a la base SQLite existente")
    parser.add_argument("--apply", metavar="HUELLA", help="Aplica exclusivamente la vista previa con esta huella")
    args = parser.parse_args()
    mode = "rw" if args.apply is not None else "ro"

    def connect():
        connection = sqlite3.connect(args.database.resolve().as_uri() + f"?mode={mode}", uri=True)
        connection.execute("PRAGMA foreign_keys=ON")
        return connection

    engine = create_engine("sqlite://", creator=connect)
    service = WarehouseReceiptReversalService(engine)
    try:
        result = {"movimientos_revertidos": service.apply(args.apply)} if args.apply is not None else service.preview()
        print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
    except (ValueError, sqlite3.Error) as exc:
        parser.exit(1, f"{exc}\n")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()

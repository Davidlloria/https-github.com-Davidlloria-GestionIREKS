from sqlmodel import Session, select

from app.models import Cliente, Distribuidor


def warehouse_filter_ids(session: Session, almacen_id: str) -> set[str]:
    """Resolve the customer and distributor IDs used for one warehouse."""
    warehouse_ids = {almacen_id}
    client = session.get(Cliente, almacen_id)
    if client is None or str(client.cliente_tipo or "").strip().casefold() != "distribuidor":
        return warehouse_ids
    linked_id = str(client.distribuidor_id or "").strip()
    if linked_id:
        warehouse_ids.add(linked_id)
        return warehouse_ids

    # Legacy distributor clients may not have an explicit link. Only accept
    # one exact, non-empty name match; never guess from a partial name.
    names = {
        str(value or "").strip().casefold()
        for value in (client.cliente_nombre_comercial, client.cliente_nombre_fiscal)
        if str(value or "").strip()
    }
    matches = {
        distributor.distribuidor_id
        for distributor in session.exec(select(Distribuidor))
        if names.intersection(
            str(value or "").strip().casefold()
            for value in (distributor.distribuidor_nombre_comercial, distributor.distribuidor_razon_social)
            if str(value or "").strip()
        )
    }
    if len(matches) == 1:
        warehouse_ids.update(matches)
    return warehouse_ids


def warehouse_write_id(session: Session, almacen_id: str) -> str:
    """Prefer the linked distributor for newly recorded warehouse movements."""
    aliases = warehouse_filter_ids(session, almacen_id)
    return next(iter(aliases - {almacen_id}), almacen_id)

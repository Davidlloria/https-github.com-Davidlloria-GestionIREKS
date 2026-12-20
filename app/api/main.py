from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routers import (
    access,
    agenda,
    contacts,
    courses,
    customers,
    dashboard,
    distributors,
    ingredients,
    orders,
    recipes,
    sales,
    settings,
    technicians,
    users,
    warehouse,
    work,
)


def create_app() -> FastAPI:
    api = FastAPI(title="Gestion IREKS API", version="0.1.0")
    api.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:8000"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    api.include_router(agenda.router, dependencies=[Depends(access.authorize)])
    api.include_router(customers.router, dependencies=[Depends(access.authorize)])
    api.include_router(dashboard.router, dependencies=[Depends(access.authorize)])
    api.include_router(contacts.router, dependencies=[Depends(access.authorize)])
    api.include_router(courses.router, dependencies=[Depends(access.authorize)])
    api.include_router(ingredients.router, dependencies=[Depends(access.authorize)])
    api.include_router(distributors.router, dependencies=[Depends(access.authorize)])
    api.include_router(orders.router, dependencies=[Depends(access.authorize)])
    api.include_router(recipes.router, dependencies=[Depends(access.authorize)])
    api.include_router(sales.router, dependencies=[Depends(access.authorize)])
    api.include_router(settings.router, dependencies=[Depends(access.authorize)])
    api.include_router(technicians.router, dependencies=[Depends(access.authorize)])
    api.include_router(users.router, dependencies=[Depends(access.authorize)])
    api.include_router(warehouse.router, dependencies=[Depends(access.authorize)])
    api.include_router(work.router, dependencies=[Depends(access.authorize)])

    api.include_router(access.router)

    @api.get("/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return api


app = create_app()

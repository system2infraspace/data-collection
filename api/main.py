from __future__ import annotations

import asyncio
import hmac
import logging
import os
import re
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from starlette.middleware.sessions import SessionMiddleware
from supabase import Client, create_client

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")
UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", "api/private_uploads"))
if not UPLOAD_DIR.is_absolute():
    UPLOAD_DIR = ROOT_DIR / UPLOAD_DIR

MAX_UPLOAD_BYTES = 2 * 1024 * 1024
IS_VERCEL = os.getenv("VERCEL") == "1"
SESSION_SECRET = os.getenv("SESSION_SECRET")
if IS_VERCEL and not SESSION_SECRET:
    raise RuntimeError("Set SESSION_SECRET in the Vercel project environment variables.")
if not SESSION_SECRET:
    SESSION_SECRET = "local-development-secret-change-me"

ALLOWED_FILE_SIGNATURES = {
    b"\x89PNG\r\n\x1a\n": "png",
    b"\xff\xd8\xff": "jpg",
    b"%PDF-": "pdf",
}
PROJECTS = (
    "Riverfront Residency",
    "Northgate Commercial Tower",
    "Sunrise Industrial Park",
    "Greenfield Phase II",
)

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("fieldwork.api")

app = FastAPI(title="Fieldwork Staff API")
app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    session_cookie="fieldwork_session",
    max_age=60 * 60 * 8,
    same_site="lax",
    https_only=os.getenv("COOKIE_SECURE", "true" if IS_VERCEL else "false").lower() == "true",
)


class LoginRequest(BaseModel):
    email: str
    password: str


@lru_cache(maxsize=1)
def cached_supabase_client(url: str, key: str) -> Client:
    return create_client(url, key)


def supabase_client() -> Client:
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SECRET_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        raise HTTPException(
            status_code=503,
            detail="Set SUPABASE_URL and SUPABASE_SECRET_KEY in the API environment.",
        )
    try:
        return cached_supabase_client(url.rstrip("/"), key)
    except Exception as error:
        logger.exception("Could not initialize the Supabase client")
        raise HTTPException(status_code=503, detail="Could not initialize the Supabase client.") from error


def execute_supabase(operation: str, action: Any) -> Any:
    try:
        return action()
    except Exception as error:
        logger.exception("Supabase operation failed: %s", operation)
        raise HTTPException(
            status_code=503,
            detail=f"Could not {operation}. Check the Supabase settings and table access.",
        ) from error


def supabase_storage_configured() -> bool:
    configured = bool(
        os.getenv("SUPABASE_URL")
        and (os.getenv("SUPABASE_SECRET_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY"))
        and os.getenv("SUPABASE_BUCKET", "staff-documents")
    )
    if IS_VERCEL and not configured:
        raise HTTPException(
            status_code=503,
            detail="Set SUPABASE_URL, SUPABASE_SECRET_KEY, and SUPABASE_BUCKET in Vercel.",
        )
    return configured


def fetch_projects() -> list[str]:
    result = execute_supabase(
        "fetch projects",
        lambda: supabase_client().table("projects").select("name").order("name").execute(),
    )
    return [row["name"] for row in result.data or []]


def fetch_records() -> list[dict[str, Any]]:
    result = execute_supabase(
        "fetch staff records",
        lambda: supabase_client().table("staff_records").select("*").order("id", desc=True).execute(),
    )
    return [map_record(row) for row in result.data or []]


def insert_staff_record(values: dict[str, Any]) -> dict[str, Any]:
    result = execute_supabase(
        "add the staff record",
        lambda: supabase_client().table("staff_records").insert(values).execute(),
    )
    if not result.data:
        raise HTTPException(status_code=502, detail="Supabase did not return the saved staff record.")
    return result.data[0]


def update_staff_record(record_id: int, values: dict[str, Any]) -> dict[str, Any]:
    result = execute_supabase(
        "update the staff record",
        lambda: supabase_client()
        .table("staff_records")
        .update(values)
        .eq("id", record_id)
        .execute(),
    )
    if not result.data:
        raise HTTPException(status_code=404, detail="This staff record could not be found.")
    return result.data[0]


def delete_staff_record(record_id: int) -> None:
    execute_supabase(
        "delete the staff record",
        lambda: supabase_client().table("staff_records").delete().eq("id", record_id).execute(),
    )


def upload_to_supabase(path: str, data: bytes, mime_type: str) -> None:
    supabase_client().storage.from_(os.getenv("SUPABASE_BUCKET", "staff-documents")).upload(
        path,
        data,
        file_options={"content-type": mime_type, "upsert": "false"},
    )


def download_from_supabase(path: str) -> bytes:
    return supabase_client().storage.from_(os.getenv("SUPABASE_BUCKET", "staff-documents")).download(path)


def delete_from_supabase(path: str) -> None:
    supabase_client().storage.from_(os.getenv("SUPABASE_BUCKET", "staff-documents")).remove([path])


def require_admin(request: Request) -> None:
    if not request.session.get("is_admin"):
        raise HTTPException(status_code=401, detail="Admin sign-in is required.")


def normalized_record(
    labour_name: str,
    mobile: str,
    emergency_contact: str,
    subcontractor: str,
    project: str,
    city: str,
    remarks: str,
) -> dict[str, str]:
    values = {
        "labourName": labour_name.strip(),
        "mobile": mobile.strip(),
        "emergencyContact": emergency_contact.strip(),
        "subcontractor": subcontractor.strip(),
        "project": project.strip(),
        "city": city.strip(),
        "remarks": remarks.strip(),
    }
    if not values["labourName"] or not values["mobile"]:
        raise HTTPException(status_code=422, detail="Labour name and mobile number are required.")
    if not re.fullmatch(r"[0-9]{10}", values["mobile"]):
        raise HTTPException(status_code=422, detail="Mobile number must contain exactly 10 digits.")
    if values["emergencyContact"] and not re.fullmatch(r"[0-9]{10}", values["emergencyContact"]):
        raise HTTPException(status_code=422, detail="Emergency contact must contain exactly 10 digits.")

    limits = {
        "labourName": 120,
        "emergencyContact": 10,
        "subcontractor": 120,
        "project": 150,
        "city": 100,
        "remarks": 500,
    }
    if any(len(values[field]) > limit for field, limit in limits.items()):
        raise HTTPException(status_code=422, detail="One or more fields exceed the allowed length.")
    return values


async def store_upload(upload: UploadFile | None) -> dict[str, str] | None:
    if upload is None or not upload.filename:
        return None

    data = await upload.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Each document must be 2 MB or smaller.")

    extension = next(
        (ext for signature, ext in ALLOWED_FILE_SIGNATURES.items() if data.startswith(signature)),
        None,
    )
    if extension is None:
        raise HTTPException(status_code=415, detail="Only valid PNG, JPG, JPEG, and PDF documents are accepted.")

    mime_types = {"png": "image/png", "jpg": "image/jpeg", "pdf": "application/pdf"}
    original_name = upload.filename.replace("\\", "/").rsplit("/", 1)[-1][:255]
    if supabase_storage_configured():
        pathname = f"staff/{uuid.uuid4().hex}.{extension}"
        try:
            await asyncio.to_thread(upload_to_supabase, pathname, data, mime_types[extension])
        except Exception as error:
            logger.exception("Could not upload document to Supabase Storage")
            raise HTTPException(status_code=502, detail="Could not store the document in Supabase Storage.") from error
        return {"path": pathname, "name": original_name}

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    saved_name = f"{uuid.uuid4().hex}.{extension}"
    file_path = UPLOAD_DIR / saved_name
    file_path.write_bytes(data)
    return {"path": saved_name, "name": original_name}


def remove_upload(file_name: str | None) -> None:
    if not file_name:
        return
    if re.fullmatch(r"staff/[0-9a-f]{32}\.(?:png|jpg|pdf)", file_name):
        try:
            delete_from_supabase(file_name)
        except Exception:
            logger.exception("Could not delete Supabase Storage document %s", file_name)
            raise
        return
    if Path(file_name).name != file_name:
        return
    path = UPLOAD_DIR / file_name
    if path.is_file():
        path.unlink()


def save_project(project: str) -> None:
    if project:
        execute_supabase(
            "save the project name",
            lambda: supabase_client()
            .table("projects")
            .upsert({"name": project}, on_conflict="name", ignore_duplicates=True)
            .execute(),
        )


def map_record(row: dict[str, Any]) -> dict[str, Any]:
    record_id = int(row["id"])

    def document(kind: str) -> dict[str, str] | None:
        stored_path = row.get(f"{kind}_path")
        if not stored_path:
            return None
        return {
            "name": row.get(f"{kind}_name") or Path(stored_path).name,
            "url": f"/api/records/{record_id}/documents/{kind}",
        }

    return {
        "srNo": record_id,
        "labourName": row["labour_name"],
        "mobile": row["mobile"],
        "aadhaar": document("aadhaar"),
        "emergencyContact": row.get("emergency_contact") or "",
        "induction": document("induction"),
        "subcontractor": row.get("subcontractor_name") or "",
        "project": row.get("project_name") or "",
        "city": row.get("city") or "",
        "remarks": row.get("remarks") or "",
        "createdAt": row.get("created_at"),
    }


def record_by_id(record_id: int) -> dict[str, Any]:
    result = execute_supabase(
        "fetch the staff record",
        lambda: supabase_client()
        .table("staff_records")
        .select("*")
        .eq("id", record_id)
        .limit(1)
        .execute(),
    )
    if not result.data:
        raise HTTPException(status_code=404, detail="This staff record could not be found.")
    return result.data[0]


def create_record_values(
    labour_name: str,
    mobile: str,
    emergency_contact: str = "",
    subcontractor: str = "",
    project: str = "",
    city: str = "",
    remarks: str = "",
) -> dict[str, str]:
    return normalized_record(labour_name, mobile, emergency_contact, subcontractor, project, city, remarks)


async def write_record(
    record: dict[str, str],
    aadhaar_upload: UploadFile | None,
    induction_upload: UploadFile | None,
    record_id: int | None = None,
) -> dict[str, Any]:
    new_files: list[str] = []
    try:
        current: dict[str, Any] | None = None
        if record_id is not None:
            current = await asyncio.to_thread(record_by_id, record_id)

        aadhaar = await store_upload(aadhaar_upload)
        if aadhaar:
            new_files.append(aadhaar["path"])
        induction = await store_upload(induction_upload)
        if induction:
            new_files.append(induction["path"])

        await asyncio.to_thread(save_project, record["project"])
        values = {
            "labour_name": record["labourName"],
            "mobile": record["mobile"],
            "aadhaar_path": aadhaar["path"] if aadhaar else (current or {}).get("aadhaar_path"),
            "aadhaar_name": aadhaar["name"] if aadhaar else (current or {}).get("aadhaar_name"),
            "emergency_contact": record["emergencyContact"],
            "induction_path": induction["path"] if induction else (current or {}).get("induction_path"),
            "induction_name": induction["name"] if induction else (current or {}).get("induction_name"),
            "subcontractor_name": record["subcontractor"],
            "project_name": record["project"],
            "city": record["city"],
            "remarks": record["remarks"],
        }
        if current is None:
            saved = await asyncio.to_thread(insert_staff_record, values)
        else:
            saved = await asyncio.to_thread(update_staff_record, int(record_id), values)
    except Exception:
        for file_name in new_files:
            try:
                await asyncio.to_thread(remove_upload, file_name)
            except Exception:
                logger.exception("Could not clean up uploaded document %s", file_name)
        logger.exception("Could not save staff record")
        raise

    if current:
        for new_upload, old_path in (
            (aadhaar, current["aadhaar_path"]),
            (induction, current["induction_path"]),
        ):
            if new_upload:
                try:
                    await asyncio.to_thread(remove_upload, old_path)
                except Exception:
                    logger.exception("Updated document but could not remove old document %s", old_path)
    return map_record(saved)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/auth")
def auth_status(request: Request) -> dict[str, bool]:
    return {"authenticated": bool(request.session.get("is_admin"))}


@app.post("/api/auth")
def login(payload: LoginRequest, request: Request) -> dict[str, bool]:
    admin_email = os.getenv("ADMIN_EMAIL", "admin@fieldwork.in").strip().lower()
    admin_password = os.getenv("ADMIN_PASSWORD")
    if IS_VERCEL and not admin_password:
        raise HTTPException(status_code=503, detail="Set ADMIN_PASSWORD in the Vercel project environment variables.")
    if not admin_password:
        admin_password = "admin123"
    if not hmac.compare_digest(payload.email.strip().lower(), admin_email) or not hmac.compare_digest(
        payload.password, admin_password
    ):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    request.session.clear()
    request.session["is_admin"] = True
    return {"authenticated": True}


@app.post("/api/auth/logout")
def logout(request: Request) -> dict[str, bool]:
    request.session.clear()
    return {"authenticated": False}


@app.get("/api/projects")
def get_projects() -> list[str]:
    return fetch_projects()


@app.get("/api/records")
def get_records(request: Request) -> list[dict[str, Any]]:
    require_admin(request)
    return fetch_records()


@app.post("/api/records", status_code=201)
async def add_record(
    labourName: Annotated[str, Form()],
    mobile: Annotated[str, Form()],
    emergencyContact: Annotated[str, Form()] = "",
    subcontractor: Annotated[str, Form()] = "",
    project: Annotated[str, Form()] = "",
    city: Annotated[str, Form()] = "",
    remarks: Annotated[str, Form()] = "",
    aadhaar: Annotated[UploadFile | None, File()] = None,
    induction: Annotated[UploadFile | None, File()] = None,
) -> dict[str, Any]:
    record = create_record_values(labourName, mobile, emergencyContact, subcontractor, project, city, remarks)
    return await write_record(record, aadhaar, induction)


@app.post("/api/records/{record_id}")
@app.put("/api/records/{record_id}")
async def edit_record(
    record_id: int,
    request: Request,
    labourName: Annotated[str, Form()],
    mobile: Annotated[str, Form()],
    emergencyContact: Annotated[str, Form()] = "",
    subcontractor: Annotated[str, Form()] = "",
    project: Annotated[str, Form()] = "",
    city: Annotated[str, Form()] = "",
    remarks: Annotated[str, Form()] = "",
    aadhaar: Annotated[UploadFile | None, File()] = None,
    induction: Annotated[UploadFile | None, File()] = None,
) -> dict[str, Any]:
    require_admin(request)
    if record_id < 1:
        raise HTTPException(status_code=400, detail="Invalid staff record ID.")
    record = create_record_values(labourName, mobile, emergencyContact, subcontractor, project, city, remarks)
    return await write_record(record, aadhaar, induction, record_id)


@app.delete("/api/records/{record_id}")
async def delete_record(record_id: int, request: Request) -> dict[str, bool]:
    require_admin(request)
    if record_id < 1:
        raise HTTPException(status_code=400, detail="Invalid staff record ID.")

    current = await asyncio.to_thread(record_by_id, record_id)
    try:
        await asyncio.to_thread(remove_upload, current.get("aadhaar_path"))
        await asyncio.to_thread(remove_upload, current.get("induction_path"))
    except Exception as error:
        logger.exception("Could not remove documents for staff record %s; retaining the record", record_id)
        raise HTTPException(
            status_code=503,
            detail="Could not remove the associated documents. Close any open preview and retry; the record was retained.",
        ) from error
    await asyncio.to_thread(delete_staff_record, record_id)
    return {"deleted": True}


@app.get("/api/records/{record_id}/documents/{kind}")
async def get_document(record_id: int, kind: str, request: Request) -> Response:
    require_admin(request)
    if kind not in {"aadhaar", "induction"}:
        raise HTTPException(status_code=404, detail="Document not found.")

    current = await asyncio.to_thread(record_by_id, record_id)

    stored_name = current.get(f"{kind}_path")
    if not stored_name:
        raise HTTPException(status_code=404, detail="Document not found.")

    suffix = Path(stored_name).suffix.lower()
    media_types = {".png": "image/png", ".jpg": "image/jpeg", ".pdf": "application/pdf"}
    media_type = media_types.get(suffix)
    if media_type is None:
        raise HTTPException(status_code=415, detail="Unsupported stored document type.")
    display_name = current.get(f"{kind}_name") or Path(stored_name).name
    headers = {
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(display_name)}",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }
    if re.fullmatch(r"staff/[0-9a-f]{32}\.(?:png|jpg|pdf)", stored_name):
        if not supabase_storage_configured():
            raise HTTPException(status_code=503, detail="Supabase Storage is not configured.")
        try:
            data = await asyncio.to_thread(download_from_supabase, stored_name)
        except Exception as error:
            logger.exception("Could not download private document from Supabase Storage")
            raise HTTPException(
                status_code=502,
                detail="Could not retrieve the document from Supabase Storage.",
            ) from error
        return Response(content=data, media_type=media_type, headers=headers)

    if Path(stored_name).name != stored_name:
        raise HTTPException(status_code=404, detail="Document not found.")
    file_path = (UPLOAD_DIR / stored_name).resolve()
    if file_path.parent != UPLOAD_DIR.resolve() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Document file is missing from the server.")
    data = await asyncio.to_thread(file_path.read_bytes)
    return Response(content=data, media_type=media_type, headers=headers)


DIST_DIR = ROOT_DIR / "dist"
if DIST_DIR.is_dir():
    from fastapi.staticfiles import StaticFiles

    app.mount("/", StaticFiles(directory=DIST_DIR, html=True), name="frontend")

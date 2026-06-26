#!/usr/bin/env python3
"""
effectif_worker.py
------------------
Runs on the GCP VM. Polls Supabase for pending effectif jobs,
scrapes Telecontact pages, fills employee_count back.

Deploy:
    Upload to ~/telecontact-scraper/scraper/effectif_worker.py

Run (keep alive in tmux):
    source ~/telecontact-scraper/venv/bin/activate
    cd ~/telecontact-scraper/scraper
    tmux new-session -s effectif
    python effectif_worker.py
    # Ctrl+B then D  to detach

Logs:
    tail -f effectif_worker.log
"""

import asyncio, json, logging, os, re, time
import httpx
from bs4 import BeautifulSoup
from dotenv import load_dotenv
from supabase import create_client

load_dotenv()

# ── config ────────────────────────────────────────────────────────────
SUPABASE_URL    = os.getenv("SUPABASE_URL")
SUPABASE_KEY    = os.getenv("SUPABASE_KEY")
TELEGRAM_TOKEN  = "8784194200:AAGfhgrEHnmjCpSbU7l-Eb1zgdpsmvRCFD0"
TELEGRAM_CHAT   = "5638101986"
CONCURRENCY     = 10
REQUEST_DELAY   = 0.3   # seconds between requests per worker slot
POLL_INTERVAL   = 30    # seconds between job poll cycles
FLUSH_EVERY     = 100   # write to Supabase every N results
ALERT_EVERY     = 1000  # Telegram alert every N companies

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)s  %(message)s",
    handlers=[
        logging.FileHandler("effectif_worker.log"),
        logging.StreamHandler(),
    ],
)
log = logging.getLogger(__name__)

db = create_client(SUPABASE_URL, SUPABASE_KEY)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept":          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "fr-MA,fr;q=0.9,en;q=0.8",
    "Referer":         "https://www.telecontact.ma/",
}


# ── Telegram ──────────────────────────────────────────────────────────
async def tg(msg: str) -> None:
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            await c.post(
                f"https://api.telegram.org/bot{TELEGRAM_TOKEN}/sendMessage",
                json={"chat_id": TELEGRAM_CHAT, "text": msg, "parse_mode": "HTML"},
            )
    except Exception as e:
        log.warning(f"Telegram: {e}")


# ── Parser ────────────────────────────────────────────────────────────
def parse_effectif(html: str) -> str | None:
    soup = BeautifulSoup(html, "lxml")

    # 1 — admin table <li><span>Effectif</span><span>10-50</span></li>
    for li in soup.select("li"):
        spans = li.find_all("span", recursive=False)
        if len(spans) >= 2:
            key = spans[0].get_text(strip=True).lower()
            if any(k in key for k in ["effectif", "employé", "salari", "personnel"]):
                val = spans[1].get_text(strip=True)
                if val:
                    return val

    # 2 — class matching 'effectif'
    for el in soup.find_all(class_=re.compile(r"effectif", re.I)):
        val = el.get_text(strip=True)
        if val and len(val) < 60:
            return val

    # 3 — JSON-LD
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
            for key in ["numberOfEmployees", "employee", "employees"]:
                if key in data:
                    v = data[key]
                    if isinstance(v, dict):
                        v = v.get("value") or v.get("minValue")
                    if v:
                        return str(v)
        except Exception:
            pass

    # 4 — plain text scan
    for line in soup.get_text(separator="\n").split("\n"):
        m = re.match(r"^effectif\s*[:：]?\s*(.+)$", line.strip(), re.I)
        if m:
            val = m.group(1).strip()
            if val and len(val) < 60:
                return val

    return None


# ── Fetch one company ─────────────────────────────────────────────────
async def fetch_one(
    client: httpx.AsyncClient,
    row: dict,
    sem: asyncio.Semaphore,
) -> dict:
    async with sem:
        url = row.get("url") or ""
        rid = row["id"]

        if not url:
            return {"id": rid, "effectif": None, "ok": False}

        for attempt in range(3):
            try:
                await asyncio.sleep(REQUEST_DELAY)
                r = await client.get(url, headers=HEADERS, timeout=15)
                if r.status_code == 200:
                    return {"id": rid, "effectif": parse_effectif(r.text), "ok": True}
                if r.status_code == 404:
                    return {"id": rid, "effectif": None, "ok": True}
                await asyncio.sleep(2 ** attempt)
            except Exception as e:
                log.debug(f"Attempt {attempt+1} failed — {url[:60]}: {e}")
                await asyncio.sleep(2 ** attempt)

        return {"id": rid, "effectif": None, "ok": False}


# ── Get pending job ───────────────────────────────────────────────────
def get_pending_job() -> dict | None:
    res = (
        db.table("effectif_jobs")
        .select("*")
        .eq("status", "pending")
        .order("created_at")
        .limit(1)
        .execute()
    )
    return res.data[0] if res.data else None


def get_rows_for_job(job_id: str) -> list[dict]:
    """Paginate through all rows for this job."""
    rows, offset, PAGE = [], 0, 1000
    while True:
        res = (
            db.table("effectif_rows")
            .select("id, url")
            .eq("job_id", job_id)
            .range(offset, offset + PAGE - 1)
            .execute()
        )
        batch = res.data or []
        rows.extend(batch)
        if len(batch) < PAGE:
            break
        offset += PAGE
    return rows


def update_job(job_id: str, **fields) -> None:
    db.table("effectif_jobs").update({**fields, "updated_at": "now()"}).eq("id", job_id).execute()


def flush(results: list[dict], job_id: str, found_total: int, proc_total: int) -> None:
    """Write effectif values and update job counters."""
    for r in results:
        db.table("effectif_rows").update({"effectif": r["effectif"] or ""}).eq("id", r["id"]).execute()
    update_job(job_id, processed=proc_total, found=found_total)


# ── Process one job ───────────────────────────────────────────────────
async def process_job(job: dict) -> None:
    job_id = job["id"]
    log.info(f"Picked up job {job_id}")
    update_job(job_id, status="running")
    await tg(f"🚀 <b>Effectif job started</b>\nJob: <code>{job_id[:8]}</code>\nTotal: {job['total']:,}")

    rows       = get_rows_for_job(job_id)
    total      = len(rows)
    log.info(f"  {total:,} rows to process")

    sem        = asyncio.Semaphore(CONCURRENCY)
    found      = 0
    processed  = 0
    errors     = 0
    pending    : list[dict] = []
    start      = time.time()

    async with httpx.AsyncClient(follow_redirects=True, timeout=20) as client:
        tasks = [fetch_one(client, r, sem) for r in rows]

        for coro in asyncio.as_completed(tasks):
            result = await coro
            pending.append(result)
            processed += 1
            if result["effectif"]:
                found += 1
            if not result["ok"]:
                errors += 1

            # Flush to DB
            if len(pending) >= FLUSH_EVERY:
                flush(pending, job_id, found, processed)
                pending = []

            # Telegram alert
            if processed % ALERT_EVERY == 0:
                elapsed  = time.time() - start
                rate     = processed / elapsed * 60
                eta      = (total - processed) / max(processed / elapsed, 0.001) / 60
                pct      = round(processed / total * 100)
                await tg(
                    f"⏳ <b>{processed:,}/{total:,}</b> ({pct}%)\n"
                    f"✅ Found: {found:,} | Speed: {rate:.0f}/min | ETA: {eta:.0f} min"
                )

    # Final flush
    if pending:
        flush(pending, job_id, found, processed)

    elapsed_min = (time.time() - start) / 60
    coverage    = round(found / max(total, 1) * 100)

    update_job(job_id, status="done", processed=processed, found=found, errors=errors)
    log.info(f"Job done — found {found:,}/{total:,} ({coverage}%) in {elapsed_min:.0f} min")
    await tg(
        f"✅ <b>Effectif job DONE</b>\n"
        f"Total: {total:,} | Found: {found:,} ({coverage}%)\n"
        f"Time: {elapsed_min:.0f} min"
    )


# ── Main loop ─────────────────────────────────────────────────────────
async def main() -> None:
    log.info("=" * 55)
    log.info("🤖  Effectif Worker started")
    log.info(f"    concurrency={CONCURRENCY}  delay={REQUEST_DELAY}s  poll={POLL_INTERVAL}s")
    log.info("=" * 55)
    await tg("🤖 <b>Effectif Worker</b> is online and polling for jobs…")

    while True:
        job = get_pending_job()
        if job:
            try:
                await process_job(job)
            except Exception as e:
                log.error(f"Job {job['id']} crashed: {e}")
                update_job(job["id"], status="error")
                await tg(f"❌ Job {job['id'][:8]} crashed: {e}")
        else:
            log.info(f"No pending jobs. Sleeping {POLL_INTERVAL}s…")
            await asyncio.sleep(POLL_INTERVAL)


if __name__ == "__main__":
    asyncio.run(main())

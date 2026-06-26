# Effectif Scraper — Deploy Guide

## Time estimate
| Rows  | Time       |
|-------|------------|
| 10k   | ~30 min    |
| 53k   | ~2.5 hours |
| 100k  | ~4.5 hours |

---

## Step 1 — Supabase (2 min)

1. Go to Supabase → SQL Editor
2. Paste the contents of `schema.sql` and click Run
3. Done — two tables created: `effectif_jobs` + `effectif_rows`

---

## Step 2 — Deploy Next.js to Vercel (5 min)

1. Push this folder to a GitHub repo (or use Vercel CLI)
2. Go to vercel.com → New Project → Import your repo
3. Add these Environment Variables in Vercel:

```
NEXT_PUBLIC_SUPABASE_URL       = https://ahawaktdzmlrniojwkwa.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY  = (your anon key from Supabase → Settings → API)
SUPABASE_SERVICE_KEY           = (your service_role key from Supabase → Settings → API)
```

4. Deploy. You get a URL like `https://effectif-scraper-xxx.vercel.app`

---

## Step 3 — Start worker on VM (2 min)

SSH into your VM (GCP Console → iptv-bot → SSH), then:

```bash
# Upload effectif_worker.py via SSH gear icon → Upload file
mv ~/effectif_worker.py ~/telecontact-scraper/scraper/

# Activate venv
cd ~/telecontact-scraper/scraper
source ../venv/bin/activate

# Start in tmux so it keeps running after you close SSH
tmux new-session -s effectif
python effectif_worker.py

# Detach: Ctrl+B then D
# Reattach later: tmux attach -t effectif
# Check logs: tail -f effectif_worker.log
```

---

## Step 4 — Use the app

1. Open your Vercel URL
2. Upload your Excel file (needs columns: `url` or `source_url`, `name`, `telecontact_id`)
3. Click **Start scraping**
4. Watch the progress bar (updates every 2s)
5. Get Telegram alerts on your phone every 1,000 companies
6. Click **Download** when done → get `effectif_result.xlsx`

---

## If something goes wrong

**Worker crashed?**
```bash
tmux attach -t effectif
# If session dead:
tmux new-session -s effectif
cd ~/telecontact-scraper/scraper && source ../venv/bin/activate
python effectif_worker.py
```

**Job stuck on "pending"?**
The worker polls every 30 seconds. Wait 30s. If still stuck, check worker logs.

**Reconnect to running job:**
On the home page, paste your job UUID (shown in the URL or Telegram alert) into the reconnect box.

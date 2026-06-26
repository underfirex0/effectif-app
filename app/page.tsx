'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { supabase } from '@/lib/supabase'
import * as XLSX from 'xlsx'

/* ── types ──────────────────────────────────────────────────────── */
type Row     = { telecontact_id: string; name: string; url: string }
type JobStatus = 'pending' | 'running' | 'done' | 'error'
interface Job {
  id:        string
  status:    JobStatus
  total:     number
  processed: number
  found:     number
  errors:    number
}

/* ── helpers ─────────────────────────────────────────────────────── */
function fmt(n: number) { return n.toLocaleString('fr-FR') }

function findCol(headers: string[], patterns: string[]): string | undefined {
  return headers.find(h =>
    patterns.some(p => h.toLowerCase().includes(p.toLowerCase()))
  )
}

/* ── component ───────────────────────────────────────────────────── */
export default function Home() {
  const [step, setStep]       = useState<'upload' | 'preview' | 'running' | 'done'>('upload')
  const [rows, setRows]       = useState<Row[]>([])
  const [job, setJob]         = useState<Job | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')
  const [fileName, setFileName] = useState('')
  const pollRef               = useRef<ReturnType<typeof setInterval> | null>(null)

  /* ── file parsing ─────────────────────────────────────────────── */
  const parseFile = useCallback((file: File) => {
    setError('')
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const wb   = XLSX.read(e.target?.result, { type: 'array' })
        const ws   = wb.Sheets[wb.SheetNames[0]]
        const data = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { defval: '' })

        if (!data.length) { setError('File is empty'); return }

        const headers = Object.keys(data[0])

        const idCol  = findCol(headers, ['telecontact_id', 'tc_id', 'id'])
        const nameCol = findCol(headers, ['name', 'nom', 'company'])
        const urlCol  = findCol(headers, ['url', 'source_url', 'link', 'lien'])

        if (!urlCol) {
          setError('Could not find URL column. Expected a column named: url, source_url, or link')
          return
        }

        const parsed: Row[] = data.map(r => ({
          telecontact_id: idCol   ? String(r[idCol]   ?? '') : '',
          name:           nameCol ? String(r[nameCol] ?? '') : '',
          url:            String(r[urlCol] ?? ''),
        })).filter(r => r.url)

        setRows(parsed)
        setFileName(file.name)
        setStep('preview')
      } catch (err) {
        setError('Failed to parse file: ' + String(err))
      }
    }
    reader.readAsArrayBuffer(file)
  }, [])

  /* ── drag & drop ──────────────────────────────────────────────── */
  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false)
    const f = e.dataTransfer.files[0]
    if (f) parseFile(f)
  }, [parseFile])

  /* ── start job ────────────────────────────────────────────────── */
  const startJob = async () => {
    setLoading(true); setError('')
    try {
      const res  = await fetch('/api/jobs', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ rows }),
      })
      const data = await res.json()
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to create job')

      setJob({ id: data.job_id, status: 'pending', total: rows.length, processed: 0, found: 0, errors: 0 })
      setStep('running')
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  /* ── poll status ──────────────────────────────────────────────── */
  useEffect(() => {
    if (step !== 'running' || !job?.id) return

    const poll = async () => {
      const { data } = await supabase
        .from('effectif_jobs')
        .select('*')
        .eq('id', job.id)
        .single()

      if (data) {
        setJob(data as Job)
        if (data.status === 'done' || data.status === 'error') {
          clearInterval(pollRef.current!)
          setStep(data.status === 'done' ? 'done' : 'running')
        }
      }
    }

    poll()
    pollRef.current = setInterval(poll, 2000)
    return () => clearInterval(pollRef.current!)
  }, [step, job?.id])

  /* ── download ─────────────────────────────────────────────────── */
  const download = () => {
    if (job?.id) window.location.href = `/api/download/${job.id}`
  }

  /* ── progress calc ────────────────────────────────────────────── */
  const pct       = job ? Math.round((job.processed / Math.max(job.total, 1)) * 100) : 0
  const coverage  = job ? Math.round((job.found / Math.max(job.processed, 1)) * 100) : 0

  /* ── render ───────────────────────────────────────────────────── */
  return (
    <main className="min-h-screen" style={{ background: '#0f1117', color: '#e1e4e8', padding: '40px 16px' }}>
      <div style={{ maxWidth: 780, margin: '0 auto' }}>

        {/* Header */}
        <div style={{ marginBottom: 32 }}>
          <h1 style={{ fontSize: 26, fontWeight: 700, marginBottom: 4 }}>
            🏢 Effectif Scraper
          </h1>
          <p style={{ fontSize: 13, color: '#8b949e' }}>
            Upload Excel → VM scrapes Telecontact → Download enriched file
          </p>
        </div>

        {/* ── UPLOAD ── */}
        {step === 'upload' && (
          <Card>
            <SectionTitle>Upload your Excel file</SectionTitle>
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              onClick={() => document.getElementById('file-inp')?.click()}
              style={{
                border:        `2px dashed ${dragOver ? '#388bfd' : '#30363d'}`,
                borderRadius:  10,
                padding:       '40px 20px',
                textAlign:     'center',
                cursor:        'pointer',
                background:    dragOver ? '#0d2044' : 'transparent',
                transition:    '.15s',
              }}
            >
              <input
                id="file-inp"
                type="file"
                accept=".xlsx,.csv,.xls"
                style={{ display: 'none' }}
                onChange={e => e.target.files?.[0] && parseFile(e.target.files[0])}
              />
              <div style={{ fontSize: 40, marginBottom: 10 }}>📂</div>
              <div style={{ fontSize: 14, color: '#e1e4e8', marginBottom: 4 }}>
                Drop your Excel file here or click to browse
              </div>
              <div style={{ fontSize: 12, color: '#8b949e' }}>
                xlsx · csv · xls — must have columns: <code>url</code> (or source_url) + <code>name</code> + <code>telecontact_id</code>
              </div>
            </div>
            {error && <ErrorBox msg={error} />}
          </Card>
        )}

        {/* ── PREVIEW ── */}
        {step === 'preview' && (
          <>
            <Card>
              <SectionTitle>File loaded ✅</SectionTitle>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 16 }}>
                <Stat label="Companies" value={fmt(rows.length)} />
                <Stat label="File" value={fileName} small />
                <Stat label="Est. time" value={estTime(rows.length)} />
              </div>
              <div style={{ fontSize: 12, color: '#8b949e', marginBottom: 16, padding: '10px 12px', background: '#161b22', borderRadius: 8, border: '1px solid #21262d' }}>
                <b style={{ color: '#d29922' }}>⚠️ Make sure the VM worker is running</b> before you start.
                See README for the command.
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  onClick={startJob}
                  disabled={loading}
                  style={{
                    flex: 1, padding: '13px 0', fontSize: 15, fontWeight: 700,
                    background: loading ? '#21262d' : '#238636', color: loading ? '#6e7681' : '#fff',
                    border: 'none', borderRadius: 10, cursor: loading ? 'not-allowed' : 'pointer',
                  }}
                >
                  {loading ? 'Creating job…' : `🚀 Start scraping ${fmt(rows.length)} companies`}
                </button>
                <button
                  onClick={() => { setStep('upload'); setRows([]) }}
                  style={{ padding: '13px 20px', background: '#21262d', color: '#8b949e', border: 'none', borderRadius: 10, cursor: 'pointer', fontSize: 13 }}
                >
                  ← Back
                </button>
              </div>
              {error && <ErrorBox msg={error} />}
            </Card>

            {/* Preview table */}
            <Card>
              <SectionTitle>Preview (first 5 rows)</SectionTitle>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr>
                      {['telecontact_id', 'name', 'url'].map(h => (
                        <th key={h} style={{ textAlign: 'left', padding: '6px 10px', color: '#8b949e', borderBottom: '1px solid #21262d' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 5).map((r, i) => (
                      <tr key={i}>
                        <td style={{ padding: '6px 10px', color: '#8b949e' }}>{r.telecontact_id}</td>
                        <td style={{ padding: '6px 10px' }}>{r.name}</td>
                        <td style={{ padding: '6px 10px', color: '#388bfd', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.url}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}

        {/* ── RUNNING ── */}
        {step === 'running' && job && (
          <>
            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <SectionTitle>{job.status === 'pending' ? '⏳ Waiting for VM…' : '🔄 Scraping in progress…'}</SectionTitle>
                <span style={{ fontSize: 12, color: '#8b949e', fontFamily: 'monospace' }}>job: {job.id.slice(0, 8)}</span>
              </div>

              <ProgressBar pct={pct} />

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginTop: 16 }}>
                <Stat label="Total"     value={fmt(job.total)}     />
                <Stat label="Processed" value={fmt(job.processed)} accent="#388bfd" />
                <Stat label="Found"     value={fmt(job.found)}     accent="#3fb950" />
                <Stat label="Coverage"  value={`${coverage}%`}     accent={coverage > 50 ? '#3fb950' : '#d29922'} />
              </div>

              {job.status === 'pending' && (
                <div style={{ marginTop: 14, fontSize: 12, color: '#8b949e', textAlign: 'center' }}>
                  Polling every 2s… VM will pick up the job within 30 seconds of the worker starting.
                </div>
              )}
            </Card>
          </>
        )}

        {/* ── DONE ── */}
        {step === 'done' && job && (
          <>
            <Card>
              <SectionTitle>✅ Done!</SectionTitle>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 20 }}>
                <Stat label="Total"     value={fmt(job.total)}     />
                <Stat label="Found"     value={fmt(job.found)}     accent="#3fb950" />
                <Stat label="Not found" value={fmt(job.processed - job.found)} accent="#d29922" />
                <Stat label="Coverage"  value={`${coverage}%`}    accent="#3fb950" />
              </div>
              <button
                onClick={download}
                style={{ width: '100%', padding: 16, fontSize: 16, fontWeight: 700, background: '#238636', color: '#fff', border: 'none', borderRadius: 10, cursor: 'pointer' }}
              >
                ⬇️ Download effectif_result.xlsx
              </button>
            </Card>
            <button
              onClick={() => { setStep('upload'); setRows([]); setJob(null) }}
              style={{ marginTop: 12, width: '100%', padding: 12, background: '#21262d', color: '#8b949e', border: 'none', borderRadius: 10, cursor: 'pointer', fontSize: 13 }}
            >
              ← New run
            </button>
          </>
        )}

        {/* Job ID reconnect */}
        {(step === 'upload') && (
          <div style={{ marginTop: 24 }}>
            <ReconnectBox onReconnect={(id) => {
              setJob({ id, status: 'running', total: 0, processed: 0, found: 0, errors: 0 })
              setStep('running')
            }} />
          </div>
        )}

      </div>
    </main>
  )
}

/* ── helpers ──────────────────────────────────────────────────────── */
function estTime(n: number) {
  const minutes = Math.round(n / 6 / 60)
  if (minutes < 60) return `~${minutes} min`
  return `~${(minutes / 60).toFixed(1)}h`
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: '#161b22', border: '1px solid #30363d', borderRadius: 12, padding: '20px 22px', marginBottom: 14 }}>
      {children}
    </div>
  )
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.08em', textTransform: 'uppercase', color: '#8b949e', marginBottom: 14 }}>{children}</div>
}

function Stat({ label, value, accent, small }: { label: string; value: string; accent?: string; small?: boolean }) {
  return (
    <div style={{ background: '#0d1117', border: '1px solid #21262d', borderRadius: 8, padding: '12px 14px' }}>
      <div style={{ fontSize: 11, color: '#8b949e', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: small ? 13 : 22, fontWeight: 700, color: accent || '#e1e4e8', wordBreak: 'break-all' }}>{value}</div>
    </div>
  )
}

function ProgressBar({ pct }: { pct: number }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
        <span style={{ color: '#e1e4e8', fontWeight: 600 }}>Progress</span>
        <span style={{ color: '#8b949e' }}>{pct}%</span>
      </div>
      <div style={{ height: 10, background: '#21262d', borderRadius: 5, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, background: '#238636', borderRadius: 5, transition: 'width .5s' }} />
      </div>
    </div>
  )
}

function ErrorBox({ msg }: { msg: string }) {
  return (
    <div style={{ marginTop: 12, padding: '10px 14px', background: '#2e0f0f', border: '1px solid #6e1313', borderRadius: 8, fontSize: 12, color: '#f85149' }}>
      ✗ {msg}
    </div>
  )
}

function ReconnectBox({ onReconnect }: { onReconnect: (id: string) => void }) {
  const [val, setVal] = useState('')
  return (
    <div style={{ background: '#161b22', border: '1px solid #30363d', borderRadius: 10, padding: '14px 16px' }}>
      <div style={{ fontSize: 11, color: '#8b949e', marginBottom: 8 }}>Reconnect to an existing job</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={val}
          onChange={e => setVal(e.target.value)}
          placeholder="Paste job UUID…"
          style={{ flex: 1, padding: '7px 10px', background: '#0d1117', border: '1px solid #30363d', borderRadius: 6, color: '#e1e4e8', fontSize: 12 }}
        />
        <button
          onClick={() => val.trim() && onReconnect(val.trim())}
          style={{ padding: '7px 14px', background: '#21262d', color: '#e1e4e8', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}
        >
          Reconnect
        </button>
      </div>
    </div>
  )
}

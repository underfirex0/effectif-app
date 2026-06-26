import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'

export async function POST(req: NextRequest) {
  try {
    const { rows } = await req.json() as {
      rows: { telecontact_id: string; name: string; url: string }[]
    }

    if (!rows?.length) {
      return NextResponse.json({ error: 'No rows provided' }, { status: 400 })
    }

    const db = supabaseAdmin()

    // 1 — create job
    const { data: job, error: jobErr } = await db
      .from('effectif_jobs')
      .insert({ status: 'pending', total: rows.length })
      .select('id')
      .single()

    if (jobErr || !job) {
      return NextResponse.json({ error: jobErr?.message }, { status: 500 })
    }

    const jobId = job.id

    // 2 — insert rows in batches of 1000
    const BATCH = 1000
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH).map((r, j) => ({
        job_id:         jobId,
        row_index:      i + j,
        telecontact_id: r.telecontact_id ?? null,
        name:           r.name ?? null,
        url:            r.url ?? null,
      }))
      const { error } = await db.from('effectif_rows').insert(batch)
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
      }
    }

    return NextResponse.json({ job_id: jobId })
  } catch (e: unknown) {
    return NextResponse.json({ error: String(e) }, { status: 500 })
  }
}

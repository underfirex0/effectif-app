import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import ExcelJS from 'exceljs'

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const db    = supabaseAdmin()
  const jobId = params.id

  // Fetch all rows for this job
  const allRows: Record<string, string | null>[] = []
  const PAGE = 1000
  let offset = 0

  while (true) {
    const { data, error } = await db
      .from('effectif_rows')
      .select('telecontact_id, name, url, effectif')
      .eq('job_id', jobId)
      .order('row_index')
      .range(offset, offset + PAGE - 1)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (!data?.length) break
    allRows.push(...data)
    if (data.length < PAGE) break
    offset += PAGE
  }

  if (!allRows.length) {
    return NextResponse.json({ error: 'No rows found' }, { status: 404 })
  }

  // Build Excel
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Effectif')

  ws.columns = [
    { header: 'telecontact_id', key: 'telecontact_id', width: 18 },
    { header: 'name',           key: 'name',           width: 40 },
    { header: 'url',            key: 'url',            width: 60 },
    { header: 'effectif',       key: 'effectif',       width: 20 },
  ]

  // Style header row
  ws.getRow(1).font      = { bold: true }
  ws.getRow(1).fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } }
  ws.getRow(1).font      = { bold: true, color: { argb: 'FFFFFFFF' } }

  for (const row of allRows) {
    ws.addRow({
      telecontact_id: row.telecontact_id,
      name:           row.name,
      url:            row.url,
      effectif:       row.effectif ?? '',
    })
  }

  const buffer = await wb.xlsx.writeBuffer()

  return new NextResponse(buffer, {
    headers: {
      'Content-Type':        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="effectif_result.xlsx"`,
    },
  })
}

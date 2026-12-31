#!/usr/bin/env node
// ─── Xuất dữ liệu THẬT để train model đoán thời lượng việc ─────────────
// Lớp 2 của AI (ai/analyze.py) đang đoán "một việc kéo dài bao lâu" bằng bảng
// từ khoá cứng. Nhãn thật thì nằm sẵn trong DB và không cần gán tay:
//
//     thời lượng ≈ completed_at − due_at
//
// Script này lọc nhiễu rồi ghi ra JSONL cho ai/train_duration.py.
//
// Dùng:  node scripts/export-ai-duration.mjs [--out ../ai/data/duration.jsonl] [--min 30]
//
// Chạy trên máy CÓ quyền vào DB production (hoặc bản dump). Output KHÔNG chứa
// userId, không chứa mô tả — chỉ tiêu đề + số phút + bối cảnh giờ/thứ, để bộ
// dữ liệu train không mang theo dữ liệu cá nhân.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const HERE = path.dirname(fileURLToPath(import.meta.url))

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const OUT = path.resolve(HERE, argOf('--out', '../../ai/data/duration.jsonl'))
// Dưới ngưỡng này thì bộ dữ liệu quá nhỏ, train ra model tệ hơn bảng từ khoá.
const MIN_ROWS = Number(argOf('--min', '200'))

// Ngưỡng lọc nhiễu — chọn theo đúng cách người dùng thật bấm "Hoàn thành":
//   < 3 phút   : bấm xong ngay khi chuông kêu, không phản ánh thời lượng
//   > 8 tiếng  : quên bấm rồi hôm sau mới bấm
const MIN_MINUTES = 3
const MAX_MINUTES = 8 * 60

function main() {
  return prisma.task
    .findMany({
      where: {
        status: 'COMPLETED',
        completedAt: { not: null },
        deletedAt: null,
      },
      select: { title: true, dueAt: true, completedAt: true, priority: true,
                category: { select: { name: true } } },
      orderBy: { completedAt: 'desc' },
      take: 50000,
    })
    .then((rows) => {
      const out = []
      let dropped = 0
      for (const r of rows) {
        const minutes = Math.round((r.completedAt - r.dueAt) / 60000)
        if (!Number.isFinite(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) {
          dropped++
          continue
        }
        const due = new Date(r.dueAt)
        out.push({
          title: r.title,
          minutes,
          hour: due.getHours(),
          weekday: due.getDay() === 0 ? 7 : due.getDay(),
          priority: r.priority,
          category: r.category?.name || null,
        })
      }

      fs.mkdirSync(path.dirname(OUT), { recursive: true })
      fs.writeFileSync(OUT, out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8')

      console.log(`Đọc ${rows.length} việc đã hoàn thành`)
      console.log(`Bỏ ${dropped} dòng nhiễu (<${MIN_MINUTES}' hoặc >${MAX_MINUTES}')`)
      console.log(`Ghi ${out.length} dòng → ${OUT}`)
      if (out.length < MIN_ROWS) {
        console.log(
          `\n⚠ Mới có ${out.length} dòng (< ${MIN_ROWS}). Train bây giờ gần như chắc chắn` +
            ' TỆ HƠN bảng từ khoá trong ai/analyze.py — nên đợi thêm dữ liệu.'
        )
        process.exitCode = 2
      }
    })
    .finally(() => prisma.$disconnect())
}

main()

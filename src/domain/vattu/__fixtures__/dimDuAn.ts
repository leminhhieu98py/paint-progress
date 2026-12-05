import type { SheetRows } from '../../piping/imports'

/**
 * DIM_DuAN of Linh's workbook, every row.
 */
export const DIM_DUAN: SheetRows = {
  name: "DIM_DuAN",
  rows: [
    ["Tên dự án", "Mã dự án", "Giám sát trưởng", "Ngày bắt đầu", "Ngày kết thúc"],
    ["LQ JACKET", "LQJK", "HàDuyThành", new Date('2025-01-01T00:00:00.000Z'), new Date('2025-11-01T00:00:00.000Z')],
    ["CPP JACKET", "CPPJK", "VõAnhGiáp", new Date('2024-11-01T00:00:00.000Z'), new Date('2025-11-01T00:00:00.000Z')],
    ["FENGMIAO 1", "FM1", "NguyễnXuânChỉnh", new Date('2025-05-01T00:00:00.000Z'), new Date('2026-07-01T00:00:00.000Z')],
    ["BATICAL2", "BAL2", "NguyễnĐìnhPhương/HoàngAnhĐức", new Date('2025-10-01T00:00:00.000Z'), new Date('2026-08-01T00:00:00.000Z')],
    ["LẠCĐÀVÀNG", "LDV", "ChuXuânAn", new Date('2025-08-01T00:00:00.000Z'), new Date('2026-06-01T00:00:00.000Z')],
    ["FOMOSA4", "F4", "NguyễnXuânChỉnh", new Date('2026-01-01T00:00:00.000Z'), new Date('2026-11-01T00:00:00.000Z')],
    ["BLOCKB1_CPPTS", "BB1_CPPTS", "NguyễnHữuKiên", new Date('2025-01-01T00:00:00.000Z'), new Date('2025-11-01T00:00:00.000Z')],
    ["SƯTỬTRẮNGPHASE2B", "STTP2B", "HàDuyThành", new Date('2026-01-01T00:00:00.000Z'), new Date('2028-03-01T00:00:00.000Z')],
  ],
}

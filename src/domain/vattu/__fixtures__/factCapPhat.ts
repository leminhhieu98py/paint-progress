import type { SheetRows } from '../../piping/imports'

/**
 * FACT_CapPhat of Linh's workbook: the header and sheet rows 3-8, two issues
 * (08/04/2025 and 12/04/2025, same three people). The third row has "Số lượng hoàn
 * trả" 1 / "Tốt" added here (the real sheet has none).
 */
export const FACT_CAP_PHAT: SheetRows = {
  name: "FACT_CapPhat",
  rows: [
    ["Maduan", "Ngaycapphat", "Mã VTTB", "Tên TTTB", "Đơn vị tính", "Số lượng cấp phát", "Số lượng hoàn trả", "Tình trạng hoàn trả", "Người đề xuất", "Người cấp", "Người nhận"],
    ["BB1_CPPTS", new Date('2025-04-08T00:00:00.000Z'), "010.009.016", "Tấm kính bắn hạt mài, kt 130x180x3mm, Việt Nam", "Cái", 15, null, null, "Phạm Văn Phi", "Nguyễn Nhật Tân", "Trần Thanh Sơn"],
    ["BB1_CPPTS", new Date('2025-04-08T00:00:00.000Z'), "003.010.003.096", "Băng keo giấy bản rộng 48mm, 20m/cuộn, Việt Nam", "Cuộn", 6, null, null, "Phạm Văn Phi", "Nguyễn Nhật Tân", "Trần Thanh Sơn"],
    ["BB1_CPPTS", new Date('2025-04-08T00:00:00.000Z'), "010.007.089", "Găng tay cao su, mã mới 37-676 (mã cũ 37-176), chống hóa chất, dầu, màu xanh lá, dài đến khuỷu tay, Ansell/Malaysia", "Đôi", 2, 1, "Tốt", "Phạm Văn Phi", "Nguyễn Nhật Tân", "Trần Thanh Sơn"],
    ["BB1_CPPTS", new Date('2025-04-12T00:00:00.000Z'), "010.009.016", "Tấm kính bắn hạt mài, kt 130x180x3mm, Việt Nam", "Cái", 20, null, null, "Phạm Văn Phi", "Nguyễn Nhật Tân", "Trần Thanh Sơn"],
    ["BB1_CPPTS", new Date('2025-04-12T00:00:00.000Z'), "003.010.003.096", "Băng keo giấy bản rộng 48mm, 20m/cuộn, Việt Nam", "Cuộn", 6, null, null, "Phạm Văn Phi", "Nguyễn Nhật Tân", "Trần Thanh Sơn"],
    ["BB1_CPPTS", new Date('2025-04-12T00:00:00.000Z'), "003.009.009.098", "Chất tẩy sơn ATM, 875ml/hộp, Việt Nam ", "Hộp", 1, null, null, "Phạm Văn Phi", "Nguyễn Nhật Tân", "Trần Thanh Sơn"],
  ],
}

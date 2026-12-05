import type { SheetRows } from '../../piping/imports'

/**
 * FACT_Request of Linh's workbook: the header, sheet rows 2-4 (request 1210, text
 * delivery dates "28/09/2024"), 29 (blank "Vị trí lưu trữ", nothing delivered) and 30
 * (request 1856), then a copy of sheet row 4 with Số lượng bổ sung 5, Thời hạn
 * 21/09/2024 and no delivery: the same (phiếu, mã) twice (B14; made up here).
 */
export const FACT_REQUEST: SheetRows = {
  name: "FACT_Request",
  rows: [
    ["Mã dự án", "Phiếu đề xuất", "Ngày lập phiếu đề xuất", "Mã VTTB", "Tên TTTB", "Đơn vị", "Số lượng bổ sung", "Thời hạn cung cấp", "Ngày giao hàng thực tế", "Số lượng giao thực tế", "Số lượng còn lại", "Vị trí lưu trữ", "Phiếu YCXK", "Ghi chú"],
    ["BB1_CPPTS", "1210-2024-YCDX-BB1_CPPTS (DVTH)", new Date('2024-08-01T00:00:00.000Z'), "003.004.002.008", "Co sắt mạ kẽm, 1 đầu ren trong, 1 đầu ren ngoài Ø34, Việt Nam", "Cái", 13, new Date('2024-09-25T00:00:00.000Z'), "28/09/2024", 11, 2, "Kho CAM 1", "3296/2025/YCXK-BB1-DVTH"],
    ["BB1_CPPTS", "1210-2024-YCDX-BB1_CPPTS (DVTH)", new Date('2024-08-01T00:00:00.000Z'), "003.004.002.001", "Co sắt mạ kẽm 90o, 2 đầu ren trong Ø21, Việt Nam", "Cái", 13, new Date('2024-09-20T00:00:00.000Z'), "28/09/2024", 13, 0, "Kho công ty", "3296/2025/YCXK-BB1-DVTH"],
    ["BB1_CPPTS", "1210-2024-YCDX-BB1_CPPTS (DVTH)", new Date('2024-08-01T00:00:00.000Z'), "003.004.006.038", "Ống mạ kẽm Ø 42, L=90-100mm (2 đầu ren ngoài), Việt Nam", "Cái", 19, new Date('2024-09-26T00:00:00.000Z'), "28/09/2024", 17, 2, "Kho GG", "3296/2025/YCXK-BB1-DVTH"],
    ["BB1_CPPTS", "1856-2025-YCDX-BB1_CPPTS (CPP-TS DVTH)", new Date('2024-08-01T00:00:00.000Z'), "010.010.049", "Áo phản quang loại áo lưới, dải phản quang màu bạc, áo có màu xanh nõn chuối, Việt Nam", "Cái", 20, new Date('2024-09-20T00:00:00.000Z'), null, null, 20],
    ["BB1_CPPTS", "1856-2025-YCDX-BB1_CPPTS (CPP-TS DVTH)", new Date('2024-08-01T00:00:00.000Z'), "002.001.007.148", "Lưỡi dao cắt giấy (cho dao cắt giấy loại 150mm), 10 cái/hộp, Việt Nam", "Hộp", 10, new Date('2025-06-04T00:00:00.000Z'), "02/08/2025", 9, 1, "Kho CAM 2", "3296/2025/YCXK-BB1-DVTH"],
    ["BB1_CPPTS", "1210-2024-YCDX-BB1_CPPTS (DVTH)", new Date('2024-08-01T00:00:00.000Z'), "003.004.006.038", "Ống mạ kẽm Ø 42, L=90-100mm (2 đầu ren ngoài), Việt Nam", "Cái", 5, new Date('2024-09-21T00:00:00.000Z'), null, null, null, null, "3296/2025/YCXK-BB1-DVTH"],
  ],
}

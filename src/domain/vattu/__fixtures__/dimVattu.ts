import type { SheetRows } from '../../piping/imports'

/**
 * DIM_Vattu of Linh's workbook: the header and the first VTTH, VTTH Sơn, Hạt mài,
 * CCDC and BHLĐ rows (sheet rows 2, 3, 7, 303, 324), then sheet row 4 with "Tồn đầu"
 * set to 5 and sheet row 5 with a trailing space added to its code (both edited
 * here: the real sheet has neither). Fixture row i is sheet row i + 1.
 */
export const DIM_VATTU: SheetRows = {
  name: "DIM_Vattu",
  rows: [
    ["Phân loại", "Mã VTTB", "Tên TTTB", "Đơn vị", "Đơn giá", "Tồn đầu", "Ngưỡng cảnh báo", "Hình ảnh vật tư"],
    ["VTTH", "003.002.006.002", "Dầu Diezel (DO) 0.05%S, TCVN 5689:2005/TCCS 03:2015/PLX, Việt Nam", "Lít", 620852, 0, 100],
    ["VTTH Sơn", "003.009.002.664", "Hempel's Shopprimer E-15275, Việt Nam", "Lít", 1203040, 0, 100],
    ["Hạt mài", "003.009.006.01", "Hạt Steel shot ISO 11124 M/HCS/S120 /390-530HV (Tương đương hạt S390 theo tiêu chuẩn SAE J444-1984 (1-1.6mm)): - Độ muối hòa tan tối đa: 150 μS/cm (theo tiêu chuẩn ASTM D4940) - Độ cứng: 390 HV to 530 HV - Tỉ trọng: 7.85 tấn/m3 - Đóng gói: 1 tấn/bao/pallet. Bao chứa màng nilon cột chặt, chống thấm nước - Hạt mài phải khô ráo (moisture content < 0.2% theo tiêu chuẩn ISO 11127-5) và không bị nhiễm các tạp chất như dầu mỡ, đất cát…(Test theo tiêu chuẩn ASTM D7393) Xuất sứ: Ấn Độ/Trung Quốc/Hàn Quốc/Thái Lan/ hoặc tương đương", "Tấn", 892894, 0, 100],
    ["CCDC", "002.003.008.007", "ZARGES Teletower aluminium (Mobile Scaffold Tower), working height from 0.33m to 2m, platform (1.4 x 0.7 m) with floor opening, SWL 150Kg, United Kingdom", "Bộ", 1550172, 0, 60],
    ["BHLĐ", "010.002.043", "Mặt nạ lọc bụi/lọc hơi khí độc 3200-3M, 3M/China", "Cái", 571453, 0, 60],
    ["VTTH Sơn", "003.009.009.201", "Sơn bảo vệ tạm thời bóc tách được, Polonix Speciality Coatings, India", "Lít", 1233356, 5, 100],
    ["VTTH Sơn", "003.009.002.565 ", "Carboline 134, CLear, Việt Nam", "Can", 1326389, 0, 100],
  ],
}

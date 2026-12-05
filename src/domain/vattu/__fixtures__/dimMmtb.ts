import type { SheetRows } from '../../piping/imports'

/**
 * DIM_MMTB of Linh's workbook: the header and sheet rows 154 (Dự án KXDVTH), 83
 * (returned, "Vị trí sử dụng/lưu kho" XDVTH, Dự án BAL2), 2 (not returned: issued to
 * Mã nhân viên + Tên người nhận; blank Mã VTTB), 7 (blank Mã VTTB, Dự án BB), 176
 * (Dự án FEM1) and 20 (Dự án BAL2).
 */
export const DIM_MMTB: SheetRows = {
  name: "DIM_MMTB",
  rows: [
    ["Phân loại", "Tổ sử dụng", "Mã VTTB", "Mã quản lý", "Tên vật tư", "Tên VTTH", "Model", "Hãng sản xuất", "Đơn vị", "Số lượng", "Số phiếu đề xuất", "Số yêu cầu xuất kho", "Số yêu cầu", "Bộ phận Sử Dụng", "Biên bản bàn giao", "Ngày nhận", "Ngày trả", "Mã nhân viên", "Tên người nhận", "Tổ sử dụng/Bộ phận sử dụng/ Kho Xưởng", "Dự án", "Facility", "Discipline", "Mô tả sử dụng", "Vị trí sử dụng/lưu kho", "Remark"],
    ["CCDC", "CAM", "002.005.010.042", "MC-05-04-7260", "Tời điện 0.3T", "Tời điện mini, model: KIO-300L, hãng: KIO Winch, xuất xứ: Đài Loan. Tải trọng kéo: 300kg, tải trọng thực: 300kg, chiều dài cáp: 60m, đường kính cáp: 5mm, chiều cao nâng hạ: 58m, tốc độ nâng: 15-20 m/phút", "KIO-300L", "KIO Winch", "Cái", 1, "0251/2022/YCDX-CPPJK06 (DVTH)", "", "", "XDVTH", "129/2026/TBTH", new Date('2026-03-03T00:00:00.000Z'), new Date('2027-03-31T00:00:00.000Z'), "MC004541", "Phạm Ngọc Trường", "", "KXDVTH", "", "", "", "X.DVTH", "20/09/2022"],
    ["CCDC", "CAM", "", "MC-05-1-024", "Xe xúc hạt mài", "Xe xúc hạt mài 650kg, Model: HSL-650-7, Huyndai, Korea, Công suất làm việc: 650 kg, Công suất tối đa 1.310 kg (2.888 lb); Trọng lượng xe khi làm việc  2.625 kg (5.787 lb); Động cơ: Kubota V203M Engine; Công suất tổng  32,5 kW (44,2 HP); Công suất thực tế  31,3 kW (42,6 HP), Tốc độ  2500 vòng/ phútNhật; Năm sản xuất:2009", "HSL-650-7", "Huyndai", "Set", 1, "", "", "", "XDVTH", "129/2026/TBTH", new Date('2026-03-03T00:00:00.000Z'), new Date('2027-03-31T00:00:00.000Z'), "MC004541", "Phạm Ngọc Trường", "TỔ CAM", "BAL2", "", "", "Xúc gom\n hạt mài", "XDVTH", ""],
    ["CCDC", "CAM", "", "MC-03-02-0098", "Manifold 110 psi", "Manifold 3” chứa khí nén  , áp suất 8 kg/cm2 (116 psi),  Số chế tạo 80-UA-7001-AC3N0-44 PTSC&MC/Viet Nam", "80-UA-7001-AC3N0-44", "PTSC&MC", "Cái", 1, "Hạng mục tự chế tạo", "", "", "XDVTH", "", "", "", "MC004541", "Phạm Ngọc Trường", "", "SXC2026", "", "", "", "DVTH", "CCDC tự chế XTBTH không quản lý theo BBH phương pháp quản lý dây AT"],
    ["CCDC", "CAM", "", "MC-03-2-002", "Bình chứa khí nén dung tích 1.84 m3", "Bình chứa khí nén chịu áp lực 10 Bar,  Số chế tạo: M-02, dung tích 1.84 m3", "", "", "Pcs", 1, "", "", "0020/2026/PYC-BB", "XDVTH", "339/2026/TBTH", new Date('2026-06-29T09:56:41.477Z'), new Date('2027-08-31T00:00:00.000Z'), "MC004541", "Phạm Ngọc Trường", "", "BB", "", "", "Cung cấp\n khí nén", "", "15/08/2022"],
    ["CCDC", "CAM", "002.005.007.048", "MC-05-5-2758", "Maní 8.5T", "Ma ní 8.5T, Model: A855, Hãng: Gunnebo, Xuất xứ: EU, có bu lông chốt ngoài", "", "Gunnebo", "Cái", 1, "", "", "0027/2026/PYC-FEM1", "XDVTH", "286/2026/TBTH", new Date('2026-05-25T14:28:59.580Z'), new Date('2026-08-31T00:00:00.000Z'), "MC000267", "Nguyễn Xuân Chỉnh", "TB5", "FEM1", "SXC2026", "", "", "Tổ TB5", "KVA11/TB5"],
    ["CCDC", "CAM", "002.001.021.066", "MC-04-02-3955", "Máy mài 125 (DMS)  dùng điện", "Máy mài góc 125mm, Metabo/ Germany.Model:WP 12-125 Quick, code: 603629000", "WP 12-125 Quick", "Metabo", "Cái", 1, "170/2021/YCDX-GL3", "", "", "XDVTH", "129/2026/TBTH", new Date('2026-03-03T00:00:00.000Z'), new Date('2027-03-31T00:00:00.000Z'), "MC004541", "Phạm Ngọc Trường", "", "BAL2", "", "", "", "", ""],
  ],
}

import type { SheetRows } from '../../piping/imports'

/**
 * FACT_Budget of Linh's workbook: the header and sheet rows 2-6.
 */
export const FACT_BUDGET: SheetRows = {
  name: "FACT_Budget",
  rows: [
    ["Mã dự án", "Phân loại", "Mã vật tư", "Mô tả", "Đơn vị", "Số lượng dự trù", "Ghi chú"],
    ["BB1_CPPTS", "VTTH", "003.001.004.105", "Đá mài dùi hợp kim (mũi doa hợp kim), loại mũi đuôi côn, đầu tròn, đường kính mũi đá 12mm, chiều dài mũi đá 25mm, chuôi 6mm, chiều dài cả chuôi 65mm, PN: 4007220047781: TC-BURRS RBF 1225/6 Z3 PLUS, PFERD/Germany", "Viên", 309.4],
    ["BB1_CPPTS", "VTTH", "003.010.018.077", "Giấy nhám A60, khổ rộng 4\", 50 yard/cuộn, Việt Nam/China", "Cuộn", 41.25333333333333],
    ["BB1_CPPTS", "VTTH", "003.010.018.022", "Giấy nhám A80, khổ rộng 4\", 50yard/cuộn, Việt Nam/China", "Cuộn", 206.26666666666668],
    ["BB1_CPPTS", "VTTH", "003.010.018.030", "Giấy nhám A100, khổ rộng 4\", 50yard/cuộn, Việt Nam/China", "Cuộn", 206.26666666666668],
    ["BB1_CPPTS", "VTTH", "003.010.018.068", "Giấy nhám cuộn A150, khổ rộng 150mm, 50yard/cuộn, Taiwan/China", "Cuộn", 113.44666666666666],
  ],
}

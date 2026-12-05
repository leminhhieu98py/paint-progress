/**
 * The 29 lines of Linh's sample request 2675-2026-YCDX-BB1 (CPP-TS DVTH)
 * (`ycdx2675.xml`), in file order: Mã VTTB and Đơn vị as the document has them.
 */
export const YCDX2675_LINES: ReadonlyArray<{ code: string; unit: string }> = [
  { code: "003.010.006.025", unit: "Cuộn" },
  { code: "002.001.037.672", unit: "Cái" },
  { code: "003.010.022.070", unit: "Tấm" },
  { code: "002.008.050", unit: "Cái" },
  { code: "003.010.029.002", unit: "Hộp" },
  { code: "002.004.014.111", unit: "M" },
  { code: "003.010.033.025", unit: "Cái" },
  { code: "003.013.008.016", unit: "Cái" },
  { code: "003.013.008.015", unit: "Cái" },
  { code: "003.013.008.012", unit: "Cái" },
  { code: "003.004.006.087", unit: "Cái" },
  { code: "003.004.006.037", unit: "Cái" },
  { code: "002.004.021.115", unit: "Bộ" },
  { code: "002.004.021.041", unit: "Bộ" },
  { code: "003.010.041.754", unit: "Cái" },
  { code: "003.010.018.022", unit: "Cuộn" },
  { code: "003.010.018.062", unit: "Cuộn" },
  { code: "003.010.018.068", unit: "Cuộn" },
  { code: "003.012.011.026", unit: "Bộ" },
  { code: "003.010.002.021", unit: "Cái" },
  { code: "003.010.014.014", unit: "Cái" },
  { code: "003.010.014.115", unit: "Cái" },
  { code: "003.010.003.066", unit: "Cuộn" },
  { code: "003.004.003.224", unit: "Cái" },
  { code: "010.009.016", unit: "Tấm" },
  { code: "002.002.003.105", unit: "Cái" },
  { code: "003.010.048.002", unit: "Kg" },
  { code: "003.010.023.122", unit: "Bộ" },
  { code: "003.010.022.088", unit: "Tấm" },
]

export const YCDX2675_CODES: readonly string[] = YCDX2675_LINES.map((l) => l.code)

import type { DayKey } from './types'

/**
 * Every message the Gói thầu functions raise (contract §2, AM-8, AM-10), in
 * one place: the client checks say exactly what the server would, and tests
 * compare against these instead of retyping Vietnamese. P0001 and 42501
 * texts reach the screen through `toError` unchanged, so a drift between
 * this table and 0055/0056 shows as two wordings of one rule.
 */

/** `to_char(d, 'DD/MM/YYYY')` (gt_day). */
const dmy = (day: DayKey): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`

/** gt_code_list: the first 20 codes, comma-separated, then ', …'. */
const codeList = (codes: string[]): string => codes.slice(0, 20).join(', ') + (codes.length > 20 ? ', …' : '')

/** A Σ weight as the server prints it: ×100, two decimals, decimal comma, no grouping. */
const pctText = (fraction: number): string => (Math.round(fraction * 100 * 100) / 100).toFixed(2).replace('.', ',')

export const GT_MSG = {
  // Caller checks (42501).
  configCaller: 'Chỉ admin được cấu hình gói thầu',
  progressCaller: 'Bạn không có quyền cập nhật tiến độ gói thầu này',

  // §2.1 Contractors and accounts.
  contractorNotFound: 'Không tìm thấy nhà thầu',
  contractorNameRequired: 'Nhập tên nhà thầu',
  contractorNameTooLong: 'Tên nhà thầu tối đa 200 ký tự',
  contractorDuplicate: (name: string) => `Nhà thầu «${name}» đã có`,
  contractorHasPackages: 'Nhà thầu đã có gói thầu, không xoá được; chuyển sang Ngưng hợp tác',
  contractorHasAccounts: 'Nhà thầu còn tài khoản, gỡ tài khoản trước khi xoá',
  accountNotFound: 'Không tìm thấy tài khoản',
  accountNotContractor: 'Tài khoản không phải tài khoản Nhà thầu',
  accountLinkedElsewhere: (contractor: string) => `Tài khoản đã gắn với nhà thầu «${contractor}»`,
  accountNotLinked: 'Tài khoản chưa gắn nhà thầu',
  accountOtherContractor: 'Tài khoản thuộc nhà thầu khác',

  // §2.2 Packages.
  packageNotFound: 'Không tìm thấy gói thầu',
  projectRequired: 'Chọn dự án',
  projectNotFound: 'Không tìm thấy dự án',
  contractorRequired: 'Chọn nhà thầu',
  contractorInactive: (name: string) => `Nhà thầu «${name}» đã ngưng hợp tác`,
  packageCodeRequired: 'Nhập mã gói',
  packageCodeTooLong: 'Mã gói tối đa 50 ký tự',
  packageCodeDuplicate: (code: string) => `Mã gói «${code}» đã có`,
  packageNameRequired: 'Nhập tên gói',
  packageNameTooLong: 'Tên gói tối đa 200 ký tự',
  packageDatesRequired: 'Chọn ngày bắt đầu và ngày kết thúc',
  packageEndBeforeStart: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu',
  packageStatusInvalid: 'Trạng thái không hợp lệ',
  editWindowRange: 'Số ngày được sửa phải từ 0 đến 30',
  packageContractorChange: 'Gói đã giao cho tài khoản của nhà thầu cũ, gỡ tài khoản trước khi đổi nhà thầu',
  packageStartAfterProgress: (first: DayKey) =>
    `Gói đã có tiến độ từ ngày ${dmy(first)}, ngày bắt đầu không được sau ngày đó`,
  packageHasProgress: 'Gói đã có tiến độ, chuyển trạng thái Hoàn thành thay vì xoá',
  copySameSource: 'Chọn gói nguồn khác gói đang cấu hình',
  copyTargetHasItems: 'Gói đã có hạng mục, chỉ sao chép vào gói chưa có hạng mục',
  copySourceEmpty: 'Gói nguồn chưa có hạng mục',

  // §2.3 Items and steps.
  parentNotFound: 'Không tìm thấy hạng mục cha',
  maxLevel: 'Hạng mục tối đa 4 cấp',
  parentHasWork: 'Hạng mục đã có zone / bước / tiến độ, không thêm hạng mục con được',
  itemNotFound: 'Không tìm thấy hạng mục',
  itemNameRequired: 'Nhập tên hạng mục',
  itemNameTooLong: 'Tên hạng mục tối đa 200 ký tự',
  itemNameDuplicate: (name: string) => `Tên hạng mục «${name}» đã có ở cùng cấp`,
  itemWeight: 'Tỉ trọng phải lớn hơn 0% và không quá 100%',
  itemHasChildren: 'Hạng mục có hạng mục con, không gắn bản vẽ / bước được',
  leafRequired: 'Thiếu cấu hình hạng mục lá',
  badLeaf: 'Dữ liệu không hợp lệ (leaf)',
  modeInvalid: 'Loại hạng mục không hợp lệ',
  modeLocked: 'Hạng mục đã có tiến độ, không đổi loại được',
  drawingNotFound: 'Không tìm thấy bản vẽ',
  itemDrawingLocked: 'Hạng mục đã có zone trên bản vẽ khác, gỡ zone trước khi đổi bản vẽ',
  areaInvalid: 'Diện tích không hợp lệ',
  badSteps: 'Dữ liệu không hợp lệ (steps)',
  stepsRequired: 'Hạng mục cần ít nhất một bước',
  stepsTooMany: 'Tối đa 20 bước cho một hạng mục',
  stepNameRequired: 'Nhập tên bước',
  stepNameTooLong: 'Tên bước tối đa 100 ký tự',
  stepNameDuplicate: (name: string) => `Tên bước «${name}» bị trùng`,
  stepColorInvalid: (name: string) => `Màu của bước «${name}» không hợp lệ`,
  stepColorDuplicate: (name: string, other: string) => `Màu của bước «${name}» trùng với bước «${other}»`,
  stepWeightInvalid: (name: string) => `Tỉ trọng bước «${name}» không hợp lệ`,
  stepsSum: (sum: number) => `Tổng tỉ trọng các bước phải bằng 100% (đang là ${pctText(sum)}%)`,
  stepNotFound: 'Không tìm thấy bước',
  stepHasProgress: (name: string) => `Bước «${name}» đã có tiến độ, không xoá được`,
  stepOrderLocked: 'Hạng mục đã có tiến độ: không đổi thứ tự bước, chỉ thêm bước mới ở cuối',
  siblingsChanged: 'Danh sách hạng mục đã thay đổi, tải lại rồi thử lại',
  itemHasProgress: 'Hạng mục đã có tiến độ, không xoá được',

  // §2.4 Drawings and zones.
  drawingNameRequired: 'Nhập tên bản vẽ',
  drawingNameTooLong: 'Tên bản vẽ tối đa 200 ký tự',
  drawingNameDuplicate: (name: string) => `Tên bản vẽ «${name}» đã có trong gói`,
  drawingSizeInvalid: 'Kích thước bản vẽ không hợp lệ',
  drawingPageInvalid: 'Trang bản vẽ không hợp lệ',
  drawingHasProgress: (codes: string[]) => `Bản vẽ có zone đã có tiến độ, không xoá được: ${codeList(codes)}`,
  drawingHasZones: 'Bản vẽ đã có zone, chỉ sao chép vào bản vẽ chưa có zone',
  deckNotFound: 'Không tìm thấy sàn',
  deckNoDrawing: 'Sàn chưa có bản vẽ',
  cellCodesUnusable: (codes: string[]) => `Mã ô không dùng được làm mã zone: ${codeList(codes)}`,
  drawingNoImage: 'Bản vẽ chưa có ảnh, tải ảnh lên trước',
  badZones: 'Dữ liệu không hợp lệ (zones)',
  zonesTooManyOnDrawing: 'Tối đa 2000 zone trên một bản vẽ',
  zoneCodeRequired: 'Nhập mã zone',
  zoneCodeTooLong: 'Mã zone tối đa 30 ký tự',
  zoneCodeDuplicate: (code: string) => `Mã zone «${code}» bị trùng`,
  zoneGeometryInvalid: (code: string) => `Toạ độ zone «${code}» không hợp lệ`,
  zoneAreaInvalid: (code: string) => `Diện tích zone «${code}» không hợp lệ`,
  badZoneId: (code: string) => `Zone ${code}: Dữ liệu không hợp lệ (id)`,
  zoneNotOnDrawing: (code: string) => `Zone «${code}» không thuộc bản vẽ này`,
  zoneLeafOnly: (code: string) => `Zone «${code}»: chỉ gán cho hạng mục lá của gói`,
  itemOnOtherDrawing: (name: string) => `Hạng mục «${name}» đã gắn với bản vẽ khác`,
  zonesLocked: (codes: string[]) =>
    `Các zone đã có tiến độ không được xoá, gộp, sửa hình hoặc đổi hạng mục: ${codeList(codes)}`,

  // §2.5 Progress (0056).
  workDateRequired: 'Chọn ngày thi công',
  workDateFuture: 'Ngày thi công không được sau hôm nay',
  workDateBeforeStart: (start: DayKey) => `Ngày thi công không được trước ngày bắt đầu gói (${dmy(start)})`,
  /** A window of 0 days is "today only" (AM-12). */
  window: (days: number) => (days === 0 ? 'Chỉ được nhập tiến độ ngày hôm nay' : `Chỉ được nhập trong ${days} ngày gần nhất`),
  latest: (label: string, day: DayKey) => `${label} đã có cập nhật ngày ${dmy(day)}`,
  packageDone: 'Gói đã hoàn thành, chỉ admin được cập nhật tiến độ',
  noteTooLong: 'Ghi chú tối đa 1000 ký tự',
  zonesRequired: 'Chọn ít nhất một zone',
  zonesTooMany: 'Tối đa 500 zone một lần',
  zoneNotFound: 'Không tìm thấy zone',
  zonesOneItem: 'Các zone phải cùng một hạng mục',
  zoneUnassigned: (code: string) => `Zone ${code} chưa gán hạng mục`,
  itemIsPercent: (name: string) => `Hạng mục «${name}» cập nhật theo %, không cập nhật theo zone`,
  stepNotOfItem: 'Bước không thuộc hạng mục này',
  noChanges: 'Không có thay đổi nào để lưu',
  itemIsZones: (name: string) => `Hạng mục «${name}» cập nhật theo zone, không nhập % được`,
  badPcts: 'Dữ liệu không hợp lệ (pcts)',
  badStepId: 'Dữ liệu không hợp lệ (step_id)',
  pctMissing: (step: string) => `Thiếu % của bước «${step}»`,
  pctRange: (step: string) => `% của bước «${step}» phải từ 0 đến 100`,
  pctOrder: (step: string, previous: string) => `% ${step} không được lớn hơn % ${previous}`,
  /** Also the answer for an event of a package the caller cannot read (AM-12). */
  eventNotFound: 'Không tìm thấy lần cập nhật',
  eventUndone: 'Lần cập nhật này đã được hoàn tác',
  undoLatestZone: 'Chỉ hoàn tác được lần cập nhật gần nhất của zone',
  undoLatestItem: 'Chỉ hoàn tác được lần cập nhật gần nhất của hạng mục',
  /** A window of 0 days is "today only", as for entry (AM-12). */
  undoWindow: (days: number) =>
    (days === 0 ? 'Chỉ hoàn tác được cập nhật ngày hôm nay' : `Chỉ hoàn tác được cập nhật trong ${days} ngày gần nhất`),
  zoneChanged: 'Zone đã thay đổi, tải lại rồi thử lại',
  itemChanged: 'Hạng mục đã thay đổi, tải lại rồi thử lại',

  // A unique violation that wins a race past the function's own check (23505).
  uniqueContractor: 'Nhà thầu này đã có',
  uniquePackage: 'Mã gói này đã có',
  uniqueZone: 'Mã zone bị trùng',

  // Client-only (GT-DRW-6).
  prorateBelowManual: 'Tổng m² nhỏ hơn diện tích các zone nhập tay',
} as const

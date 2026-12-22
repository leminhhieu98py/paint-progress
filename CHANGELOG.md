# Changelog

All notable changes to Construction Management are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Each release below is one batch of customer feedback: specified, built on its
own branch, verified against the development Supabase project, and deployed to
production by the owner. **Database migrations are listed per release and must
reach production before the app that needs them.**

## [5.1.0] - 2026-12-22

Linh's Rv9 feedback of 22/12/2026: a Gói thầu item that already has data can
be deleted, each drawing of a deck has its own work steps, the Sàn screen
chooses the work before the deck, a deck of unweighted works shows its real
%, and cells and zones can have any shape. Steps are called "bước" instead of
"lớp". **Three database migrations, `0065` to `0067`; no Edge Function
change. They must reach production before the app.** Deploy in this order,
off-shift: `0065` → `0066` → `0067` in one push → the app at once after.
A 5.0.0 tab left open in between shows wrong figures on a deck with several
drawings and refuses some saves, but deletes nothing (see Operational): tell
every GS and admin to reload once the app is out.

### Added

Sàn:

- **Steps per drawing**: on a deck with two or more drawings, "Các bước thi
  công" (A3.2) has a "Bản vẽ" select beside the work and edits that
  drawing's own names, colours, weights and order; the other drawings keep
  their steps, progress and %. "Chép từ bản vẽ khác" loads another
  drawing's steps as a draft; a step of the same name keeps its progress.
  A new drawing starts with the steps of the deck's first drawing that has
  some, and the first save in a work fills the drawings that have none.
- **"Công việc" select** on the user's Sàn screen (in the filter sheet on a
  phone), before "Sàn": every work the account can see, in order, manual
  and uncounted ones included. It opens on the first work that counts, then on
  the last one chosen in the browser tab. "Sàn" lists the decks of that
  work.
- **Free shapes**, in the Sàn editor (admin and Giám sát) and the Gói thầu
  zone editor: "Vẽ tự do" draws a cell point by point, 3 to 40 points (click
  the first point, double-click or Enter closes it, Backspace takes the last
  point back, Esc cancels). Its key, P, works only while "Hiệu chỉnh ô" ("Hiệu
  chỉnh zone" in Gói thầu) is on. Area, taps, colours, hatching, labels and
  the pictures in the Excel follow the real shape, and copies between Sàn and
  Gói thầu keep it. A drawn shape is not edited point by point: delete it and
  draw it again. Only rectangles can be merged.
- **"Hút cạnh"**, on by default: what is drawn snaps to the cells already
  there; off, nothing snaps. Holding Alt inverts it.
- **Share by area on a drawing the Giám sát draws**: the admin may choose
  "Theo diện tích vẽ" with a "Tổng khối lượng". The server shares the total
  over the cells by drawn area on every save, and the GS types none. Switched
  on over a drawing the GS already drew, it shares out the quantities typed
  before too; only cells the admin types afterwards keep theirs. Quantities
  and % of the cells already drawn move until the drawing is complete; the
  dialog says so. Typed quantities stay the default.

Gói thầu:

- **Deleting an item with data**: the bin first lists what goes with the item
  and its sub-items (zone progress, progress updates, manpower, overtime,
  hours, issue lines, plans, plan zones, paint systems) and asks for the item's exact
  name. See Changed for what stays.

### Changed

What changes for decks and packages already in use:

- **One step card per drawing**: on a deck with two or more drawings, the
  Sàn screen under "Tất cả" shows a ring and step rows for each drawing
  instead of one card for the deck. A deck with one drawing looks as
  before.
- **Every existing drawing keeps its figures**: the first drawing keeps the
  deck's steps, every other one gets a copy, and progress, plan zones and
  KPI plans move to it. The move itself changes no deck, work or project %;
  what does change on screen is in the other points here.
- **Steps by name**: where a deck is read as a whole (KPI, Năng suất,
  forecast, Excel, the plan's step select), the steps of its drawings are
  grouped by name. A step a drawing does not have is left out there, not
  counted as 0%.
- **One % per work**: "Tiến độ sàn" and the % beside each deck on the Sàn
  screen are the deck's % in the chosen work, no longer its average over
  the works.
- **Decks in no work** are listed for viewers and for a Giám sát given every
  work of the project, under "Chưa thuộc công việc", to look at only.
- **Decks of unweighted works show their real %** (scaffolding, for example)
  instead of 0,00%: the average over their works, by the deck's weight in
  each. They still add nothing to the project %.
- **What an item delete takes**: the item, its sub-items, steps, plans and
  paint systems, and their progress, manpower, overtime and issues. The
  zones stay on the drawing, unassigned and without progress; the stock
  rises again by what had been issued. It cannot be undone; the audit log
  keeps the counts.
- **No overlap**: a new or reshaped cell or zone that overlaps another by
  more than rounding is refused, on screen and by the server, with the
  other one named. Overlaps stored before stay, and their drawings can
  still be saved.
- **A save of steps over a list somebody else changed is refused** ("Danh
  sách bước đã thay đổi, tải lại rồi thử lại"): it used to delete the steps
  the other person had added.
- **Excel**: "Cộng" counts a step over the drawings that have it, and the
  plan sheet lists each drawing's own steps.
- **Wording**: "Cấu hình lớp sơn" is "Các bước thi công", and "lớp" as a work
  step reads "bước" on Sàn, KPI, the admin screens, the Sàn Excel and Gói
  thầu's KPI, plan and progress; the progress view offers "Một bước" and "So
  sánh hai bước". Vật tư and Hệ sơn keep "lớp"; step names typed by users are
  not touched.

### Fixed

- **Detected cells no longer overlap** (5.0.0 and earlier): "Tự động dò"
  could return neighbours that overlapped slightly.
- **Edits made while a save or a reload was under way** were lost in the
  cell editor (5.0.0 and earlier). During a save they are now refused with a
  message; those made during a reload stay on screen, unsaved.
- **Saving cells right after a drawing's total changed** (5.0.0 and earlier)
  could store shares of the old total.
- **Deleting a drawing** now says that its steps, KPI plan and plan zones go
  with it.
- **A reload of the cells that fails** no longer blocks saving until the deck
  is opened again: the cells stay, and the next save reads them again first.
- **"Vẽ ô" on the Sàn screen** follows what the admin changes in the drawing
  meanwhile, closes with a message when the drawing can no longer be opened,
  and no longer reacts to a tap beside it while something is unsaved. If the
  admin switches "Cho Giám sát tự vẽ ô" off, it says so and saves nothing,
  but keeps what is drawn; "Kiểm tra lại" there asks whether it is back on.
- **Unsaved steps**: the back button, "Huỷ" and choosing another drawing or
  work ask before they are dropped. The side menu, the browser's Back and
  closing the tab do not ask.
- **Card codes** no longer repeat on the admin deck page: "Bản vẽ" is A3.9
  and "Tỷ trọng bản vẽ" A3.10.
- **The steps table** stays usable at tablet width: it scrolls sideways
  instead of squeezing the step names.
- **A drawing name typed while its file is read** (Gói thầu upload) is kept.
- **A deck name or code typed but not saved** survives the page's other
  saves.
- **Undoing a percent save of an item deleted at the same moment** is
  refused; it used to answer as if it had worked.

### Security

- Clients can no longer write `deck_stages`: steps are saved only by
  `save_layout_stages` (admin). `gt_item_delete_impact` and `gt_delete_item`
  are the admin's.

### Database

- `0065_layout_stages.sql` — `deck_stages.layout_id`, unique by work, drawing
  and position; the copies for second and later drawings, with a proof that
  every cell, plan zone and KPI plan still stands at a step of the same
  position and name; triggers that keep them on a step of their own
  drawing; `save_layout_stages`.
- `0066_free_shapes.sql` — `cells.poly` and `gt_zones.poly` (null is the
  rectangle) and `deck_layouts.gs_area_split`; the shape checks and the
  overlap rule in `save_layout_cells` and `gt_save_zones`;
  `create_deck_layout` and `update_deck_layout` gain a defaulted parameter;
  the three copy functions carry the shapes. No existing row is rewritten.
- `0067_goithau_delete_item.sql` — `gt_item_delete_impact`, and
  `gt_delete_item` with a defaulted `p_confirm_name`: without the name, an
  item with data is refused as before.

### Operational

Deploy order above; no Edge Function to redeploy. Before the push run the
read-only query for 5.1.0 in `supabase/README.md`: its second count must be
0. Every migration ends in a self-verifying block with rolled-back probes and
sets a 10 s `lock_timeout`. `0065` holds writes to the deck tables, and every
access to the steps, until it commits; `0066` holds every read and write of
`deck_layouts`, `cells` and `gt_zones`. If the tables stay busy for about
20 s a migration stops with nothing changed: push again when it is quieter.

A 5.0.0 tab left open after the migrations, until it reloads:

- A deck with one drawing works as before, except saving its steps.
- A deck with several drawings shows each step once per drawing, a wrong %
  and the cells of later drawings as not started; the stored progress is
  right. A GS tap on those cells is refused with a text that reads like a
  network fault.
- Saving steps is refused, and nothing is deleted. Saving cells or zones is
  refused on a drawing where a free shape or the share by area is in use,
  and on a new overlap. So is saving a plan zone or a KPI window on a second
  or later drawing with a step of the first one.

`supabase/verify_schema.sql` changes rows 26 and 56 and gains rows 64–66: 66
rows, all `PASS` once the three migrations are applied.

### Known issues

- Drawing, weight and step changes are not sent by realtime: open GS and
  admin deck screens read them again on reconnect and when the tab is shown
  again.

## [5.0.0] - 2026-12-18

Linh's Rv8 feedback of 17/12/2026 in one release, in two parts. Gói thầu:
the Giám sát enters data like the Nhà thầu, admin names leave the history,
Tiến độ takes the layout of the GS deck screen with filled plan zones and a
plan list, every progress update records its waste hours, Kế hoạch moves
into KPI, Nhân lực opens on a chart, receipts and issues take many lines,
and the Excel downloads without a date dialog. A package now has eight tabs
for the admin (Tổng quan · Tiến độ · KPI · Nhân lực · Năng suất · Vật tư ·
Lịch sử · Cấu hình) and six for every other role (no Lịch sử, no Cấu
hình). Sàn: a deck holds one or more drawings ("bản vẽ", e.g. "Mặt trên",
"Mặt dưới"), each with its own image, quantity and cells, weighted per
work; every existing deck becomes one drawing and reads exactly as before.
A major version because the Sàn data model changes. **Four database
migrations, `0061` to `0064`; no Edge Function change. They must reach
production before the app.** Deploy in this order: `0061` → `0062` →
`0063` → `0064` → the app, `0063` off-shift. Between the migrations and the
app the 4.1.0 app keeps reading correctly, the Nhà thầu's Gói thầu entry
and the GS's Sàn progress entry keep working, and a few admin actions on
Sàn are refused with a message until the 5.0.0 app ships (see
Operational). The 5.0.0 app calls the functions of `0062` and `0064` and
reads the drawings of `0063`, so it ships last.

### Added

Gói thầu:

- **Giám sát entry**: a GS of the package's project gets the Nhà thầu's
  entry rights: progress and its undo, manpower, receipts and issues, with
  the same limits (an active package only, the "Số ngày được sửa" window, a
  Hoàn thành package for the admin only). The server checks it
  (`gt_is_progress_writer` and the 11 entry functions); Lịch sử and the
  ledgers show the GS's name.
- **Giờ hao phí**: the zone, multi-zone and percent dialogs ask for "Giờ
  hao phí" (required, 0 = none) and, above 0, a "Lý do hao phí" from the
  same list as Sàn. A multi-zone save splits the hours over its zones by
  area share (1 h over three equal zones: 0,33 / 0,34 / 0,33), so undoing
  one zone removes only its share; a percent save keeps them on its first
  event. Waste does not change giờ/m². It shows in "Thông tin nhanh" (the
  day and the total to that day), as a "Giờ hao phí" column in Năng suất,
  and in the Excel. The server requires a reason whenever the hours are
  above 0.
- **Plan zones on Tiến độ**: with "Kế hoạch" on, plan zones are drawn
  filled like Sàn plans (cells that reached the step solid in the zone
  colour, the rest faint with a dashed outline, labels when a step is
  chosen in "Bước kế hoạch"), and the rail lists them under "Kế hoạch"
  (colour, name, step, dates, done / plan m², %), rows highlighted on hover
  and keyboard focus. A row opens "Zone kế hoạch · <tên>" (step, dates,
  plan and done m², %, its zones), read-only; the admin also gets "Mở trong
  trình vẽ", "Cập nhật cả zone kế hoạch lên lớp này" and "Xoá".
- **Màu biểu đồ KPI** per package (Cấu hình, package card, "Kế hoạch" and
  "Thực hiện", "Màu mặc định" resets them), used by KPI and the Tổng quan
  KPI chart.
- **KPI leaf facts**: "Kế hoạch đến hôm nay: 12.785,09 m² · 51,61%" and
  "Thực hiện: 4.932,83 m² · 19,91%", the % against the total planned m² of
  the leaf's steps.
- **Nhân lực theo ngày** (Recharts, loaded on demand): stacked bars per role
  in the role's colour, people per day (day and night shifts summed,
  overtime excluded), from the package start to its end (or the last
  entered day when later or without an end); filters Hạng mục, Ca and Loại
  nhân lực (Trực tiếp, Gián tiếp or chosen roles); a legend click hides a
  role. Every role gets a colour ("Màu" in Vai trò nhân lực), by default
  from a fixed palette in role order, existing roles included.
- **Hạng mục hiển thị** in the manpower entry card hides leaf cards for
  display only, remembered per user and package; a hidden leaf keeps its
  stored figures when the sheet is saved.
- **Multi-line slips**: "Thêm phiếu nhận" / "Thêm phiếu xuất" open a slip
  with Ngày, Số phiếu, Ghi chú (an issue also one Hạng mục or "Chung cả
  gói") and any number of lines (Vật tư, Số lượng; an issue also Lớp when
  the paint needs it). The slip saves whole or not at all: a bad line or a
  line over stock refuses it with the line named ("Dòng 2: …"), and the
  same material twice is refused. The ledgers keep one row per line,
  edited ("Sửa dòng phiếu nhận" / "Sửa dòng phiếu xuất") and deleted per
  line; Sổ xuất shows Số phiếu.
- **Ledger totals**: the "Vật tư" filter of Sổ nhận and Sổ xuất takes many
  materials, and a table under the ledger gives the total per material
  (Vật tư, Tổng, ĐVT).
- **Kiểm soát sơn**: column "KL thi công (m²)" after Sơn (KL hoàn thành ×
  hệ số / 100, KL hoàn thành without a coefficient); the "Cộng" row gives
  the weighted LF lý thuyết.
- **Năng suất (giờ/m²)** column right after "m² tương ứng" in the Tổng quan
  tree.
- **Excel**: the Tổng quan sheet ends with one picture per Theo zone
  drawing in today's progress colours (as the Tiến độ canvas), titled
  "<tên bản vẽ> — <hạng mục>" ("Không tải được bản vẽ" when it cannot be
  painted); a new sheet "Hao phí" (Ngày, Hạng mục, Zone / %, Giờ hao phí,
  Lý do, Người cập nhật); a "Giờ hao phí" column in Năng suất. 13 sheets.

Sàn:

- **Many drawings per deck**: the deck screen's "Bản vẽ" card adds,
  edits, reorders (drag), uploads and deletes drawings. Each has "Tổng
  khối lượng" and "Cách chia": "Theo diện tích vẽ" (as before), "Chia đều"
  or "Nhập tay"; a cell typed by hand keeps its quantity in every mode and
  the other cells share the rest. Cell codes are unique per drawing (R1C1
  may exist on both faces). New images are stored at
  `{projectId}/{deckId}/{layoutId}.png`.
- **Tỷ trọng bản vẽ** per work, next to the stage weights: "Tỷ trọng (%)"
  per drawing, saved only when they sum to 100% ("Tổng tỷ trọng các bản vẽ
  phải bằng 100%"). Deck % = Σ weight × drawing %; project % follows. A new
  drawing takes its quantity share and scales the others down; deleting one
  scales the rest back to 100%; a drawing with no quantity gets 0. Every
  weight change first warns "% sàn sẽ thay đổi".
- **GS draws cells** on a drawing marked "Cho Giám sát tự vẽ ô": a GS of a
  work containing the deck opens "Vẽ ô" (screens from 1024 px wide) and
  draws, splits and types cell quantities, within "Khối lượng trần" (the
  server refuses more); the drawing's quantity is then the sum of the GS's
  cells. A GS can neither delete nor reshape a cell that has progress (the
  server refuses it). Turning the right off keeps every cell and quantity.
- **Drawing picker** on the GS screen and the admin deck progress panel of
  a deck with two or more drawings: the drawing names and "Tất cả" (every
  drawing stacked, each under its name, all tappable), remembered per deck
  for the browser tab. "Bản vẽ" (Tổng, Đã làm, Tiến độ) and "Cả sàn" (Tổng,
  Đã làm, Tiến độ (theo tỷ trọng)) stay visible in every view.
- **Copy both ways**: Gói thầu "Sao chép từ sàn" picks "Bản vẽ của sàn";
  Sàn "Sao chép từ gói thầu" picks a package and a Theo zone drawing and
  creates a drawing with its image and its zones as cells (quantity = zone
  area), no progress.
- **Plans and KPI per drawing**: plan zones belong to one drawing; on a
  deck with two or more drawings the KPI plan has one row per stage and
  drawing ("<sàn> · <bản vẽ> · <công đoạn>") and the deck sums them. Every
  m² figure (KPI m²/day, remaining m², forecast, pie, Today, reports) sums
  the drawings.
- **Reports** (Excel and the project report): one picture and one block per
  drawing, titled with its name; deck rows show the weighted %; on a deck
  with several drawings a code reads "<bản vẽ> · <mã>" in reports, history
  and exports.
- **Deleting a drawing** with progress asks to type its exact name and says
  how many cells have progress and how many labour and waste hours are
  logged on it; all of them are deleted with it and the deck % is
  recalculated. Replacing an image keeps cells and progress.

### Changed

What changes for packages, decks and screens already in use:

- **Tabs**: Kế hoạch is part of KPI (KPI card on top, the plan table below;
  `ke-hoach` opens KPI). Lịch sử and Cấu hình are the admin's only: tabs,
  the phone "Thêm" list and in-app links are hidden, and their addresses
  redirect to Tổng quan; undo stays in the zone and percent dialogs. Phone
  tab bar: Tiến độ, Nhân lực, Vật tư, Tổng quan for the Nhà thầu and the
  GS; Tổng quan, Tiến độ, KPI, Vật tư for everyone else.
- **No admin names in Gói thầu**: the server no longer stores the admin's
  name on progress, undo or any stamped row, and an admin edit keeps the
  name of the person who wrote the row before. `0061` clears every stored
  admin name (and gives an admin's last edit back to a non-admin creator).
  A missing name reads "-" for every viewer, admin included; the Lịch sử
  people filter groups them under "-". `gt_audit_log` keeps its actor
  names.
- **"Nhật ký cấu hình"** leaves Cấu hình (the audit table and trigger
  stay). **"Nhật ký nhân lực"** is the admin's only.
- **Tiến độ** follows the GS deck screen: the drawing card on the left
  (Bản vẽ, Hạng mục, the "Kế hoạch" switch, Theo % items under it), a rail
  on the right ("Tiến độ theo hạng mục", the step roll-up, "Thông tin
  nhanh" with a date picker, the plan list); one column on a phone, drawing
  first. The step colour key under the drawing is gone; plan zones moved
  here from Kế hoạch.
- **KPI**: the x-axis spans only the plans of the leaves in scope, extended
  by later actuals; "thực tế" reads "thực hiện".
- **Nhân lực**: the chart comes first; the entry card stays hidden until
  "Cập nhật nhân lực" (a missing day or an admin log edit opens it on that
  date and shift).
- **Vật tư**: four sub-tabs (Tổng hợp, Kiểm soát sơn, Sổ nhận, Sổ xuất);
  Tổng hợp is one "Bảng vật tư" for every material, SL còn phải cấp =
  max(0, PMC dự kiến cấp − Đã nhận); Thinner sits under Kiểm soát sơn; old
  `?muc=` links open Tổng hợp. Ledgers: "Nơi dùng" reads "Hạng mục", "Bước"
  is gone.
- **LF thực tế shows negative values** (example: Coat 3 at −5,36%),
  reverting the 4.1.0 rule (B4) that showed "-" below 0; it is blank only
  when nothing was issued.
- **Tổng quan**: chips "m² quy đổi", "Zone đang thi công" and "Zone hoàn
  thành" and the tree's "Loại" column are gone; "m² quy đổi" reads "m²
  tương ứng" (screen, Năng suất, Excel); "Bản vẽ" reads "Tiến độ". Left:
  the tree, Tiến độ, the KPI chart, the Nhân lực chart, a read-only Bảng
  vật tư; right: the step roll-up and Thông tin nhanh. From 768 px the two
  columns stay side by side; tables keep each row on one line and scroll
  inside their card.
- **Xuất Excel** downloads at once, from the package start (or the earliest
  data, if earlier) to today; the "Khoảng ngày" dialog is gone. Sheets
  "Năng suất theo ngày" and "Lịch sử" are dropped. File name as before.
- **"Sao chép cấu hình từ gói khác"** also copies the KPI colours and the
  role colours.
- **Every existing deck** becomes one drawing (its drawing name, or "Bản vẽ
  1"), with its image, quantity and cells, at weight 100% in every work:
  every %, history and effort figure reads as before. No tool merges decks
  that were split by face before.
- **Saving a drawing's cells** is one server transaction scoped to that
  drawing (`save_layout_cells`), where it was three client steps over the
  whole deck.

### Fixed

- **Gói thầu progress writes** (from 4.0.0): `gt_set_zone_steps` and
  `gt_set_item_pcts` now check that the caller may write before looking up
  any zone or item (nothing was exposed: the package had to be readable).
- **Sàn Excel report** (4.1.0 and earlier): the deck sheet's drawing,
  anchored at column H, covered the history's columns H–N; it now starts
  at column O, the pie past it, and "Mã ô" is wider on decks with several
  drawings.
- **`supabase/verify_schema.sql`** (4.1.0 and earlier) left
  `_verify_effort`, `_verify_deadline` and `_verify_employees` behind after
  a run; it now drops every helper it creates.

### Security

- Gói thầu entry (progress, undo, manpower, receipts, issues, both slip
  functions) admits the admin, a Nhà thầu given the package and now a GS of
  its project; configuration stays the admin's. Admin names are not stored
  (above).
- `deck_layouts` and `work_layouts` are read through one SELECT policy
  each; clients have no write grant (every write is a security definer
  function of `0064`). Client INSERT, UPDATE and DELETE on `cells` are
  revoked: cells are written only by those functions and by cascades. A GS
  draws only on a drawing that allows it, of a deck in one of his works,
  within its ceiling, never over a cell with progress.
- The legacy drawing and area columns of `decks` are frozen for clients
  (`decks_guard_layout_columns`). Storage: `drawings_admin_all` is replaced
  by admin read, delete, insert and update, the last two only on
  `{projectId}/{deckId}/{layoutId}.png`, so a stored deck image can no
  longer be overwritten at its old path.

### Database

- `0061_goithau_rv8_schema.sql` — waste hours and reason on both event
  tables, the package KPI colours (`gt_packages_v` re-created with them
  appended), a colour per role (default from the palette by order,
  backfilled), the slip of a receipt or issue line and an issue's slip number, the view
  `gt_manpower_role_days`, `gt_actor_name()` and `gt_stamp()` replaced
  (no admin names), and the admin-name backfill.
- `0062_goithau_rv8_rpcs.sql` — GS entry in `gt_is_progress_writer` and the
  9 entry functions; waste on `gt_set_zone_steps` / `gt_set_item_pcts` (2
  defaulted parameters), `gt_save_role` colour (1 defaulted parameter),
  `gt_save_package_kpi_colors`, the slip functions `gt_save_receipt_slip`
  and `gt_save_issue_slip`; `gt_copy_config` also copies the colours.
- `0063_deck_layouts_schema.sql` — the tables `deck_layouts` and
  `work_layouts`, `layout_id` on `cells`, `zones` and `stage_plans`
  (`stage_plans` keyed by stage and drawing), `cells.qty_manual`, codes
  unique per drawing, the seed, fill, guard and weight triggers, RLS, the
  storage policies, and one drawing per existing deck with a proof that
  every deck's cells and areas are unchanged.
- `0064_deck_layouts_rpcs.sql` — the 11 functions: drawings (create,
  update, image, reorder, impact, delete), weights, `save_layout_cells`,
  `copy_gt_drawing_to_deck`, `duplicate_deck` (with its drawings) and
  `gt_copy_deck_zones` (a drawing to copy, defaulted).

### Operational

Deploy order above, `0063` off-shift; no Edge Function to redeploy. Every
migration ends in a self-verifying block with rolled-back probes that
impersonate callers, and sets a 10 s `lock_timeout`: a busy table fails the
migration instead of queueing behind field writes. Between the migrations
and the 5.0.0 app:

- Keeps working in the 4.1.0 app: every read, the Nhà thầu's Gói thầu
  entry (every 4.1.0 function signature stays callable; new parameters
  have defaults, so waste is 0), the GS's Sàn progress entry, the admin's
  Gói thầu configuration, creating decks and zones and adding a deck to a
  work (seed and fill triggers). Clearing a KPI override on Sàn still
  works; after the deploy a 4.1.0 tab left open clears it for every
  drawing of that stage (retype to recover).
- Refused with a message until the 5.0.0 app: admin drawing upload, cell
  geometry and deck area edits on Sàn, deck duplication's drawing copy, and
  saving a KPI plan window on Sàn. GS entry in Gói thầu exists only in the
  5.0.0 app.

Locks while each migration runs, until it commits: `0061` alters six `gt_`
tables (Gói thầu reads and writes of them wait, briefly); `0063` locks
`decks` and `work_decks` (SHARE ROW EXCLUSIVE: reads go on, writes wait)
and alters `cells`, `zones` and `stage_plans`, so reads of them and GS
progress saves wait until it commits. `0063` rewrites every `cells` row
once: open GS screens receive one realtime UPDATE per cell, and its run time
grows with the number of cells. `0062` and `0064` only create and replace
functions.
`supabase/verify_schema.sql` widens rows 56 (44 write functions, 48
executable) and 57 (the two KPI colour columns), changes rows 17 (the
`cells_fill_layout` trigger) and 23 (five drawings storage policies), and
gains rows 59–63 (`0061`, `0062`, `0063` schema, `0063` storage, `0064`):
63 rows, each `FAIL` until its migrations are applied. A `begin … rollback`
dry run did not catch a statement that needs a transaction block: `db push`
runs a file as one transaction without one, so the migrations set
`lock_timeout` and take the deck lock inside `do` blocks.

### Known issues

- Drawing and weight changes are not sent by realtime: open GS and admin
  deck screens read them again on reconnect and when the tab is shown
  again.
- Still open from 4.1.0: "Cập nhật cả zone kế hoạch lên lớp này" has no
  server-side raise-only check.

## [4.1.0] - 2026-12-16

Linh's "Gói thầu" module, phases 2 and 3 in one release: the plan of every
step (Kế hoạch) with plan zones on the drawings, plan against actual (KPI),
the daily manpower sheet (Nhân lực), productivity and a completion forecast
(Năng suất), and the paint and materials of a package (Vật tư: materials,
paint systems, receipts, issues and stock control), plus a full Excel report
over a date range. Sơn & vật tư, announced for 4.2.0, ships here. A package
now has nine tabs: Tổng quan · Tiến độ · Kế hoạch · KPI · Nhân lực · Năng
suất · Vật tư · Lịch sử · Cấu hình. The admin configures and plans; the Nhà
thầu of an active package enters manpower, receipts and issues and reads the
rest; the GS, the Visitor and the Thủ kho read. **Four database migrations,
`0057` to `0060`; no Edge Function change.** Deploy in this order, each step
safe for the app already deployed: `0057` → `0058` → `0059` → `0060` → the
app. All four are additive, so the 4.0.0 app keeps working on them
(`gt_save_package`, `gt_copy_config` and `gt_delete_item` keep their
signatures; `gt_packages_v` only appends columns). The 4.1.0 app reads the
tables and views of `0057` and `0059` and calls the functions of `0058` and
`0060`, so it ships last.

### Added

- **Kế hoạch** (the admin edits, every other role reads): for each leaf
  item, the start, end and planned m² of each step, saved per step as in the
  Sàn plan table. A blank area means the step's remaining area at the start
  and reads "Còn lại (N m²)"; 0 means no planned area. The plan is spread
  evenly over every calendar day, Sundays and holidays included. One plan,
  edits overwrite it (no baseline); a plan that ends after the package end
  saves with a warning. Changes go to "Nhật ký cấu hình".
- **Zone kế hoạch** (Theo zone items): the drawing editor gains a "Kế
  hoạch" mode that groups saved zones of one item into a plan zone with a
  step, a name, dates and a colour; the Kế hoạch tab lists them. On Tiến độ
  a "Kế hoạch" button (every role) outlines the plan zones with a legend,
  and a zone's dialog lists its plan zones. The admin's "Cập nhật cả zone kế
  hoạch lên lớp này" moves the plan zone's zones that are still below its
  step up to that step on a chosen Ngày thi công, in one update; zones
  already at or past the step are skipped and never lowered; at most 500
  zones at once.
- **KPI** (read-only for every role): scope Cả gói, a group or a leaf.
  Package and group: plan and actual cumulative weighted % per day (the
  Tổng quan maths) with "kế hoạch đến hôm nay", "thực tế" and "chênh lệch"
  in points. Leaf (one step or "Tất cả lớp"): plan and actual m² per day with
  cumulative lines, the chart of the main KPI screen. Actual is booked by
  work date ("Thực tế theo ngày thi công"), not by the time it was recorded
  as in the main module. No "Chậm / Đạt" status.
- **Nhân lực**: the Nhà thầu of an active package and the admin enter one
  sheet per day and shift (Ca ngày / Ca đêm; a night shift belongs to the
  day it starts): headcount per indirect role, and per leaf item the
  headcount per direct role and overtime hours, and a note. A save replaces
  the sheet; an all-zero sheet with no note deletes it. Phone-first form
  with a sticky save bar. A Nhà thầu enters the last "Số ngày được sửa"
  days, the admin any day from the package start. "Nhật ký nhân lực" lists
  every day and shift with people and hours, filtered by dates and shift;
  writers also get "Chưa nhập nhân lực", the days with progress on an item
  and no direct hours for it. Hours = headcount × "Số giờ mỗi ca" +
  overtime, always with the current "Số giờ mỗi ca": changing it restates
  past hours.
- **Năng suất** (read-only): per item, direct hours, m² quy đổi and giờ/m²,
  cumulative (Σ hours / Σ m² quy đổi; for a group and Cả gói, giờ/m² counts
  only the leaves with direct hours); daily hours bars and the cumulative
  giờ/m² line for the package or one item. **Dự báo hoàn thành**: per leaf
  the remaining m² quy đổi, the basis (Giờ công: from its giờ/m² and its
  mean daily hours; Tốc độ, for a leaf without hours: its m² quy đổi per
  calendar day since its first update; else "Chưa đủ dữ liệu"), the days
  needed, the date and the gap to the leaf's plan end. The package date is
  the latest leaf's, against the package end ("Trễ N ngày" / "Sớm N
  ngày"), with "N hạng mục chưa đủ dữ liệu" when some leaf has none.
- **Vật tư**: Tổng hợp per material (PMC dự kiến cấp, received, % received,
  issued, stock, Còn phải cấp, receipt status); Kiểm soát sơn per leaf ×
  step (done m², required paint, theoretical paint for the done area,
  issued, theoretical and actual LF, the status against the norm with the
  package's warning band) with a total per leaf; Thinner per leaf and
  thinner (actual thinner / paint ratio against the norm, alert beyond the
  band in points); Vật tư khác (plan against issued); Sổ nhận and Sổ xuất
  with filters. The Nhà thầu of an active package and the admin add, edit
  and delete receipts (date, material, quantity, slip number, note) and
  issues (date, a leaf or "Chung cả gói", material, quantity, note), in the
  same date window as manpower; a Nhà thầu edits or deletes an entry only
  while its stored date is inside the window too. An issue of a paint used
  by the paint systems names a leaf and is booked on its step: taken
  automatically when the paint serves one step of the leaf, asked when it
  serves several, refused when it serves none. No write may take a
  material's stock below 0 ("Xuất vượt tồn: còn <n> <ĐVT>", "Không thể giảm
  phiếu nhận: tồn sẽ âm"). An inactive material takes no new receipt or
  issue. Phone-first forms.
- **Cấu hình** (the admin edits, every other role reads):
  - "Thông số gói" on the package card: Số giờ mỗi ca (8), the warning band
    around a norm (5%) and the thinner norm (10% of paint).
  - "Vai trò nhân lực": every package starts with Foreman, Line QC and
    Supervisor (Gián tiếp) and Blaster, Painter and Helper (Trực tiếp); add,
    rename, change kind, reorder, Ngưng dùng; delete only a role without
    headcounts, never the last one.
  - "Vật tư": code, name, unit, group (Sơn, Thinner, Dung môi, Khác), the
    default thinner of a paint, the plan, status and order; "Nhập Excel"
    from "Tải file mẫu" (Mã VT, Tên, ĐVT, Nhóm, Thinner dùng, Kế hoạch) with
    a preview of new, updated (matched by name) and refused rows, and a file
    with any refused row imports nothing. Delete only a material without
    receipts, issues or paint systems. The admin sees "Tính theo định mức"
    (computed from the paint systems, rounded up), "PMC chốt" (its override)
    and "PMC dự kiến cấp" (the plan in force); every other role sees only
    "PMC dự kiến cấp".
  - "Hệ sơn": one row per leaf × step with its paint, thinner (the paint's
    by default), NDFT, VS, LF, Hệ số, thinner norm (the package's by
    default) and the paint it needs, "Lượng cần (L)". A step without a
    paint system has no paint check.
- **Tổng quan** adds "Dự kiến xong" and its gap to the package end, "N hạng
  mục chưa đủ dữ liệu", and for whoever enters manpower "Chưa nhập nhân
  lực: N ngày", a link to Nhân lực.
- **Xuất Excel** (every role that reads the package) first asks for a
  "Khoảng ngày", the package start to today by default, then writes 14
  sheets: Tổng quan and Tiến độ lũy kế as of the end date, Kế hoạch, KPI and
  KPI theo bước per day, Nhân lực per day and shift with cumulative hours,
  Năng suất and Năng suất theo ngày, Vật tư theo ngày, Tổng hợp vật tư,
  Kiểm soát sơn and Thinner as of the end date, Zone as of the end date and
  Lịch sử of the range. The admin's file adds the computed and override plan
  columns. File name `GoiThau_<mã gói>_<yyyymmdd>_<yyyymmdd>.xlsx`.

### Changed

What changes for packages and screens already in use:

- **"Sao chép cấu hình từ gói khác"** also copies the roles (they replace
  the target's roles), "Số giờ mỗi ca", the warning band, the thinner norm,
  the materials with their default thinners (without their plan) and the
  paint systems. Drawings, zones, plans and every figure (progress,
  manpower, receipts, issues) are never copied. The dialog lists all four
  lines.
- **The phone tab bar** shows four tabs and "Thêm", which opens the other
  five (4.0.0 had no "Thêm"): Tiến độ, Nhân lực, Vật tư, Tổng quan for a
  Nhà thầu; Tổng quan, Tiến độ, KPI, Vật tư for everyone else. On a desktop
  the nine tabs sit in one row (at 1024 px the last ones go under "…").
- **Every existing package** gets the six default roles when `0057` runs.
- **Deleting a package** without progress also deletes its plans, manpower,
  materials, receipts and issues; the dialog says "Xoá cả kế hoạch, nhân
  lực và vật tư của gói".
- **Deleting an item** is refused when it or its children have manpower
  ("Hạng mục đã có nhân lực, không xoá được") or issues ("Hạng mục đã có
  phiếu xuất vật tư, không xoá được"). A leaf with plans, plan zones,
  manpower, overtime, paint systems or issues cannot get a child item, and
  a leaf with plan zones cannot change between Theo zone and Theo %.
- **"Nhật ký cấu hình"** names the new tables (Vai trò, Kế hoạch, Zone kế
  hoạch, Zone trong zone kế hoạch, Vật tư, Hệ sơn, Phiếu nhận, Phiếu xuất)
  and shows "đã đổi" when a receipt, an issue, a paint system or a paint's
  default thinner switches material.
  Receipts and issues are logged there too, so a deleted one stays visible.
  Manpower sheets are not logged; each keeps who saved it last and when.
- **Shared components** gain optional properties for Gói thầu; left out,
  each renders exactly as in 4.0.0: StagePlanTable (wording, hide the
  group), KpiComboChart (bar format), HoursBarChart (hide waste), VtImportFlow
  (another importer and its template). ZoneColorSwatches and HintedButton
  moved out of DeckProgressPanel unchanged.

### Fixed

- **Lists while they load** (Gói thầu from 4.0.0; Vật tư, Piping and admin
  from before): lists no longer show the empty message under the loading
  spinner ("Không có gói thầu phù hợp bộ lọc", "Chưa có tồn đầu", "Chưa có ai
  trong danh sách" and the like); the spinner shows alone until the rows
  arrive.
- **Date pickers on phones** (field screens of every module, from before
  4.0.0): the calendar was 456 px wide on a 375 px phone, cut off on the right
  and widening the page while open. Day cells are now 42 px wide (still 40 px
  tall), so the calendar is 330 px, and calendars open at the foot of the
  screen on phones (a field mid-dialog lost the calendar's header or last
  week); on phones, date ranges are picked with two date fields (Từ ngày /
  Đến ngày), and date fields open the calendar without the keyboard.

### Security

- Every new table and view is read per package through `gt_my_packages()`
  (the views read with the caller's rights); no client holds a write grant
  and `anon` holds nothing. Every write is a security definer function:
  settings, plans, plan zones, roles, materials, the import, paint systems
  and the copy for the admin only; manpower, receipts and issues for the
  admin or a Nhà thầu given the package, never on a Hoàn thành package for
  the Nhà thầu.
- The computed / override split of a material's plan is hidden by the app,
  not by the database: see Known issues.

### Database

- `0057_goithau_p2_schema.sql` — the package settings `hours_per_shift`,
  `warn_pct` and `thinner_norm_pct` (8, 5, 10), the seven tables of plans,
  plan zones and their zones, roles, manpower sheets, headcounts and
  overtime, the views `gt_direct_hours_daily` and `gt_manpower_days`,
  `gt_packages_v` re-created with the three settings appended, and the six
  default roles for every package (a trigger for new ones, a backfill for
  existing ones).
- `0058_goithau_p2_rpcs.sql` — the 9 functions of settings, plans, plan
  zones, roles and the manpower sheet; `gt_copy_config` (also roles and
  settings), `gt_delete_item` (refuses manpower) and the item shape trigger
  replaced with their signatures kept.
- `0059_goithau_p3_schema.sql` — the four tables of materials, paint
  systems, receipts and issues, and the view `gt_stock`.
- `0060_goithau_p3_rpcs.sql` — the 10 functions of materials, the import,
  paint systems, receipts and issues, with the step of a paint issue and
  the stock check; `gt_copy_config` (also materials and paint systems),
  `gt_delete_item` (refuses issues) and the item shape trigger replaced
  again.

### Operational

Deploy order above; no Edge Function to redeploy. Every migration ends in a
self-verifying block with rolled-back probes that impersonate callers.
Locks while each migration runs, until it commits: `0057` alters
`gt_packages` (package reads and writes wait, briefly); the foreign keys of
the new tables of `0057` and `0059` hold SHARE ROW EXCLUSIVE on the tables
they reference (`profiles`, `gt_packages`, `gt_items`, `gt_steps`, and for
`0057` `gt_drawings` and `gt_zones`: reads go on, writes wait); `0058` and
`0060` replace the item shape trigger (SHARE ROW EXCLUSIVE on `gt_items`:
reads go on, item writes wait). Between `0057` and the 4.1.0 app, a 4.0.0
"Nhật ký cấu hình" lists the backfilled roles under the raw table name
`gt_roles`, with no actor.
`supabase/verify_schema.sql` widens rows 53 (24 `gt_` tables, 21 package
policies) and 56 (41 write functions, 45 executable) and gains rows 57
(`0057`: the two views, the settings columns, the role trigger, audit, no
package without a role) and 58 (`0059`: `gt_stock`, audit); each reports
`FAIL` until its migrations are applied.

### Known issues

- "Cập nhật cả zone kế hoạch lên lớp này" reads the zones again just before
  it works out which are below the step, but the server does not refuse a
  lower step: a zone raised by someone else between that read and the save
  is set back to the plan zone's step. A server-side raise-only check is a
  follow-up.
- "Lượng cần (L)" in Hệ sơn is visible to every role, so a Nhà thầu can work
  out the computed plan of a paint that only the admin is meant to see. The
  split is hidden by the app only: `gt_materials.plan_qty` (the override)
  is readable by every reader of the package.
- Saving a plan zone rewrites all of its zones, so "Nhật ký cấu hình" logs
  every zone of it on each save, not only the ones that changed.
- KPI leaves out a Theo % item whose area is not entered (its actual counts
  0), while Tổng quan and the Excel "Tổng quan" sheet count its %, so the
  KPI "thực tế" can be lower than "Tiến độ gói" until that area is entered.
- "Sao chép cấu hình" into a package that has no items yet but already holds
  "Chung cả gói" issues of a paint can make that paint a system paint with
  issues that have no step; those issues then ask for the step when edited.
- Still open from 4.0.0: on a phone the package header spends one row on
  the «⋯» menu and another on the status badge; a percent save shows an
  undo button on each of its step rows in Lịch sử, every one undoing the
  whole save (the confirmation says so); «Chọn nhiều» keeps its label while
  it is on; Lịch sử on a 390 px phone leaves about 120 px to scroll between
  the fixed date and action columns; a package switched in place may
  briefly reload the previous package's data, and an unreadable update time
  shows blank instead of «-»; the progress functions check that the zone or
  item exists before checking that the caller may write it (nothing is
  exposed: the package must already be readable).

## [4.0.0] - 2026-12-14

Linh's "Gói thầu" module, phase 1: the contractor packages of a project, each
with one contractor, an item tree of up to four levels with weights, the steps
of every leaf item, the package's own drawings with zones, and the progress the
contractor records on them by zone or by percent, with its history, a
dashboard and an Excel export. It replaces the daily report workbook
(`DailyRP_…xlsx`) for progress; Kế hoạch, KPI, Nhân lực and Năng suất follow
in 4.1.0, Sơn & vật tư in 4.2.0. A new role, **Nhà thầu** (contractor), sees
its own packages and nothing else; the admin configures every package; the
GS reads the packages of its projects, the Visitor and the Thủ kho read all of
them. **Four database migrations, `0053` to `0056`, and a redeploy of the
`admin-users` Edge Function.** Deploy in this order, each step safe for the
app already deployed: `0053` → redeploy `admin-users` (it creates Nhà thầu
accounts and refuses every role change to or from Nhà thầu) → `0054` →
`0055` → `0056` → the app. The 4.0.0 app reads the `gt_` tables of `0054`
and calls the functions of `0055` and `0056`, so it ships last.

### Added

- **Nhà thầu**, a fifth role. The admin creates its accounts (login and
  password, no project) in Gói thầu › Nhà thầu & tài khoản, each tied to one
  contractor company, and gives each account some of that company's
  packages. It lands on `/goi-thau` — on its package when it has exactly one,
  on the list when it has several, on "Chưa được giao gói thầu nào" when it
  has none — and every other URL shows the 404. Its role never changes: an
  account is made a Nhà thầu only by that create, and never becomes another
  role.
- **Gói thầu**, a menu item for the admin after Vật tư, a header link after
  Vật tư for the GS and the Visitor, and a link under the Vật tư sections for
  every Vật tư role. Its own shell at `/goi-thau`: a side menu from 768 px,
  the package tabs as the bottom tab bar on a phone. Tiến độ opens first
  for a Nhà thầu, Tổng quan for everyone else.
- **Danh sách gói thầu**: Mã gói, Tên gói, Dự án, Nhà thầu, Bắt đầu, Kết
  thúc, Trạng thái and Tiến độ (%), filters by project, contractor, status
  and a search. The admin adds, edits and deletes a package; one with
  progress is refused ("Gói đã có tiến độ, chuyển trạng thái Hoàn thành thay
  vì xoá"). A Hoàn thành package is read-only for its contractor.
- **Nhà thầu & tài khoản** (admin): contractors (add, rename, Ngưng hợp tác;
  delete only without packages or accounts), their accounts (create, link,
  unlink) and the packages of each account, also editable from the package.
- **Cấu hình**: the package card with "Số ngày được sửa" (3 by default), the
  item tree (STT 1, 1.1, 1.1.1…, weights in % with a pill on every sibling
  group that does not add up to 100%, drag to reorder within siblings), each
  leaf Theo zone or Theo %, its steps with weights that must add up to 100%
  and a colour (Lớp 1, Lớp 2, Lớp 3, Lớp 4, Final at 25/15/35/15/10 by
  default), the drawings (PDF page, PNG or JPG, stored as PNG; or copied with
  their cells from a Sàn deck), "Sao chép cấu hình từ gói khác" for an empty
  package, and the admin's "Nhật ký cấu hình". Read-only roles see no write
  control.
- **Drawing editor** (admin, desktop): the deck editor's canvas and tools
  (bay detection, draw, merge, box select, undo/redo, zoom), zone codes Z1,
  Z2… in reading order with rename and "Đặt mã theo thứ tự", "Gán hạng mục"
  with zones coloured by item, per-item "Tổng m²" with "Chia theo diện tích
  vẽ" and a typed m² per zone. A zone with progress cannot be merged,
  reshaped or deleted; the editor lists the codes.
- **Tiến độ** (Nhà thầu and admin write, others view): pick a drawing and an
  item, zones filled with their current step colour, Theo % items as
  left-to-right bands; tap a zone for its step, Ngày thi công and Ghi chú (a
  decrease is allowed with a warning); "Chọn nhiều" updates many zones of one
  item at once; a Theo % item takes a cumulative % per step, never more than
  the step before. A Nhà thầu enters the last "Số ngày được sửa" days, the
  admin any day from the package start; never a day before the latest
  update. "Hoàn tác" undoes the latest update of a zone or item (a Nhà thầu
  only inside its window).
- **Lịch sử**: every update with its date, zone or item, step or % before and
  after, m², who and when, the note and "Đã hoàn tác", filtered by item,
  drawing, person and dates.
- **Tổng quan**: key facts (Tiến độ gói, m² quy đổi, zones in progress and
  done, end date and days left), the item tree with weights and progress, the
  steps of each leaf cumulated, "Thông tin nhanh" for any work date, and the
  drawings coloured by progress (a click opens Tiến độ).
- **Xuất Excel** for every role that reads the package, the Nhà thầu
  included: Tổng quan, Theo bước, Zone and Lịch sử sheets.

### Changed

What changes for the roles already in use:

- **Nhân lực** lists Nhà thầu accounts after Thủ kho, with their own badge
  and description and "Gói thầu được giao" in place of the projects. Their
  role is shown read-only in Sửa; reset password, lock and delete work as for
  every other account. The create form does not offer Nhà thầu. The
  duplicate-name messages now read "GS/Visitor/Thủ kho/Nhà thầu".
- **The employee list** (`employees`) is closed to Nhà thầu accounts, locked
  ones included; every other role reads the same rows as before.
- **Links to Gói thầu** in the admin side menu (AdminLayout), the field
  header (FieldHeader, GS and Visitor) and the Vật tư shell (side menu and
  "Thêm"). Nothing else on those screens moves.
- **Deleting a project** that has a package is refused: "Dự án đã có gói
  thầu nên không xoá được. Xoá các gói thầu của dự án ở mục Gói thầu trước."
- **Shared components** gain optional properties for Gói thầu; left out,
  each renders exactly as in 3.0.0: StageRollupCard (title, a header slot,
  the ring's area caption), CellStageModal (notes loader, effort off, extra
  fields, wording, current text, decrease check), DeckTodayCard (hours, title,
  a header slot), DrawingCanvas (progress bands per cell). The deck editor's
  mesh edits, shortcuts and legend moved to shared modules with the same
  behaviour.

### Security

- A Nhà thầu reads nothing outside Gói thầu. In the database the employee
  list and `coworker_names()` refuse any Nhà thầu account (locked ones too),
  and a trigger refuses it a project or work membership, so the paint,
  Piping and Vật tư policies (membership or an explicit role list) give it
  nothing; in the app every route but `/goi-thau` refuses it.
- No role change to or from Nhà thầu, refused twice: by `admin-users` and by
  a trigger on `profiles` (whoever writes, the service role included).
- Gói thầu rows are read per package through `gt_my_packages()`, for active
  accounts only: a locked Nhà thầu with a live session reads nothing. Every
  write goes through a security definer function (configuration: the admin;
  progress and undo: the admin or a Nhà thầu given that package); no client
  holds a write grant on a `gt_` table, and `anon` holds nothing.
- The private bucket `goithau` serves a drawing to the readers of its package
  and takes writes from the admin only.
- `anon` reading `employees` now gets 42501 (permission denied for function
  `is_contractor_account`) where it got 0 rows: it reads nothing either way.

### Database

- `0053_contractor_role.sql` — the `contractor` role, `is_contractor()`
  (active) and `is_contractor_account()` (any), the 0037/0043 name rule
  widened to it, `employees_read` and `coworker_names()` closed to it, the
  membership and role-lock triggers.
- `0054_goithau_schema.sql` — the thirteen `gt_` tables, `gt_my_packages()`,
  `gt_can_read()`, `gt_is_progress_writer()`, stamp, audit and shape
  triggers, the view `gt_packages_v`, RLS, the private storage bucket
  `goithau`.
- `0055_goithau_config_rpcs.sql` — the 18 admin configuration functions.
- `0056_goithau_progress_rpcs.sql` — the 4 progress functions (zone steps,
  percent, two undos) for the admin or a Nhà thầu of the package.

### Operational

Deploy order above. `admin-users` must be redeployed after `0053` and before
`0054`: Gói thầu › Nhà thầu creates the accounts through it, and before
`0053` the new function's create fails on the role check (23514). Every
migration ends in a self-verifying block with rolled-back probes that
impersonate callers. `supabase/verify_schema.sql` widens rows 46 and 47 to
the contractor and gains rows 52–56 for `0053`–`0056` (isolation, `gt_` RLS,
predicates, the `goithau` bucket, pinned functions with their grants);
`supabase/queries/nhan_luc_duplicates.sql` lists Nhà thầu accounts and
`supabase/scripts/purge_user.sql` explains what it keeps of one.

## [3.0.0] - 2026-12-05

Linh's "Quản lý vật tư" module: the materials of the workshop, from the budget
and the purchase request through receiving, the warehouse, issues to the
projects and returns, to the trace of any code, batch, asset or project. It
replaces her `XDVTH_Quản lý vật tư.xlsx` workbook, whose sheets import as
history. A new role, **Thủ kho** (storekeeper), runs the warehouse; every other
account reads everything and changes nothing. **Ten database migrations,
`0043` to `0052`, and two Edge Functions.** Deploy in this order, each step
safe for the app already deployed: `0043` → redeploy `admin-users` (it creates
and switches Thủ kho accounts) → `0044`–`0052` → deploy `vt-digest` and set its
secrets and Vault entries (optional; without them the email reports "Chưa cấu
hình" and nothing else changes) → the app. The 3.0.0 app reads the new project
columns on every project list, so it must not ship before `0044`.

### Added

- **Thủ kho**, a fourth role created and switched on Nhân lực like GS and
  Visitor accounts (login and password, no project). It lands on `/vat-tu`,
  never sees the paint or Piping screens (their URLs show the 404 with "Về
  trang chính"), and follows the one-person-one-name rule.
- **Vật tư**, a menu item for the admin after Piping and a header link for the
  GS and the Visitor. One shell for every role: a side menu from 768 px, a top
  bar and a bottom tab bar on a phone (Cấp phát, Nhập kho, Tồn kho, Truy xuất
  and Thêm for writers; Tổng quan, Tồn kho, Truy xuất and Thêm for the
  others). Admin, Thủ kho, GS and Visitor read every Vật tư screen but Cấu
  hình and export every table; the change log, the import log and the alert
  recipients are the admin's alone. The read-only roles see no write control
  at all. Who writes
  what follows Linh's matrix: the admin keeps the catalogue, projects, budget,
  opening stock, Kiểm kê, Cấu hình, the history imports and every edit or
  cancel; the Thủ kho writes the daily flows.
- **Danh mục**: the catalogue in Linh's six groups (VTTH, VTTH Sơn, BHLĐ, CCDC,
  MMTB, Hạt mài), one unit, one price and one photo per code, "Quản lý theo
  Batch" (on by default for VTTH Sơn), a warning threshold, Đang sử dụng /
  Ngừng sử dụng. The import reads DIM_Vattu with the photos embedded in its
  Hình ảnh column. Group, unit and the batch flag lock once a code has data.
- **Dự án**: Giám sát trưởng, start and end dates, Đang hoạt động / Ngưng, and
  the derived phase (Sắp thi công, Đang thi công, Đã thi công) on the projects
  shared with paint and Piping, with value columns (Budget, Đề xuất, Giao,
  Cấp phát), percent used and late lines; the admin creates, edits and imports
  them (DIM_DuAN).
- **Budget**: Toàn xưởng or Theo dự án, every figure per project and code (Dự
  trù, Đã đề xuất, Đã giao, Chưa giao, Đã cấp phát, % sử dụng, Budget còn lại,
  Tồn kho (dự án), Nhu cầu mua thêm) with warnings and an optional date range;
  import Plan (replaces the projects in the file) or Update Plan (changes only
  what the file names), an inline edit and a history of every change; a strip
  of value cards and charts.
- **Đề xuất mua**: upload the purchase request as a Word file (.docx, or the
  Word XML that Linh's `.doc` sample really is; a genuine old `.doc` asks to be
  saved as .docx). It reads the number, date and every line ("1,540" → 1540)
  and shows a preview against the stored request; a re-upload shows what
  changed. Lines carry Ngày cần (request date + 50 days by default), Đang mua /
  Đang giao, the YCXK number, close and reopen, cancel, and their deliveries.
- **Nhận hàng** and **Nhập kho**, two steps (mobile first): receive what
  arrived against a request line into a warehouse, then put it away into a
  location, split by batch (Batch No, NSX, HSD) or, for CCDC/MMTB, as assets
  with generated Mã quản lý. **Nhập khác** takes stock in without a request
  and needs a reason.
- **Tồn kho**: stock by code, warehouse, location and batch, by project
  (Đề xuất − Cấp phát + Hoàn trả), a quick phone lookup, expired and expiring
  batches flagged; **Tồn đầu** (opening stock, entered or imported once per
  place, admin), **Kiểm kê** (count and adjust, admin) and **Chuyển** kho/vị
  trí for stock rows and assets.
- **Cấp phát** (mobile first): one issue of many lines for one project, with
  the requester, issuer and receiver, the usage place and an optional return
  date for assets. Each line picks its stock row; the default is FEFO across
  the workshop (the earliest expiry that has not passed, first in on a tie).
  An expired batch can be issued after a confirmation; more than the stock is
  refused; budget and purchase warnings show before and after saving. Only the
  admin edits or cancels an issue, with a reason, at any time.
- **Tài sản & Hoàn trả**: the CCDC/MMTB register by Mã quản lý with status,
  holder, project and due date; returns in five conditions: Mới, Đã sử dụng
  and Tốt go back to stock, Hư hỏng waits for repair (slip number and an
  optional file) until Sửa xong, Thanh lý takes the asset out.
- **Truy xuất**: everything about a code, a batch, an asset or a project in
  one page: budget, requests and their approver, deliveries, put-away, stock,
  issues, returns and the warnings ("Vượt Budget", "Vượt số lượng mua").
  The search also finds request and YCXK numbers.
- **Tổng quan** and **Phân tích**: stat cards, the alert panel grouped by
  severity and project (eleven alerts: late deliveries, over budget, over the
  purchased quantity, expired and expiring batches, projects ending without
  enough material, missing requests or YCXK, stock under the threshold), and
  trends of issues, net use and stock value.
- **Email cảnh báo**: one email every morning at 07:00 to the addresses the
  admin lists in Cấu hình, with expired and expiring batches and the count of
  every other alert, and a "Gửi thử" button. Off until the admin switches it
  on; setup steps in `supabase/README.md`.
- **Cấu hình** (admin): thresholds, Ngày tồn đầu, email, warehouses and
  locations, usage places, the import history and the change log of every
  Vật tư write.
- **History imports** (admin): FACT_Request (requests with their deliveries),
  FACT_CapPhat (issues) and DIM_MMTB (the asset register; the Thủ kho may
  import new assets too). History counts in every project figure and trace,
  never in physical stock, and re-running a file adds nothing. Unknown project
  codes are mapped to a project or created as old projects (Ngưng); KX… codes
  are warehouses.

### Changed

- **Paint and Piping admin selects** (Sàn, Công việc, KPI, Tổng quan, Nhân lực,
  Piping) no longer offer a Ngưng project, except the one already chosen; the
  Visitor's project list hides Ngưng projects without decks.
- **Deleting a project** that has Vật tư data is refused: "Dự án đã có dữ liệu
  vật tư nên không xoá được. Hãy chuyển sang Ngưng ở mục Vật tư > Dự án."
- **Projects** (paint admin) shows a read-only "Ngưng" pill on an inactive
  project; the status is edited in Vật tư > Dự án.
- **Nhân lực** lists Thủ kho accounts after Visitor, with their own badge and
  description; switching an account to Thủ kho removes its project
  memberships.

### Dependencies

- `jszip@3.10.1`, pinned, dynamically imported by the Word upload.

### Known limitation

- The preview of the history imports reads the employee list in one request,
  which the server caps at 1 000 rows. Past 1 000 employees (retired ones
  included) the preview may list a known person as new; the import itself
  matches names on the server.

### Database

- `0043_storekeeper_role.sql` — the `storekeeper` role, `is_storekeeper()`,
  and the 0037 name rule widened to it.
- `0044_projects_vattu_fields.sql` — `projects.manager`, `start_date`,
  `end_date`, `active`.
- `0045_vattu_schema.sql` — the twenty `vt_` tables, five views, read access
  for every active account (three admin-only tables), stamps and the change
  log, the private storage bucket `vattu`, the seven warehouses.
- `0046_vattu_master_rpcs.sql`, `0047_vattu_flow_rpcs.sql`,
  `0048_vattu_history_rpcs.sql` — every write, as admin-only or admin-or-Thủ
  kho functions.
- `0049_vattu_digest_cron.sql` — pg_cron and pg_net, the 07:00 job.
- `0050_vattu_monthly_figures.sql` — the monthly figures behind the trends.
- `0051_vattu_keep_name.sql` — an admin edit keeps a name-only person on an
  issue.
- `0052_vattu_hardening.sql` — material locks only for known materials (at
  most 2 000 per call), warehouse and location read under a share lock, a Thủ
  kho disposes only of an asset in repair, no repair slip on a cancelled
  return.

### Operational

Deploy order above. `admin-users` must be redeployed after `0043` and before
the app: the 3.0.0 Nhân lực screen sends the new role and reads the new
messages. `supabase/verify_schema.sql` gains rows 47–51 for `0043`–`0051`
(role, project columns, Vật tư RLS, the `vattu` bucket, pinned functions), and
`tests/vattu.integration.test.ts` runs the four roles against a live project;
it needs a `rlstest-storekeeper` account (`.env.test.local.example`).

## [2.2.1] - 2026-12-01

A fix from Linh on 2.2.0. No database migration, no Edge Function.

### Fixed

- **Deleting a project or deck by its name.** A name saved with a space at the
  end (or two spaces inside) could never be typed to arm "Xóa dự án" /
  "Xóa sàn": the box ignored the typed spaces but the saved name kept them. The
  confirmation now ignores surrounding spaces and runs of spaces on both sides,
  and accepts Vietnamese typed in either Unicode form (some Windows keyboards
  type the marks separately). Capitals still have to match.
- New and renamed projects and decks (and a duplicated deck) are saved without
  surrounding spaces. Names already saved keep theirs; they delete normally.

## [2.2.0] - 2026-10-30

Linh's Rv9 feedback: Insulation takes any data field before Pip Plan. **One
database migration, `0042_piping_column_kind`, must reach production before this
app**: the app reads the new `kind` of each extra spool column. Applying it first
is safe for 2.1.0.

### Added

- **Insulation data fields.** Every column of the Insulation Plan file left of
  Pip Plan is read: a column the project does not have yet is created by the
  import (the preview lists "Cột mới"), as a number column when all its cells
  are number cells (text such as 001 or 1.200 stays text) and a text column
  otherwise. The template now has **Area (m2)** and **Length (mm)** (always
  number columns) before Pip Plan. Number columns refuse values that are not
  numbers or below 0, and show their values in the vi number format.
- **Đơn vị đếm** lists every extra column after the six built-ins. A text column
  counts its distinct values, like LineNo; a number column adds up its values
  over the spools that reached each milestone: `Pip Act 12,5/40 · 31,25% Area (m2)`.
  The chart, the chips and the report follow the choice.
- **Cấu hình > Cột thêm của spool** shows each column's kind (Chữ / Số) and lets
  the admin change it.
- **Spool trễ per discipline** on Insulation: `Pip 301 spool trễ`,
  `Paint 124 spool trễ`, `Insu Chưa có Plan` (no spool has that Plan date) on
  their own line under the progress chips; the admin's review pills follow them.
  The combined "N spool trễ" pill is gone (a spool late on two milestones counts
  once in each); the Spool trễ card keeps its total. The report's Tóm tắt lists
  the three counts before the total.
- **Insulation chart legend** is a list of check boxes: untick an item to hide
  that bar or line, tick it to show it again; a hidden item stays in the legend
  with an empty box. The report's chart picture draws only what is shown.

### Changed

- **Manpower**: the average Plan line is called **Avg Plan** (was Plan TB), on
  the chart, its legend and in Màu biểu đồ.
- **Insulation Plan import**: a header left of Pip Plan that the project does
  not know (STT, Remark, …) is now created as a column instead of being skipped
  with "Bỏ qua cột"; headers longer than 60 characters, and unknown headers right
  of Pip Plan, are still skipped. Which rows are data rows is decided by the
  standard and Plan columns only, so a totals or numbering row is skipped even
  when an extra column holds a value there.
- **Template** `Mau_Insulation_Plan`: the configured extra columns now come
  before Pip Plan (they were after it).
- **Thêm cột** in Cấu hình has a Chữ / Số choice.

## [2.1.0] - 2026-10-19

Linh's Rv8 feedback on Piping and the report buttons. **One database migration,
`0041_piping_rv8`, must reach production before this app**: the Piping settings
read now selects `chart_colors`. Applying it first is safe for 2.0.0. Rolling the
app back to 2.0.0 after an Actual import has been logged breaks 2.0.0's import
history table in Cấu hình (it does not know the new kinds).

### Added

- **Plan | Update Plan** when importing a Plan (Reinstatement, Manpower,
  Insulation). Plan replaces the old plan as before; Update Plan writes only the
  days, cells and spools that have data in the file, keeps everything else, and
  adds new spools after the existing ones. The preview shows what each mode
  changes; the import history shows the mode.
- **Nhập Actual** for Reinstatement and Manpower (admin): a file of days (and
  groups) with their Actual. A value replaces that day's total (Reinstatement)
  or that cell (Manpower); blank cells keep what is stored; days already holding
  data are overwritten only after a confirmation that counts them. The total
  Test Pack cap still applies.
- **Màu biểu đồ** in Cấu hình (admin): a colour per series of the three Piping
  charts, per project, with Khôi phục mặc định. The screen and the report
  pictures use them.
- **Manpower**: a Nhóm select choosing which groups the chart draws, a dashed
  "Plan TB" line (average daily Plan of those groups) and "Max Plan N · dd/mm".
- **Spool trễ**: a Spool level next to Package and Line, and a search over
  SpoolNo, LineNo and Test Package No.
- **Piping report**: a "Chi tiết spool" sheet listing every spool with all its
  columns and the six dates (blank where there is none); the Insulation sheet
  also lists the chart's per-day or per-week bars.

### Changed

- **Milestone names** everywhere (screen, charts, report, templates, messages):
  Painting Handover → **Pip**, Insulation Handover → **Paint**, Insulation Work →
  **Insu**, with **Plan** and **Act** (`Pip Plan`, `Pip Act`, …; the Spool trễ
  table and sheet read Plan / Act too). Files with the
  old headers, or with "Handover to Painting / Insulation", still import.
- **Insulation chart**: bars per day or week with the cumulative lines, like
  Reinstatement; the legend runs Pip, Paint, Insu. The quick stats show the
  percent: `Pip Act 164/2.537 · 6,46% SpoolNo`.
- **Report buttons** carry words: **Report** and **Project Report** on the field
  deck screen (inside the ⋯ menu on a phone), **Report** on Piping and **Project
  Report** on the admin Sàn screen.
- **GS and viewer** no longer see the history, rules and Plan cards of
  Reinstatement and Manpower; the GS keeps the entry forms (the viewer, who has
  no form, no longer sees the "đã nhập" card at all).
- **Import history** in Cấu hình has a Chế độ column (Plan / Update Plan; "-"
  for Actual imports) and lists the two new Actual kinds.

## [2.0.0] - 2026-10-08

The Piping module (Linh's "Quản lý piping"): Reinstatement, Manpower and CAM
Insulation per project, Plan against Actual by day or by week. **Three database
migrations, `0038_piping`, `0039_piping_rename_column` and `0040_piping_column_functions_reapply`, must reach
production before this app**: field pages read `piping_settings` to decide
whether to show the Piping tab (a missing table only hides the tab).

### Added

- **Piping**, a menu item for the admin after KPI and a field tab after KPI that
  appears only for projects with Piping on. The admin turns Piping on per
  project with a week start date (no default), the total Test Pack and the late
  threshold (7 days by default), and keeps it in **Cấu hình**: manpower groups
  (add, rename, hide, order), extra spool columns (add, rename, delete, order),
  the import history and Tắt Piping (data kept).
- **Ngày | Tuần** for every chart: a week is 7 days from the admin's start date,
  labelled by its first day. Reinstatement and Insulation are cumulative
  ("lũy kế"); Manpower in week view is the average of the days with a value.
  Plan lines run to the end of the plan, Actual lines stop at today.
- **Reinstatement**: "Reinstatement: 235/1.022 – 22,99% TestPack", a chart of
  Plan and Actual with their cumulative lines, entries by the GS and the admin
  (any day up to today; refused past the total Test Pack), edits and deletes by
  the admin only, and the Plan import.
- **Manpower**: Plan and Actual stacked by group with total lines; the GS fills
  a day's empty groups, the admin edits or clears any of them; the Plan import.
- **Insulation (CAM)**: spools with their Painting Handover, Insulation Handover
  and Insulation Work Plan and Actual dates. Six cumulative lines counted in
  SpoolNo, LineNo, InsuType, DrawingNo, Test Package No or Painting System (a
  group counts once all its spools have the date), Plan / Actual / both; a detail
  table by Package, Line or Spool with filters; "Cập nhật Actual" by Spool, Line
  or Package and "Nhập Actual" from Excel, both previewed before saving, with the
  order Painting Handover ≤ Insulation Handover ≤ Insulation Work enforced;
  duplicate SpoolNo and Plan dates out of order listed for the admin.
- **Plan imports** for the three items with a template per item, every row
  checked before anything is written, and a preview of what is added, changed
  and removed. Removing spools that carry Actual dates or notes needs "XOÁ"
  typed. Every import is logged.
- **Spool trễ**: "N spool trễ" and a table by Package or Line of the spools
  whose Actual is more than the threshold past the Plan, or still missing past
  it, with the team that handed over late.
- **Admin notes** on a Reinstatement day, a Manpower day or a spool. The GS and
  the Visitor never see them, and the database refuses them the notes.
- **Xuất báo cáo** (Excel) for the admin, the GS and the Visitor: summary, the
  three items in the current view, the late spools and the three charts; the
  admin's report adds the notes.

### Changed

- Sàn, Năng suất and KPI on the field side read the project's Piping setting
  once to show or hide the Piping tab. Their tests mock that read.

## [1.9.2] - 2026-10-06

Linh's follow-up on the GS plan view. No database migration, no Edge Function.

### Changed

- **The GS plan button says "Kế hoạch"**, with its calendar icon, on every
  width; it is filled while the plan is on.
- **The plan's zone list moves into the right column**, as a "Kế hoạch ·
  <công đoạn>" card under Thông tin nhanh — Hôm nay (under the drawing on a
  narrow screen), instead of floating over the drawing's corner.

## [1.9.1] - 2026-10-01

Two follow-ups from Linh on 1.9.0. No database migration, no Edge Function.

### Added

- **KPI chart name** under the chart's legend, for the admin, the GS and the
  viewer, following the filters: "Sàn - Công đoạn" when both are chosen
  ("Main Deck - Blast + Coat 1"), the deck's name alone under Tất cả công đoạn,
  and "Tất cả sàn" (with " - Công đoạn" when one is chosen) over every deck.

### Changed

- **Copyright line** reads "Bản quyền © 2026 Đoàn Linh – XDVTH".

## [1.9.0] - 2026-10-01

Linh's review Rv7: filters that apply as they change, a copyright line on
every screen, zoom below 100%, every zone label on the drawing, and a new
login animation. No database migration, no Edge Function.

### Added

- **Copyright line on every screen**: "Bản quyền © 2026 Đoàn Công Linh –
  XDVTH", at the bottom right of the page, in the flow (never over content);
  on a GS phone above the bottom tab bar. The developer is named in the page's
  author meta and the package author only.
- **Zoom out to 25%** on every layout canvas (Sàn editor, Sàn progress, GS):
  below 100% the drawing sits centred in its frame; Vừa khung returns to 100%.

### Changed

- **Filters apply as soon as they change**, on every admin and field screen;
  the Đặt lại and Tìm buttons are gone, phone filter sheets included. The
  Nhân lực search filters as you type; Enter applies at once. On KPI a chart
  filter change no longer drops unsaved plan-table edits.
- **Login screen**: the tagline is gone and the animation is LottieFiles'
  "Businessmen at the table" (Lottie Simple License), in a square frame; with
  reduced motion it shows one still frame.

### Fixed

- **Every zone shows its label on the drawing.** A zone too narrow or too short
  for its label at the smallest legible size lost the label entirely (Sàn
  A3.4, Zone 3); its label now overhangs the zone at that size.

## [1.8.0] - 2026-09-30

The UI consistency release, the Nhân lực screen, and a fix for number fields.
One layout, table, filter bar and type scale across the admin and field
screens; charts and rings that read on phones; the field screens' second pass;
an animated login screen; and the one item from Linh's review of v1.7.0. The
admin's Người dùng and Nhân viên screens become one screen, Nhân lực, where a
person's name appears once. And every number field now reads a Vietnamese
decimal comma: since 1.4.0 production has saved "2,5" as 25 in several fields.
One database migration (`0037`) and an Edge Function redeploy (`admin-users`).

### Added

- **Nhân lực**, one screen for GS and Visitor accounts and employees. It
  replaces Người dùng and Nhân viên in the menu; `/admin/employees` redirects
  to it. One list, GS first, then Visitor, then Nhân viên, each sorted by
  name, with the role as a badge (Nhân viên / GS / Visitor) whose tooltip is the role's description, a filter by name or login,
  Phân quyền and Trạng thái, and `-` where an employee has no data. Xuất danh
  sách still exports the employees.
- **Thêm nhân lực** asks for the role first (Nhân viên by default, GS or
  Visitor) and shows only the fields that role needs: a Nhân viên has a name
  only and cannot sign in; a GS needs a login, password and project; a Visitor
  needs no project, since a Visitor reads every project.
- **One Sửa dialog per row**, the create dialog prefilled: Họ tên, Phân quyền,
  and for an account its login and password, one masked field whose eye
  shows the stored password (logged as before) with a copy icon beside it,
  and, for a GS, its projects and the works within them. Lưu saves only what
  changed, in a fixed order, and on a refusal says what was saved and what
  was not. A row keeps only Sửa, for an account Xem mật khẩu (the password
  and a copy icon, nothing else), Khoá/Mở khoá and, for an account, Ẩn/Hiện
  lại; an employee is locked and
  unlocked like an account (it leaves the tablet's crew pickers), replacing
  the Đang làm switch.
- **Đổi phân quyền**, the role in the Sửa dialog, turns an employee into a GS
  or Visitor account and back, and a GS into a Visitor, behind a dialog that
  says what happens. An account
  turned into an employee is locked and hidden, not deleted, so the history it
  wrote keeps its author; turning the person back re-opens that account. A GS
  or Visitor account is not offered in the tablet's crew pickers, which list
  employees as before.
- **One person, one row.** A name may belong to one person across GS/Visitor
  accounts and employees, compared without case and outer spaces. A duplicate
  is refused in the dialog, by the Edge Function and by the database.
- Data tables paginate, 10 / 20 / 50 / 100 rows a page. Every select can be
  searched by typing.
- Rings and their legends highlight each other on hover and focus, and hovering
  a chart legend item highlights its series.
- On phones the field screens have a bottom tab bar, and filters open in a
  bottom sheet behind a one-row bar.

### Changed

- **Decks are reordered by drag** on the Sàn list (a handle on each row, or
  Alt+↑/↓ on a focused handle); the new order is saved on drop, with no Lưu
  step. The Lên/Xuống arrow column is gone. If a write fails, the list reloads
  the real order and says why.
- **The KPI plan table is relabelled**: `Dự kiến triển khai` for the date range
  and `Diện tích` for the planned area, with no placeholder in the area field.
  `Tự động tính` sits beside `Lưu` as an icon action; pressing it clears the
  typed area so the row goes back to the computed figure, which its tooltip
  names.
- **The project ring's legend shows each deck's contribution** to the project
  figure (weight × progress) under the header `Đóng góp`: the figure the arc
  is sized by, so the legend adds up to the centre exactly (with `Còn lại`).
  1.7.0 showed the deck's own progress there, so `83,22%` sat beside an arc a
  fifth of the ring and the numbers did not add up to `42,91%`. The deck's own
  progress is the table's, beside the ring, as `Tiến độ sàn`; hovering a slice
  still names both figures. No number changed.
- **The login screen's picture moves**: "Free construction Animation" by
  Lakhwinder, from LottieFiles
  (https://lottiefiles.com/free-animation/construction-g8Hve0ildf), under the
  Lottie Simple License (https://lottiefiles.com/page/license), in its
  original colours, played by `lottie-web` (new dependency). It is loaded only
  by the login screen, is shown on phones too (above the card, 160 px tall at
  most), and pauses while the page is hidden. The drawn platform stays for
  visitors who ask for reduced motion and whenever the animation cannot load.
  The published file loops eight of its movements with expressions, which
  the light player skips; those are written out as keyframes
  (`scripts/bake-lottie-pingpong.mjs`), so it plays as published.
- **One layout for every screen.** One inset inside every card, one type
  scale, table columns aligned by content and centred vertically, one control
  height per row, one colour swatch, and eight distinct chart colours.
  Categories read as coloured badges; the facts beside a title read as one
  line.
- **One filter bar.** A bar with more than one control applies on `Tìm`, with
  `Đặt lại` beside it; the work is chosen from a searchable select everywhere,
  and tab-like filters are searchable selects.
- **The field screens, second pass.** One header holds the navigation and the
  account menu, with no back buttons; the deck is picked on the Sàn page; each
  tab has one filter bar with the project first; the exports are bar actions.
  The admin table, type and colour rules apply there too; on phones tables
  scroll sideways, stat cards are compact and chart legends run one item per
  line.
- **Explanations moved out of the way.** Subtitles that read like the
  developer's reasoning are removed or become a `(?)` tooltip or a rule; the
  `Quy tắc áp dụng` entries read as helper text; no rule IDs on screen.
- The viewer role reads **Visitor** everywhere it read `Chỉ xem`.

### Fixed

- **Every number field reads a Vietnamese decimal comma**: "2,5" Mhr is 2,5,
  not 25. In production since 1.4.0, antd's number field deleted the comma, so
  "2,5" was saved as 25, "0,7" of a weight as 7 and clamped to 1, and "1.230,5"
  as 1,2305. Affected: Mhr thực hiện and Mhr hao phí in the bay dialog, the
  hour fields of the effort history, the KPI plan area, the work and deck
  weights, and the manual %. The deck area already read a comma but stopped at
  a thousands dot ("5.258,5" was saved as 5,258); it now reads it too.
  A dot is read as the decimal point, as phone keypads send it ("2.5" is 2,5),
  except in the two area fields (KPI plan area, deck area): there "8.000" means
  8000 m², as the field's own placeholder writes it, so type "8,125" for
  8,125 m². A page number reads "1.230" as page 1230.
- A read-only report, `supabase/queries/decimal_comma_suspects.sql`, lists
  stored values that a dropped comma may have inflated or deflated — effort
  hours, KPI plan areas, manual %, deck totals — for the owner to check with
  the people who typed them. Nothing is changed automatically.
- **Nhân lực polish**:
  - A name clash quotes the name as it is stored, not as typed.
  - Lock, hide and a change to Nhân viên confirm under a lock or an eye, not
    the trash can, since nothing is deleted.
  - The page error clears when a row action starts or the filter bar is
    applied or reset.
  - Thêm uses Sửa's password field (masked, eye inside, copy and generate
    joined beside it).

### Database

- `0037_nhan_luc_unique_names.sql` — one name per person across GS/Visitor
  accounts (`profiles`) and employees, through a BEFORE row trigger on each
  table; a refusal is `SQLSTATE PPDUP`. The name lookups run only for admins
  and the service role, and INSERT on `profiles` is revoked from anon and
  authenticated, on `employees` from anon. **Run
  `supabase/queries/nhan_luc_duplicates.sql` (read-only) first**: the migration
  fails fast, changing nothing, while any name it lists as blocking exists.

### Operational

Deploy in this order: migration `0037` → redeploy the Edge Function
`admin-users` (Đổi phân quyền, Visitors without a project, the duplicate-name
refusals) → the app. The app's Nhân lực dialogs call the new function
actions. After deploying, run `supabase/queries/decimal_comma_suspects.sql`
(read-only) and check the rows it lists.

## [1.7.0] - 2026-09-15

Feedback Rv6 — eight items from Linh after she accepted Rv5, one item the owner
added, and one bug she reported separately the same day. Three of the items
needed a database migration each; all three are additive.

### Added

- **A3.4 compares a deck between two dates.** Each layer of the deck-progress
  panel has a date picker beside its coat picker; a date shows the bays as they
  stood at the end of that day, rebuilt from the recorded history, with the
  header saying `Trạng thái ngày …`. Two layers side by side therefore compare
  one coat on two days, or two coats on one day. History is complete from
  2026-08-24 and the panel says so. In `So sánh hai lớp` each layer's controls
  sit above its own drawing.
- **`Hiện kế hoạch` on A3.4**, the same switch the field screen has: off, the
  drawing shows only what has been done, with no zone tint, outline or label.
- **`Tất cả công đoạn` as a layer on A3.4**: every bay in the colour of the
  highest coat it has reached, exactly the field screen's live view, with one
  chip per coat and every coat's zones listed below.
- **Zones can be renamed** from their own dialog; the coat suffix stays.
- **Admins reorder decks** with `Lên`/`Xuống` on the deck list. The field
  screen's tabs, the rollup, the KPI plan table and the workbook already read
  that order.
- **KPI colours per deck.** The admin picks a Plan and an Actual colour for each
  deck under `Màu biểu đồ theo sàn`; the chart uses them whenever one deck is
  selected, on the admin's screen and on the field screen alike. Unset decks
  keep the system pair.
- **KPI chart zoom**: a range slider under the axis; drag its handles to zoom,
  its body to pan. It resets when the filters change.
- **A title under the KPI chart** — the deck's name and, when one coat is
  chosen, the coat's: `CAM Under Deck MD — Blasting & Coat 1`.
- **A quantity and a unit per work.** A work declares what its decks are
  measured in — `Diện tích`/`m²` by default, or anything the admin types, such
  as `Khối lượng`/`Kg`. Every label beside a figure follows the work when one
  work is in view; where several works of different units meet (the project
  rollup, the workbook's project sheets, KPI across all coats) the heading reads
  `Số lượng`, each row carries its own unit, and a sum across units is shown as
  `—` with the reason. **No number changed**: the columns still hold the same
  values and every percentage is a ratio within one work.
- **The viewer sees every project.** A `Chỉ xem` account lands on a project
  chooser, switches projects from the header, and no longer needs to be assigned
  to any. The users screen says so on such accounts. The role still writes
  nothing.

### Changed

- The project rollup's ring lists decks by **code**, and the percentage beside
  each is the deck's own progress — the same number as the table beside it. The
  arcs still add up to the project figure; the note explaining the arithmetic is
  gone, and the ring has more room so codes are not cut short.
- The KPI cumulative-actual curve **stops at today**; the plan still runs to the
  end of its window. The paragraph under the chart about corrections moved to
  the specification.

### Fixed

- **Changing a deck's total area did not re-divide the bays.** A3.1 saved the
  new total and the bays kept their old figures, so the sum of bays could read
  27.429 m² under a 6.000 m² deck and every area-weighted number was computed
  from stale bays until someone happened to re-save the mesh. Saving the total
  now re-divides every bay by its drawn share, keeping every bay's identity,
  coat and history. The confirmation dialog had always promised this.
- `Lên`/`Xuống` and a zone rename cannot fire twice from one fast interaction.
- Dragging a colour in the OS picker writes once when the drag settles, not once
  per step.
- The A3.4 date picker refuses future dates by the app's Vietnam day, like every
  other "today" in the app.

### Database

- `0034` — `is_viewer()`, and `my_projects()` / `my_works()` re-created so a
  viewer reads every project and every work; `coworker_names()` extended the
  same way. Function bodies only; no table, column or policy changes, and no
  write path opened.
- `0035` — `decks.kpi_plan_color`, `decks.kpi_actual_color`, nullable `#RRGGBB`.
- `0036` — `works.quantity_label`, `works.unit`, `not null` with the defaults
  `Diện tích` and `m²`, so every existing work reads as before.

### Operational

`0034`, `0035` and `0036` must reach production **before** this release is
deployed: the app selects the new columns by name, and PostgREST answers a
select naming a missing column with `400` rather than omitting it. Applying
them ahead of time is safe — the running 1.6.0 app never names them. No Edge
Function change.

### Known consequences

- History for the date comparison starts at 2026-08-24; a bay redrawn since
  then has no earlier history and reads as not started before its redraw.
- A deck placed in two works of different units has no unit of its own and is
  shown as a bare figure under `Số lượng`. Linh's rule is that decks of one
  unit go in one work; the database does not enforce it.

## [1.6.0] - 2026-09-09

Feedback Rv5, and the five corrections the owner made after reviewing it on
the development project.

### Added

- **KPI, plan against actual** — its own item in the sidebar for the admin, and
  its own screen on the field client. The admin types a start and an end date
  per coat of each deck; the system works out how much of that coat remains on
  the start date and spreads it evenly over every calendar day of the window,
  Sundays and holidays included. One chart carries planned and actual m² per day
  as bars and the two cumulative shares as S-curves, filterable by deck and by
  coat. It reproduces the customer's own `KPI.xlsx`, whose figures are the
  regression tests. The admin writes the dates; the admin, the foreman and the
  viewer all read the charts.
- **`Thông tin nhanh — Hôm nay`** on every deck tab of the field screen: the m²
  recorded today against each coat the admin configured on that deck, today's
  man-hours and wasted hours, and the totals to date. Per deck, across every
  work it belongs to, and it says on its face that man-hours exist only from
  2026-09-05.
- **Search and an Excel export on the employee roster.** The search ignores tone
  marks, so `cuong` finds `Lê Minh Cường`. The export always carries the whole
  roster including retired names, whatever the search is filtered to, and says
  so.
- A search box on the crew-lead table of the productivity screen.
- **Crew productivity in the exported report**, as a block below the coat table
  on the existing `Năng suất` sheet rather than a sheet or a download of its own.
  It covers the whole project and does not follow the screen's filters.

### Changed

- **A bay being taken off a coat is no longer asked for a crew or for hours.**
  Recording a fresh bay is unchanged: every field is there from the moment the
  dialog opens.
- The productivity screen no longer lists the `Chưa bắt đầu` coat or the
  `Chưa ghi` crew lead in any table or chart, and **hours booked against no coat
  now leave every total on that screen and in the workbook** — the cards above
  the coat table, the crew table, the waste-reason table and the field screen's
  own figures all agree again.
- The project rollup's ring and its `Tổng dự án` m² cover the decks the table
  lists, no longer the decks it hides.
- The KPI plan window is one range picker per coat, matching how plan dates are
  entered elsewhere in the app.

### Fixed

- **Decks read 0,00% on the project rollup although they had been worked for
  weeks.** The project-wide read of bay states was a single unpaged request, and
  PostgREST answers at most 1000 rows without reporting that it truncated. Which
  decks lost their states depended on the order the database happened to return
  them, which is why one screenshot showed a deck at 31,48% and the next at
  0,00%. Every bay-state read now pages. The field screen's deck tabs were wrong
  the same way and are fixed with it. **No data was lost or repaired — the rows
  were always there.**
- The project's total m² added up decks that the table above it hides. That
  figure is display only and never fed a percentage.
- KPI actual counted work done before the plan window, while the planned area
  counted only what remained at the start of it — so a coat 76% finished before
  its window began read 327% against plan. Actual now counts only what falls
  inside the window, with no upper bound so overrun stays visible.
- The KPI day axis is a contiguous range of days rather than a list, so coats
  whose windows do not abut no longer leave the axis with holes in it.

### Removed

- **The deck-area warning on the field screen.** It asked the reader to have an
  admin check the deck, on the one screen whose users are never admins. The
  admin's own warning, at a 5% threshold, is untouched. It had also been firing
  on floating-point dust — the customer's screenshot showed it complaining that
  40.000,00 m² does not equal 40.000,00 m².

### Database

- `0033` — `stage_plans`: one KPI plan window per coat, with the admin's
  optional area override. Purely additive: a new table, its own two policies and
  two triggers, and no change to anything already there.

### Operational

`0033` must reach production before this release is deployed. It is safe to
apply ahead of time — the running 1.5.0 app never reads the table — and unlike
`0032` there is no window in which the old app breaks. No Edge Function change
since 2026-09-04.

### Known consequence

KPI actual takes each bay at its **last** update for a coat, at the client's
request, so that a foreman's mistyped figure can be corrected instead of counted
twice. A past day's actual therefore changes when a correction lands on it. The
chart says so under the axis.

## [1.5.0] - 2026-09-07

Feedback Rv4.

### Added

- **A shared employee roster** (`/admin/employees`), one list for every project,
  deck and work. Admins manage it; every signed-in account reads it. The foreman
  picks the crew lead and the painter from it instead of typing them.
- **`Xuất cả dự án`** on the field screen. Foremen and viewers export the whole
  project through the admin's own builder; row level security decides what lands
  in the file.
- **A production order** (`Lệnh sản xuất`) recorded against wasted hours — in the
  bay dialog, in the admin backfill, and as a column on the deck sheet.
- Bays can be added to and removed from a zone after it has been created.

### Changed

- **Every field on a bay update is compulsory except the note.** This reverses
  1.4.0's optional hours; the `không bắt buộc` label is gone. Updates already
  recorded keep their blanks, and an admin fills them in from A3.5.
- The waste reason is chosen from **a fixed list of 26 numbered reasons**
  (`1.1` … `8.5`) rather than typed. It is stored as code and text together, so
  changing the list later never rewrites history. Free text written earlier stays
  readable and is offered back in the admin backfill as `(ghi tự do cũ)`.
- Deck tabs on the field screen list only the decks the account holds a work on.
- The plan filter has no `Tất cả` option and defaults to the first coat. With
  every coat drawn at once there is no coat to measure *reached* against, so the
  overlay fell back to flat fill and one block's zone labels stacked.

### Removed

- **The one-tap `Công đoạn tiếp theo` button** in the bay dialog, at the client's
  request. With hours, a crew and a reason now compulsory, a button that skipped
  to a write could no longer collect what the write requires.

### Fixed

- The zone dialog showed the old dates back after saving them. The write had
  always landed; the dialog re-read a stale copy of the zone.

### Database

- `0032_employees_and_waste_order.sql` — `employees`, `cell_states.waste_order`,
  `cell_events.waste_order`, and `set_cell_event_effort` re-created with the new
  argument.

### Operational

- **Fill `/admin/employees` immediately after deploying.** The crew names are
  compulsory and must come from the roster, so a deployment whose `employees`
  table is empty cannot record progress at all.

## [1.4.0] - 2026-09-05

Feedback Rv2 items 11-13, and Feedback Rv3.

### Added

- **Man-hours on every bay update**: crew lead, painter, hours worked, hours
  wasted and a reason, written with the stage change and snapshotted onto the
  event so no later edit rewrites them.
- **Admin backfill of hours on past updates** (A3.5), through an admin-only
  `security definer` RPC, stamped with who edited and when.
- **A productivity dashboard** for admin, foreman and viewer
  (`/admin/dashboard`, `/gs/:projectId/dashboard`): totals, a coverage line,
  efficiency per stage, per-day charts, and crew and waste-reason tables.
- **A `Năng suất` sheet** in the workbook, and effort columns on every deck sheet.
- **A completion deadline per (deck, work)**, with a forecast of remaining m²,
  Mhr and days, and a warning when the deadline cannot be met (A3.6). Days are
  the largest stage figure rather than the sum, because the coats run in
  parallel; days are calendar days including Sundays; wasted hours enter no
  ratio. All three confirmed by the client.
- **Zone names and date ranges drawn on the drawing**, one card per zone, fitted
  to its bays and skipped when the zone is too small to read.
- Four deck figures: Mhr worked and Mhr wasted, today and to date.

### Changed

- **The product is now called Construction Management** — on the login screen, in
  the admin sidebar and in the page title. The login illustration was redrawn as
  an inline SVG of a platform, adding no image file and no request.
- A3.4's coat rows are cumulative, matching the foreman's card. The ring stays
  non-cumulative and now carries a caption saying so.
- The foreman's plan overlay distinguishes bays that reached the coat from bays
  that are only planned, using the admin's own function.
- A zone whose name already contains its coat no longer repeats it in the bay
  dialog.
- The deck detail screen reads the deck's events once and shares them between
  A3.5 and A3.6.

### Fixed

- **Event reads are paged past PostgREST's silent 1000-row cap**, ordered by
  time then id. Main Deck carries 1194 events; its history had been stopping at
  row 1000 and every figure derived from it was quietly short.

### Database

- `0030_effort.sql` — effort columns on `cell_states` and `cell_events`, the
  extended write guard, and `set_cell_event_effort`.
- `0031_work_deck_deadline.sql` — `work_decks.deadline`.

### Dependencies

- `recharts@3.10.1`, pinned and lazy-loaded in the dashboard chunk only.

## [1.3.0] - 2026-09-05

Feedback Rv2, batches A, B and C.

### Added

- **A third role, `viewer`**: reads exactly what a foreman on the same membership
  reads and writes nothing, enforced by `is_gs()` on the member write policies
  rather than by hiding buttons.
- **Per-work permission per account.** A membership is either all works or an
  explicit list, narrowed in the database by `my_works()`. Every membership that
  already existed kept all works.
- **Account rename, reversible lock and unlock, and hide.** There is no delete:
  hiding keeps every note's author resolvable.
- **Duplicate a deck** — the drawing, the guides and the bay mesh, and
  deliberately nothing else.
- **An admin-chosen zone colour**, refused when it equals one of that
  (work, deck)'s stage colours.
- Zone details for the foreman: a hover card on desktop, a plan line in the bay
  dialog on a tablet.
- A plan-by-coat filter on the field screen.
- **Layout images on the Plan sheet**, one per (deck, work) that has a plan, with
  the legend drawn into the PNG so it cannot drift out of step with what it names.
- `supabase/scripts/purge_user.sql`, for removing one account and its history.
  Run by the owner, wrapped in a transaction that rolls back by default.

### Changed

- **Planned bays are drawn before they reach the coat** — faint fill under a
  dashed frame. A zone used to be invisible until its bays reached the coat, so
  the plan disappeared exactly while it was still a plan.
- Decks with zero effective weight are hidden from the project rollup, with a
  line saying how many were hidden and why.
- Plan sheet column B reads `Khu vực` instead of `Vị trí tháo GG`: the column
  names a zone under any work.
- The zone dialog takes one date range per coat instead of two separate pickers.
- The `admin-users` Edge Function accepts `gs` or `viewer` and refuses every
  managed action aimed at an admin. Locking an account no longer deletes its
  memberships, so unlocking restores it whole.

### Fixed

- Works are searchable by name in the permissions dialog.
- The viewer's bay dialog carries one `Đóng` button and no hidden controls.

### Database

- `0027_zone_color.sql` — `zones.color`, nullable, so existing zones look
  unchanged.
- `0028_roles_and_work_members.sql` — the `viewer` role, `profiles.hidden`,
  `project_members.all_works`, `work_members`, `is_gs()` and `my_works()`.
- `0029_duplicate_deck.sql` — `duplicate_deck`, admin-only.

### Operational

- The `admin-users` Edge Function must be redeployed with this release. The
  previous version ignores `role` and creates a foreman when asked for a viewer.

## [1.2.0] - 2026-09-02

Work items, from Feedback Rv1 item 2 and the client's worked example. The largest
structural change since the first release.

### Added

- **Works (`Công việc`).** A project is divided into the disciplines it is paid
  for — sơn, tháo giáo, dọn dẹp, marking, chứng từ — each carrying its own
  weight, its own *counts toward the total* flag, and either bays of its own or a
  percentage the admin types.
- `/admin/works`: the work table, and the participating-decks matrix with a
  `Chia theo m²` suggestion for the deck weights.
- **A bay holds one position per work.** The same bay can be at Coat 2 for
  painting and untouched for scaffolding removal.
- Per-work stage lists, per-work bay states, per-work zones. Work selection on
  the deck detail panel and on the field screen.
- Overview and deck sheets organised by work, and a `Công việc` column on the
  event list and the Plan sheet.

### Changed

- **`Tỉ trọng` in the project rollup is now the deck's effective weight** across
  the counted works, not its share of project area. Area stopped deciding a
  deck's contribution the moment works carried weights of their own.
- The deck header's percentage is `P_d`, labelled `tổng hợp các công việc` — a
  convenience figure, not a billed one.
- Stage weight sums are enforced in the save path. The database triggers first
  drafted for this were withdrawn: two mechanisms enforcing one rule is one of
  them going stale.

### Database

- `0024_work_items.sql` — `works`, `work_decks`, `cell_states`,
  `deck_stages.work_id`, `cell_events.work_id` and `work_name`.
- `0025_work_items_fixes.sql` — `work_decks.weight` widened to `numeric(12,10)`,
  and the note rule moved into the AFTER INSERT logger.
- `0026_work_delete_guard.sql` — deleting a work that has recorded bays.

### Breaking

- **`cells` gives up `stage_id`, `note`, `updated_at` and `updated_by`** to
  `cell_states`, and those columns are dropped. The app deployed before this
  migration cannot read progress at all, so the migration and the deploy must
  happen in one sitting, off-hours.
- The backfill creates one work of weight 1 per project containing every deck at
  its m² share, which reproduces every pre-existing percentage exactly. Dev
  percentages were recorded before the migration and compared after.
  `work_decks.weight` carries ten decimals for that reason: five drifted the
  migrated project figure by 4e-7.

## [1.1.0] - 2026-09-02

Feedback Rv1, first batch.

### Added

- **The foreman sees every earlier note on a bay**, newest first, each with the
  coat it was written against and who wrote it. Needed a new
  `coworker_names()` RPC to name the authors without widening `profiles`, which
  would have exposed every account's role and active flag to every tablet.
- **The foreman exports the open deck** as an `.xlsx`, from the same loaders and
  renderers the admin export uses.
- **Delete a deck or a project**, behind the admin typing its exact name. A hard
  delete; the owner declined a soft delete.
- **A report-facing note override and hide for the admin**, both stamped with who
  and when and both reversible. The foreman's own sentence is never altered and
  never hidden from them. Written only by `set_report_note`; `cell_events` still
  carries no UPDATE policy.
- A Vercel SPA rewrite and baseline security headers.

### Changed

- **Coat progress reads in m²** on the field screen and on A3.4 —
  `6.854,54 / 40.000,00 m² · 17,36%`. The bay count is gone: the deck is billed
  in square metres, and on a deck of unequal bays the two figures disagree.
- **Bays that have not reached the viewed coat are left white** instead of
  hatched. Early in a coat the hatch was a wall of texture with the drawing
  invisible underneath, and the drawing is what the mesh is checked against.
- **The deck sheet lists one row per stage update** instead of one row per bay.
  100 bays through 4 coats is 400 rows.

### Database

- `0022_coworker_names.sql` — `coworker_names()`, two columns and nothing else.
- `0023_cell_event_report_notes.sql` — the four report columns on `cell_events`
  and `set_report_note`.

### Known consequence

- With one row per update, **a bay nobody has touched has no row** on the deck
  sheet, so the per-bay area inventory has left the file. The header block still
  carries the deck total and the area per coat. Flagged to the owner before
  shipping; adding a `Chưa bắt đầu` row per untouched bay is a one-line change.

## [1.0.0] - 2026-08-30

First production release.

Projects, decks and drawings; bay geometry detected from beam centrelines;
per-deck stage lists with weights; a foreman recording progress bay by bay on a
tablet with live multi-foreman sync; zone planning with date ranges; the XLSX
report reproducing the client's own workbook layout; role-split bundles and Row
Level Security.

Production runs its own Supabase project, created empty.

[2.0.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.9.2...v2.0.0
[1.9.2]: https://github.com/leminhhieu98py/paint-progress/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/leminhhieu98py/paint-progress/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/leminhhieu98py/paint-progress/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/leminhhieu98py/paint-progress/releases/tag/v1.0.0

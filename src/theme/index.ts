import type { ThemeConfig } from 'antd'

/**
 * The visual system, in one place.
 *
 * Every colour, radius and control height in this file comes from the two
 * approved prototypes in `claude-design/`. They are transcribed, not invented:
 * if a screen needs a shade that is not here, the prototype is the place to
 * look it up, and it gets added here rather than typed into a component.
 *
 * Two themes, because the two surfaces have opposite requirements. The admin
 * reads a lot of numbers on a laptop indoors and wants density. The foreman
 * taps bays through gloves in direct sun and wants size. They share the palette
 * so the product stays one product; they differ in scale.
 */

/** Raw values. Components import these for the things antd has no token for. */
export const palette = {
  accent: '#0A8175',
  accentHover: '#07655C',
  /** Tinted background behind a selected nav item, a badge, an accent chip. */
  accentTint: '#E8F6F3',
  /** Focus ring. Rendered as a 3px spread, never as a border. */
  accentRing: '#0A81752E',

  /** Reserved for "something happened just now" — a live dot, a note marker. */
  flame: '#F97316',

  text: '#16202B',
  textSecondary: '#4A5A6B',
  textTertiary: '#5F7183',
  textQuaternary: '#8698AA',
  /** A glyph that points or grips rather than reads: a crumb chevron, a drag handle. */
  iconMuted: '#647688',

  bgApp: '#F8FAFC',
  /** Outside the app frame: the login page, the area around a device mock. */
  bgPage: '#F1F5F9',
  bgContainer: '#FFFFFF',
  /** A panel inside a card — table headers, footers, read-only rows. */
  bgSubtle: '#FCFDFE',
  bgSubtleAlt: '#F9FBFD',
  bgHover: '#F1F6FA',
  /**
   * A table's header band (RLP-01): a clear step darker than the body so a
   * header reads as a header -- 1.27:1 against white (#EDF1F5 was 1.14:1, a
   * tint) -- its label textSecondary at 5.58:1 on it.
   */
  bgTableHeader: '#DFE5EC',

  border: '#D5DFE9',
  borderCard: '#E8EEF4',
  borderSplit: '#F0F4F8',

  error: '#B42318',
  errorBg: '#FEF3F2',
  errorBorder: '#FECDCA',
  /** The danger tone's icon tile, a step deeper than errorBg (ConsequenceModal). */
  errorTint: '#FEE4E2',
  success: '#15803D',
  successBg: '#E7F8EF',
  warning: '#B45309',
  /** A neutral category with a colour of its own (the Visitor role, M15): not a verdict. */
  info: '#1D4ED8',
  infoBg: '#EFF4FF',
  warningBg: '#FFFAEB',
  /** The warn tone's icon tile, a step deeper than warningBg (ConsequenceModal). */
  warningTint: '#FDF0D5',
  /** The hairline around a warning pill (HLT-01), so its amber reads on white. */
  warningBorder: '#FEDF89',

  /** Tooltips and the "destructive" toggle, both near-black rather than black. */
  ink: '#1D2A38',

  /** The bar a progress track sits in. */
  track: '#E9EFF5',

  /**
   * Series colours the app picks itself (CHT-01): one per deck on the project
   * ring, one per Recharts series that has no colour an admin chose. Colours
   * an admin configures (coats, KPI per deck, zones) stay as configured.
   *
   * Okabe–Ito's order, rotated to start at the accent -- bluish green,
   * yellow, blue, vermillion, reddish purple, rose, orange, sky blue -- each
   * hue darkened until it holds 3:1 against white, and tuned so that under
   * protanopia, deuteranopia and tritanopia (Machado 2009) no two of the
   * eight fall below ΔE2000 11.6. Rose stands where Okabe–Ito has grey: a
   * grey slice beside the grey remainder track read as work left, or as a
   * disabled deck. Past eight, `categoricalColor` repeats them in a lighter
   * tint.
   */
  categorical: [
    '#0A8175', '#88690B', '#2563EB', '#8F1D21', '#A13A97', '#D22766', '#CF813A', '#1E9DD1',
  ],
} as const

/** How much white each lap past the palette mixes in: a tint, then a paler one. */
const CATEGORICAL_TINTS = [0, 0.35, 0.6] as const

/**
 * The colour of the `index`-th item in a list the app colours itself.
 *
 * Neighbours never share a colour, a ring's last slice and its first
 * included: two neighbours are always one slot of the palette apart, and a
 * last slice that wraps onto the first slot is a lap later, so a tint of it.
 */
export function categoricalColor(index: number): string {
  return categoricalTint(palette.categorical[index % palette.categorical.length], index)
}

/**
 * `base` as the `index`-th item would wear it: itself on the palette's first
 * lap, then its lap's tint -- for an item whose hue an admin picked in place
 * of the palette's (RV8-2).
 */
export function categoricalTint(base: string, index: number): string {
  const lap = Math.floor(index / palette.categorical.length)
  const white = CATEGORICAL_TINTS[Math.min(lap, CATEGORICAL_TINTS.length - 1)]
  return white === 0 ? base : tintColor(base, white)
}

/** `hex` (`#RRGGBB`) mixed with `white` (0..1) of white, as `#RRGGBB` upper case. */
export function tintColor(hex: string, white: number): string {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16)
    return Math.round(c + (255 - c) * white).toString(16).padStart(2, '0')
  }
  return `#${channel(1)}${channel(3)}${channel(5)}`.toUpperCase()
}

/**
 * Field red is darker than admin red. On a tablet in sun the admin's #B42318
 * loses to the glare, and this is the colour on the button that walks a bay's
 * recorded progress backwards.
 */
export const fieldError = '#A50F0F'

/**
 * The spacing scale for block padding and gaps inside a card (LAY-02).
 *
 * `xl` is the card inset: header, body text, notes, footers and the first and
 * last table column all start there (see `.pp-card` in `index.css`, which
 * carries the same 20 because a stylesheet cannot import this file). Pills,
 * badges and buttons keep their own internal paddings; this scale is for the
 * blocks they sit in.
 */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const

/**
 * The type scale (TYP-01): every size and weight a screen sets by hand is one
 * of these roles, spread into its style (`...type.body`). antd's own text
 * follows the same steps through the tokens below -- `fontSize` is `body`,
 * table headers and field labels (`fontWeightStrong`) are `label`, card and
 * dialog titles are `cardTitle`.
 *
 * Nothing goes below `micro`, and 700 belongs to the two display sizes alone:
 * the stat numbers and the figure in a ring's centre. The sidebar's product
 * name (14/600) is the one size outside the scale.
 */
export const type = {
  /** Stat numbers. */
  display: { fontSize: 32, fontWeight: 700 },
  /** The figure in a ring's centre. */
  displaySm: { fontSize: 21, fontWeight: 700 },
  pageTitle: { fontSize: 20, fontWeight: 600 },
  cardTitle: { fontSize: 15, fontWeight: 600 },
  /** Running text and every table cell, names included. */
  body: { fontSize: 13, fontWeight: 400 },
  /** A totals row; a figure that is the point of its line. */
  bodyStrong: { fontSize: 13, fontWeight: 600 },
  /** Table headers and field labels. */
  label: { fontSize: 13, fontWeight: 600 },
  /** A sub-line under a name, a card summary, a page subtitle. */
  caption: { fontSize: 12, fontWeight: 400 },
  /** Badges, pills, section codes. */
  micro: { fontSize: 11, fontWeight: 600 },
} as const

/** A type scale: one size and weight per role of `type`. */
export type TypeScale = Readonly<Record<keyof typeof type, { readonly fontSize: number; readonly fontWeight: number }>>

/**
 * The same scale on the field screens (GS-04, GS-10). The field theme's base is
 * 14, read at arm's length off a scaffold, so running text, a line's figure and
 * a label are 14; every other step keeps its size, the titles included.
 */
export const fieldType: TypeScale = {
  ...type,
  body: { fontSize: 14, fontWeight: 400 },
  bodyStrong: { fontSize: 14, fontWeight: 600 },
  label: { fontSize: 14, fontWeight: 600 },
}

export const fontFamily =
  "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif"

/** On screen for assistive technology alone: a column header a drag handle has no room to show (M20). */
export const visuallyHidden = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, border: 0,
  overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap',
} as const

/** Cards and panels. */
export const shadowCard = '0 1px 2px #16202B0A, 0 6px 18px -8px #16202B14'
/** Modals, popovers, toasts — anything that floats over the page. */
export const shadowPop = '0 28px 56px -18px #16202B38, 0 4px 12px #16202B0D'

/**
 * antd's derived type steps, pinned to the scale (TYP-01). antd works them
 * out from the base size -- at 13 that gave 10, 14 and 18, and an Alert's
 * title over its description rendered at 14. `body` is the theme's base: 13
 * on the admin, 14 in the field (GS-04), where every other step keeps its
 * relation. `fontSizeIcon` follows `fontSizeSM`.
 */
const derivedTypeSteps = (body: number) => ({
  fontSize: body,
  fontSizeSM: type.caption.fontSize,
  fontSizeLG: type.cardTitle.fontSize,
  fontSizeXL: type.pageTitle.fontSize,
  fontSizeHeading1: type.display.fontSize,
  fontSizeHeading2: type.displaySm.fontSize,
  fontSizeHeading3: type.pageTitle.fontSize,
  fontSizeHeading4: type.cardTitle.fontSize,
  fontSizeHeading5: body,
})

const sharedTokens = {
  colorPrimary: palette.accent,
  colorInfo: palette.accent,
  colorSuccess: palette.success,
  colorWarning: palette.warning,
  colorError: palette.error,

  colorTextBase: palette.text,
  colorText: palette.text,
  colorTextSecondary: palette.textSecondary,
  colorTextTertiary: palette.textTertiary,
  colorTextQuaternary: palette.textQuaternary,

  colorBgLayout: palette.bgApp,
  colorBgContainer: palette.bgContainer,
  colorBgElevated: palette.bgContainer,

  colorBorder: palette.border,
  colorBorderSecondary: palette.borderCard,
  colorSplit: palette.borderSplit,

  fontFamily,
  boxShadow: shadowCard,
  boxShadowSecondary: shadowPop,

  // The prototypes use one weight for headings (600) and never go heavier than
  // 700, which is reserved for the two or three numbers per screen that are the
  // point of the screen.
  fontWeightStrong: type.label.fontWeight,

  wireframe: false,
}

/**
 * Admin — laptop, indoors, dense.
 *
 * 13px base and 38px controls are what let A2 put two tables of different
 * weight on one screen, and A3.4 put two canvases and two tables in one panel.
 * Raising either one costs a column.
 */
export const adminTheme: ThemeConfig = {
  token: {
    ...sharedTokens,
    ...derivedTypeSteps(type.body.fontSize),
    controlHeight: 38,
    borderRadius: 10,
    borderRadiusLG: 14,
    borderRadiusSM: 8,
    borderRadiusXS: 6,
    padding: 16,
    paddingLG: 20,
    margin: 16,
  },
  components: {
    Layout: {
      bodyBg: palette.bgApp,
      headerBg: palette.bgContainer,
      siderBg: palette.bgContainer,
      headerHeight: 48,
      headerPadding: '0 18px',
    },
    Menu: {
      itemBg: 'transparent',
      itemHeight: 40,
      itemBorderRadius: 10,
      itemMarginInline: 0,
      itemSelectedBg: palette.accentTint,
      itemSelectedColor: palette.accentHover,
      itemColor: palette.textTertiary,
      itemHoverBg: palette.bgHover,
      activeBarWidth: 0,
      activeBarBorderWidth: 0,
    },
    Table: {
      // A band a step darker than the body, its label and hairline to match (RLP-01).
      headerBg: palette.bgTableHeader,
      headerColor: palette.textSecondary,
      headerSplitColor: 'transparent',
      borderColor: palette.borderCard,
      rowHoverBg: palette.bgApp,
      cellPaddingBlock: 13,
      cellPaddingInline: 12,
      headerBorderRadius: 0,
      footerBg: palette.bgSubtleAlt,
    },
    Card: {
      headerBg: 'transparent',
      headerFontSize: type.cardTitle.fontSize,
      paddingLG: 20,
      colorBorderSecondary: palette.borderCard,
    },
    Button: {
      // antd's default primary carries a coloured drop shadow. The prototypes
      // have none — depth comes from the card, not from every control on it.
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      fontWeight: 600,
    },
    Modal: {
      borderRadiusLG: 18,
      titleFontSize: type.cardTitle.fontSize,
      headerBg: palette.bgContainer,
      footerBg: palette.bgSubtle,
      contentBg: palette.bgContainer,
    },
    Input: { paddingBlock: 8, activeShadow: `0 0 0 3px ${palette.accentRing}` },
    InputNumber: { activeShadow: `0 0 0 3px ${palette.accentRing}` },
    Select: { optionSelectedBg: palette.accentTint },
    Segmented: {
      trackBg: palette.bgHover,
      itemSelectedBg: palette.bgContainer,
      itemSelectedColor: palette.text,
      trackPadding: 3,
      borderRadius: 10,
    },
    Tooltip: { colorBgSpotlight: palette.ink, borderRadius: 8 },
    Tabs: { horizontalItemPadding: '10px 0', cardBg: palette.bgSubtleAlt },
    Alert: { withDescriptionPadding: '14px 15px' },
    Progress: { defaultColor: palette.accent, remainingColor: palette.track },
    Tag: { defaultBg: palette.bgHover, defaultColor: palette.textSecondary },
    Collapse: { headerBg: 'transparent', contentBg: palette.bgContainer },
  },
}

/**
 * Field — tablet, gloves, sun.
 *
 * 48px is the floor for anything tappable; the confirm button on B2 is larger
 * still and set on the component. The larger base font is not decoration: this
 * screen is read at arm's length off a scaffold.
 */
export const fieldTheme: ThemeConfig = {
  token: {
    ...sharedTokens,
    colorError: fieldError,
    ...derivedTypeSteps(14),
    controlHeight: 48,
    controlHeightSM: 40,
    borderRadius: 12,
    borderRadiusLG: 14,
    borderRadiusSM: 10,
    padding: 16,
    paddingLG: 20,
  },
  components: {
    Layout: { bodyBg: palette.bgApp, headerBg: palette.bgContainer, headerHeight: 48 },
    Card: { headerBg: 'transparent', paddingLG: 20, colorBorderSecondary: palette.borderCard },
    Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', fontWeight: 600 },
    Modal: {
      borderRadiusLG: 18,
      titleFontSize: 17,
      headerBg: palette.bgContainer,
      footerBg: palette.bgSubtle,
      contentBg: palette.bgContainer,
    },
    Select: { optionSelectedBg: palette.accentTint, optionHeight: 48, optionPadding: '12px 13px' },
    // antd derives a day cell from controlHeightSM (40): 60 px wide, a 456 px
    // panel that a 375 px phone clipped and widened. 42 px cells make it
    // 7 x 42 + 2 x 18 = 330 px (375 less 16 px a side), still 40 px tappable.
    DatePicker: { cellWidth: 42, cellHeight: 40 },
    Tabs: { horizontalItemPadding: '12px 0' },
    Table: {
      // The admin's header band, on the field too (RLP-01).
      headerBg: palette.bgTableHeader,
      headerColor: palette.textSecondary,
      borderColor: palette.borderCard,
      cellPaddingBlock: 14,
    },
    Progress: { defaultColor: palette.accent, remainingColor: palette.track },
    Tooltip: { colorBgSpotlight: palette.ink, borderRadius: 8 },
  },
}

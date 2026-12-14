import {
  ArrowLeftOutlined, ContainerOutlined, EllipsisOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined,
} from '@ant-design/icons'
import { Button, ConfigProvider, Drawer, Layout, Menu, Spin, Tooltip } from 'antd'
import { Suspense, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, type Role } from '../../auth/AuthProvider'
import { roleHome } from '../../auth/roleHome'
import { ConsequenceModal } from '../../components/ConsequenceModal'
import { TypeScaleProvider } from '../../components/typeScale'
import { APP_BASE_PATH, LOGIN_PATH } from '../../config'
import { initialsOf } from '../../lib/initials'
import { adminTheme, fieldTheme, fieldType, palette, space, type } from '../../theme'
import { FieldAccountTrigger } from '../gs/FieldAccountTrigger'
import { FIELD_SAFE_AREA_BOTTOM, FIELD_TAB_BAR_SPACE, useFieldPhone } from '../gs/fieldSections'
import { VtShellContext } from './components/vtShell'
import { vtPhoneTabs, vtSectionOf, vtSectionsFor, type VtSection } from './vtSections'

const OPEN_WIDTH = 240
const COLLAPSED_WIDTH = 66
/** The phone's top bar: a 48 px field control and 8 px either side, as FieldHeader. */
const TOP_BAR_HEIGHT = 64

const ROLE_LABEL: Record<Role, string> = {
  admin: 'Quản trị viên',
  storekeeper: 'Thủ kho',
  gs: 'GS',
  viewer: 'Visitor',
  // Never shown: the route refuses a Nhà thầu (GT-ROLE-5); here for the Record.
  contractor: 'Nhà thầu',
}

/** Gói thầu, the other module every Vật tư role opens (R-NAV): under the sections, never one of them. */
const GOITHAU_HREF = `${APP_BASE_PATH}/goi-thau`

const ellipsis: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

const sectionHref = (s: VtSection) => (s.path === '' ? `${APP_BASE_PATH}/vat-tu` : `${APP_BASE_PATH}/vat-tu/${s.path}`)

/** The way back out of Vật tư (VT-NAV-4): the admin's Quản trị, a GS's or viewer's Dự án; the Thủ kho lives here. */
function backLinkOf(role: Role): { label: string; to: string } | null {
  if (role === 'admin') return { label: 'Quản trị', to: `${APP_BASE_PATH}/admin/projects` }
  if (role === 'gs' || role === 'viewer') return { label: 'Dự án', to: roleHome(role) }
  return null
}

const pageFallback = <Spin style={{ display: 'block', margin: '25vh auto' }} />

/**
 * The shell of `/vat-tu` (VT-NAV-1), one for every role. From 768 px a left
 * Sider like AdminLayout's, on the admin theme and type scale: the way
 * back out above the sections the role sees (VT-NAV-2), the account and
 * Đăng xuất at its foot. Below 768 px the field's frame, on the field theme
 * (48 px controls): a top bar with the way back, the page's title and the
 * account, and a bottom tab bar of the role's daily sections (VT-NAV-3)
 * whose "Thêm" opens a sheet of the rest. Each page ends itself with the
 * copyright line (VtPage).
 */
export function VatTuLayout() {
  const phone = useFieldPhone()
  const { profile } = useAuth()
  const role: Role = profile?.role ?? 'viewer'
  const { pathname } = useLocation()
  // A section the role cannot see is no section: its address shows the not-found page.
  const section = vtSectionsFor(role).find((s) => s.key === vtSectionOf(pathname)?.key)
  const [pageTitle, setPageTitle] = useState<string | null>(null)
  const shell = useMemo(() => ({ setTitle: setPageTitle }), [])
  const back = backLinkOf(role)

  /*
    One tree on both sides of 768 px: only the frame around the page
    changes, and the page -- the content, always the second child -- stays
    mounted, so a form half filled in survives a rotated tablet, and the
    first desktop paint (antd reads the breakpoint after mounting) does not
    mount the page twice.
  */
  return (
    <ConfigProvider theme={phone ? fieldTheme : adminTheme}>
      <TypeScaleProvider value={phone ? fieldType : type}>
        <Layout hasSider={!phone} style={{ minHeight: '100vh', paddingBottom: phone ? FIELD_TAB_BAR_SPACE : undefined }}>
          {phone
            ? <VtTopBar title={pageTitle ?? section?.label ?? 'Vật tư'} back={back} />
            : <VtSider role={role} section={section} back={back} />}
          <Layout.Content style={{ minWidth: 0, background: palette.bgApp, display: 'flex', flexDirection: 'column' }}>
            <VtShellContext.Provider value={shell}>
              <Suspense fallback={pageFallback}>
                <Outlet />
              </Suspense>
            </VtShellContext.Provider>
          </Layout.Content>
          {phone && <VtTabBar role={role} section={section} />}
        </Layout>
      </TypeScaleProvider>
    </ConfigProvider>
  )
}

/** The desktop's left rail: the way back, the sections, the account and Đăng xuất. */
function VtSider({ role, section, back }: {
  role: Role
  section: VtSection | undefined
  back: { label: string; to: string } | null
}) {
  const { profile, signOut } = useAuth()
  const navigate = useNavigate()
  const [collapsed, setCollapsed] = useState(false)
  const [confirmingOut, setConfirmingOut] = useState(false)

  return (
    <>
      <Layout.Sider
        theme="light"
        width={OPEN_WIDTH}
        collapsedWidth={COLLAPSED_WIDTH}
        collapsed={collapsed}
        style={{
          borderRight: `1px solid ${palette.borderCard}`,
          position: 'sticky',
          top: 0,
          height: '100vh',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div
            style={
              collapsed
                ? { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 11, padding: '18px 0 14px' }
                : { display: 'flex', alignItems: 'center', gap: 11, padding: '20px 16px 16px' }
            }
          >
            <span style={{ width: 30, height: 30, borderRadius: 9, background: palette.accent, flex: 'none' }} />
            {!collapsed && (
              <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.25, flex: 1, minWidth: 0 }}>
                Construction Management
              </span>
            )}
            <Button
              type="text"
              aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((v) => !v)}
            />
          </div>

          {back !== null && (
            <SiderLink to={back.to} label={back.label} icon={<ArrowLeftOutlined aria-hidden />} collapsed={collapsed} />
          )}

          <Menu
            mode="inline"
            inlineCollapsed={collapsed}
            selectedKeys={section ? [section.key] : []}
            style={{ borderInlineEnd: 0, padding: collapsed ? '4px 0' : '4px 12px', overflowY: 'auto' }}
            items={vtSectionsFor(role).map((s) => {
              const Icon = s.icon
              return { key: s.key, icon: <Icon />, label: <Link to={sectionHref(s)}>{s.label}</Link> }
            })}
          />

          <SiderLink to={GOITHAU_HREF} label="Gói thầu" icon={<ContainerOutlined aria-hidden />} collapsed={collapsed} />

          <div
            style={
              collapsed
                ? {
                  marginTop: 'auto',
                  padding: '14px 0 16px',
                  borderTop: `1px solid ${palette.borderCard}`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }
                : {
                  marginTop: 'auto',
                  padding: '14px 16px 16px',
                  borderTop: `1px solid ${palette.borderCard}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 11,
                }
            }
          >
            <span
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: palette.accent,
                color: '#fff',
                ...type.micro,
                lineHeight: '34px',
                textAlign: 'center',
                flex: 'none',
              }}
            >
              {initialsOf(profile?.fullName ?? '')}
            </span>
            {!collapsed && (
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ ...type.bodyStrong, lineHeight: 1.3, ...ellipsis }}>{profile?.fullName}</div>
                <div style={{ ...type.caption, lineHeight: 1.3, color: palette.textTertiary, marginTop: 2 }}>
                  {ROLE_LABEL[role]}
                </div>
              </div>
            )}
            <Tooltip title="Đăng xuất" placement="right">
              <Button aria-label="Đăng xuất" icon={<LogoutOutlined />} onClick={() => setConfirmingOut(true)} />
            </Tooltip>
          </div>
        </div>
      </Layout.Sider>

      <ConsequenceModal
        open={confirmingOut}
        tag="Xác nhận"
        title="Đăng xuất?"
        description="Phiên làm việc hiện tại kết thúc:"
        items={[{ label: profile?.fullName ?? '', meta: ROLE_LABEL[role] }]}
        consequences={['Thay đổi chưa lưu ở màn đang mở bị mất']}
        okText="Vẫn đăng xuất"
        onCancel={() => setConfirmingOut(false)}
        onOk={() => void signOut().then(() => navigate(LOGIN_PATH, { replace: true }))}
      />
    </>
  )
}

/** A way out of Vật tư in the rail, named by its label; a collapsed rail shows the icon and the label as a tooltip. */
function SiderLink({ to, label, icon, collapsed }: { to: string; label: string; icon: ReactNode; collapsed: boolean }) {
  return (
    <Tooltip title={collapsed ? label : undefined} placement="right">
      <Link
        to={to}
        aria-label={label}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'flex-start',
          gap: space.sm,
          margin: collapsed ? '0 0 4px' : '0 12px 4px',
          padding: collapsed ? '8px 0' : '8px 12px',
          ...type.body,
          color: palette.textSecondary,
          textDecoration: 'none',
        }}
      >
        {icon}
        {!collapsed && label}
      </Link>
    </Tooltip>
  )
}

/** One item of the bottom bar: icon over label, the page's own marked by colour and a top rule (GS-06). */
function tabStyle(active: boolean): CSSProperties {
  return {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    padding: 0,
    background: 'none',
    border: 0,
    cursor: 'pointer',
    textDecoration: 'none',
    whiteSpace: 'nowrap',
    ...type.caption,
    color: active ? palette.accent : palette.textSecondary,
    borderTop: `2px solid ${active ? palette.accent : 'transparent'}`,
  }
}

/** One line of the "Thêm" sheet, the page's own in the accent. */
function sheetLinkStyle(active: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
    paddingInline: space.xl,
    ...(active ? fieldType.bodyStrong : fieldType.body),
    color: active ? palette.accent : palette.text,
    textDecoration: 'none',
  }
}

/** The phone's top bar: the way back, the page's title, the account. */
function VtTopBar({ title, back }: { title: string; back: { label: string; to: string } | null }) {
  return (
    <Layout.Header
      style={{
        background: palette.bgContainer,
        borderBottom: `1px solid ${palette.borderCard}`,
        display: 'flex',
        flexWrap: 'nowrap',
        alignItems: 'center',
        gap: space.sm,
        paddingInline: space.md,
        height: TOP_BAR_HEIGHT,
        lineHeight: 'normal',
        overflow: 'hidden',
      }}
    >
      {back !== null && (
        <Link
          to={back.to}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: space.xs,
            flex: 'none',
            ...fieldType.body,
            color: palette.accent,
            textDecoration: 'none',
          }}
        >
          <ArrowLeftOutlined aria-hidden />
          {back.label}
        </Link>
      )}
      <h1 style={{ ...type.pageTitle, ...ellipsis, margin: 0, minWidth: 0, color: palette.text }}>{title}</h1>
      <FieldAccountTrigger consequences={[]} />
    </Layout.Header>
  )
}

/** The phone's bottom bar of the role's daily sections, and the "Thêm" sheet of the rest (VT-NAV-3). */
function VtTabBar({ role, section }: { role: Role; section: VtSection | undefined }) {
  const [moreOpen, setMoreOpen] = useState(false)
  const tabs = vtPhoneTabs(role)
  const inBar = tabs.filter((t): t is VtSection => t !== 'more')
  const rest = vtSectionsFor(role).filter((s) => !inBar.some((t) => t.key === s.key))
  const onRest = section !== undefined && rest.some((s) => s.key === section.key)

  return (
    <>
      <nav
        aria-label="Điều hướng"
        style={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 10,
          display: 'flex',
          height: FIELD_TAB_BAR_SPACE,
          paddingBottom: `calc(${FIELD_SAFE_AREA_BOTTOM})`,
          boxSizing: 'border-box',
          background: palette.bgContainer,
          borderTop: `1px solid ${palette.borderCard}`,
        }}
      >
        {tabs.map((t) => {
          if (t === 'more') {
            return (
              <button
                key="more"
                type="button"
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                aria-current={onRest ? 'page' : undefined}
                onClick={() => setMoreOpen(true)}
                style={tabStyle(onRest)}
              >
                <EllipsisOutlined aria-hidden style={{ fontSize: 20 }} />
                Thêm
              </button>
            )
          }
          const active = section?.key === t.key
          const Icon = t.icon
          return (
            <Link key={t.key} to={sectionHref(t)} aria-current={active ? 'page' : undefined} style={tabStyle(active)}>
              <span aria-hidden style={{ fontSize: 20, lineHeight: 1 }}><Icon /></span>
              <span style={{ ...ellipsis, maxWidth: '100%' }}>{t.label}</span>
            </Link>
          )
        })}
      </nav>

      <Drawer
        title="Thêm"
        placement="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        height="auto"
        destroyOnHidden
        styles={{
          content: { maxHeight: '80vh', display: 'flex', flexDirection: 'column' },
          body: {
            flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: `${space.sm}px 0`,
            paddingBottom: `calc(${space.lg}px + env(safe-area-inset-bottom, 0px))`,
          },
        }}
      >
        <nav aria-label="Các mục khác" style={{ display: 'flex', flexDirection: 'column' }}>
          {rest.map((s) => {
            const Icon = s.icon
            const active = section?.key === s.key
            return (
              <Link
                key={s.key}
                to={sectionHref(s)}
                aria-current={active ? 'page' : undefined}
                onClick={() => setMoreOpen(false)}
                style={sheetLinkStyle(active)}
              >
                <span aria-hidden style={{ fontSize: 18, lineHeight: 1 }}><Icon /></span>
                {s.label}
              </Link>
            )
          })}
          {/* Last, the other module (R-NAV): leaving Vật tư, so never the current page. */}
          <Link to={GOITHAU_HREF} style={sheetLinkStyle(false)}>
            <span aria-hidden style={{ fontSize: 18, lineHeight: 1 }}><ContainerOutlined /></span>
            Gói thầu
          </Link>
        </nav>
      </Drawer>
    </>
  )
}

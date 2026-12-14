import {
  ApartmentOutlined,
  AreaChartOutlined,
  BuildOutlined,
  ContainerOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  LineChartOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  NodeIndexOutlined,
  TeamOutlined,
} from '@ant-design/icons'
import { Button, Layout, Menu, Tooltip } from 'antd'
import { useState, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { APP_BASE_PATH, LOGIN_PATH } from '../../config'
import { useAuth } from '../../auth/AuthProvider'
import { ConsequenceModal } from '../../components/ConsequenceModal'
import { Copyright } from '../../components/Copyright'
import { initialsOf } from '../../lib/initials'
import { palette, space, type } from '../../theme'

/** `to` for a destination outside /admin; the rest link to /admin/<key>. */
const items: Array<{ key: string; label: string; icon: ReactNode; to?: string }> = [
  { key: 'projects', label: 'Dự án', icon: <FolderOpenOutlined /> },
  { key: 'works', label: 'Công việc', icon: <ApartmentOutlined /> },
  { key: 'decks', label: 'Sàn', icon: <BuildOutlined /> },
  { key: 'dashboard', label: 'Năng suất', icon: <LineChartOutlined /> },
  // RV5-28: "KPI nằm 1 mục riêng trên thanh menu", immediately after Năng suất.
  { key: 'kpi', label: 'KPI', icon: <AreaChartOutlined /> },
  // Piping spec §11: the per-project Piping module, after KPI.
  { key: 'piping', label: 'Piping', icon: <NodeIndexOutlined /> },
  // VT-NAV-4: the Vật tư module, its own shell at /vat-tu, after Piping.
  { key: 'vat-tu', label: 'Vật tư', icon: <InboxOutlined />, to: `${APP_BASE_PATH}/vat-tu` },
  // R-NAV: the Gói thầu module, its own shell at /goi-thau, after Vật tư.
  { key: 'goi-thau', label: 'Gói thầu', icon: <ContainerOutlined />, to: `${APP_BASE_PATH}/goi-thau` },
  // NL-01: accounts and employees are one list, Nhân lực.
  { key: 'users', label: 'Nhân lực', icon: <TeamOutlined /> },
]

const OPEN_WIDTH = 240
const COLLAPSED_WIDTH = 66

export function AdminLayout() {
  const { profile, signOut } = useAuth()
  const [confirmingOut, setConfirmingOut] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(false)

  /*
    Matched on a path SEGMENT, not on the end of the string. A deck's own
    address is /admin/decks/:id, and an `endsWith` match leaves the entire
    sidebar unselected on the screen the admin spends the most time in --
    which reads as "you are nowhere".
  */
  // Nothing is selected on a path that is not a destination: the not-found
  // page renders inside this shell, and highlighting Dự án there said the
  // admin was on the projects screen. `/admin` itself redirects to projects.
  const segments = pathname.split('/')
  const selected =
    items.find((i) => segments.includes(i.key))?.key
    ?? (pathname.replace(/\/+$/, '') === '/admin' ? 'projects' : undefined)

  return (
    <Layout style={{ minHeight: '100vh' }}>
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
            <span
              style={{
                width: 30,
                height: 30,
                borderRadius: 9,
                background: palette.accent,
                flex: 'none',
              }}
            />
            {!collapsed && (
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  letterSpacing: '-0.01em',
                  lineHeight: 1.25,
                  flex: 1,
                  minWidth: 0,
                  // The name is longer than the space beside the mark at the
                  // open rail's width. Wrapped onto a second line rather than
                  // ellipsised: an ellipsis read as "Construction Ma…" on
                  // every screen, which is the product's name cut short.
                }}
              >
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

          <Menu
            mode="inline"
            inlineCollapsed={collapsed}
            selectedKeys={selected ? [selected] : []}
            style={{ borderInlineEnd: 0, padding: collapsed ? '4px 0' : '4px 12px' }}
            items={items.map((i) => ({
              key: i.key,
              icon: i.icon,
              label: <Link to={i.to ?? `${APP_BASE_PATH}/admin/${i.key}`}>{i.label}</Link>,
            }))}
          />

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
                <div
                  style={{
                    ...type.bodyStrong,
                    lineHeight: 1.3,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {profile?.fullName}
                </div>
                <div style={{ ...type.caption, lineHeight: 1.3, color: palette.textTertiary, marginTop: 2 }}>
                  Quản trị viên
                </div>
              </div>
            )}
            {/*
              Navigated, not merely signed out. Without this the session goes
              but the URL stays on an admin route, so the login form appears
              under a path the person is no longer allowed on -- and a refresh
              puts them straight back there.
            */}
            <Tooltip title="Đăng xuất" placement="right">
              <Button
                aria-label="Đăng xuất"
                icon={<LogoutOutlined />}
                onClick={() =>
                  setConfirmingOut(true)
                }
              />
            </Tooltip>
          </div>
        </div>
      </Layout.Sider>

      {/*
        No padding here on purpose. Every admin screen opens with a full-bleed
        PageHeader -- white, with its own bottom rule running the full width --
        and an inset content area would leave that rule floating short of both
        edges. The screens pad their own bodies with PageBody.

        The copyright line ends the column (RV7-2), at the bottom of a short
        screen, lined up with PageBody's right edge. The screen keeps a block
        box of its own, as before the column became a flex column.
      */}
      <Layout.Content style={{ minWidth: 0, background: palette.bgApp, display: 'flex', flexDirection: 'column' }}>
        <div>
          <Outlet />
        </div>
        <Copyright paddingInline={space.xxl} />
      </Layout.Content>

      <ConsequenceModal
        open={confirmingOut}
        tag="Xác nhận"
        title="Đăng xuất?"
        description="Phiên làm việc hiện tại kết thúc:"
        items={[{ label: profile?.fullName ?? '', meta: 'Quản trị viên' }]}
        consequences={['Thay đổi chưa lưu ở màn đang mở bị mất']}
        okText="Vẫn đăng xuất"
        onCancel={() => setConfirmingOut(false)}
        onOk={() => void signOut().then(() => navigate(LOGIN_PATH, { replace: true }))}
      />
    </Layout>
  )
}

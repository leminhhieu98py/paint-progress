import { Alert, App, Button, Form, Input, Modal, Select } from 'antd'
import { useRef, useState } from 'react'
import { modalProps } from '../../../components/modalChrome'
import { searchSelectProps } from '../../../components/searchSelect'
import type { GtContractor } from '../../../domain/goithau/types'
import { createContractorAccount } from '../../../lib/goithauApi/contractors'
import { generatePassword } from '../../../lib/passwordGen'
import { space } from '../../../theme'
import { PasswordInput } from '../../admin/PasswordInput'
import { PASSWORD_RULES, USERNAME_RULES } from '../../admin/nhanLucForm'

interface Values {
  contractorId?: string
  fullName: string
  username: string
  password: string
}

/**
 * «Thêm tài khoản nhà thầu» (GT-ROLE-7, contract §6.4): the one place a Nhà
 * thầu account is made, for a company still worked with; login and password
 * follow Nhân lực's rules and its password field. The account exists once
 * created: a link that then fails is said, and the row offers «Gắn nhà
 * thầu». Password reset, lock and delete stay in Nhân lực.
 */
export function AccountModal({ open, contractors, onClose, onCreated }: {
  open: boolean
  contractors: GtContractor[]
  onClose: () => void
  onCreated: () => void
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm<Values>()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const busy = useRef(false)

  const submit = async (values: Values) => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setFailure(null)
    const username = values.username.trim().toLowerCase()
    try {
      const { linked } = await createContractorAccount({
        username,
        fullName: values.fullName.trim(),
        password: values.password,
        contractorId: values.contractorId as string,
      })
      if (linked) message.success(`Đã tạo tài khoản ${username}`)
      else message.warning('Đã tạo tài khoản nhưng chưa gắn được nhà thầu. Gắn lại ở danh sách tài khoản.')
      onCreated()
    } catch (e) {
      setFailure((e as Error).message)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Thêm tài khoản nhà thầu"
      onCancel={() => !saving && onClose()}
      {...modalProps}
      footer={[
        <Button key="cancel" disabled={saving} onClick={onClose}>Huỷ</Button>,
        <Button key="ok" type="primary" loading={saving} onClick={() => form.submit()}>Thêm</Button>,
      ]}
    >
      {failure !== null && <Alert type="error" showIcon message={failure} style={{ marginBottom: space.md }} />}
      <Form<Values> form={form} layout="vertical" onFinish={(values) => void submit(values)}>
        <Form.Item name="contractorId" label="Nhà thầu" rules={[{ required: true, message: 'Chọn nhà thầu' }]}>
          <Select<string>
            aria-label="Nhà thầu"
            {...searchSelectProps}
            placeholder="Chọn nhà thầu"
            options={contractors.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))}
          />
        </Form.Item>
        <Form.Item name="fullName" label="Họ tên" rules={[{ required: true, whitespace: true, message: 'Nhập họ tên' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="username" label="Tên đăng nhập" rules={USERNAME_RULES}>
          <Input />
        </Form.Item>
        <Form.Item name="password" label="Mật khẩu" rules={PASSWORD_RULES}>
          <PasswordInput onGenerate={() => form.setFieldsValue({ password: generatePassword() })} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

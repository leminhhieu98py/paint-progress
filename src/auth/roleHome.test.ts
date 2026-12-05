import { describe, expect, it } from 'vitest'
import { APP_BASE_PATH } from '../config'
import { roleHome } from './roleHome'

describe('roleHome', () => {
  it.each([
    ['admin', `${APP_BASE_PATH}/admin/projects`],
    ['viewer', `${APP_BASE_PATH}/gs`],
    ['gs', APP_BASE_PATH || '/'],
    // VT-ROLE-4: the Thủ kho's home is Vật tư, never the bare 404 at the base path.
    ['storekeeper', `${APP_BASE_PATH}/vat-tu`],
  ] as const)('sends a %s to %s', (role, home) => {
    expect(roleHome(role)).toBe(home)
  })
})

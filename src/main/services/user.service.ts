import { userRepository } from '../repositories/user.repository'
import { roleRepository } from '../repositories/role.repository'
import { audit } from './audit'
import { AppError } from '../utils/errors'
import type { PageResult, SelectOption } from '@shared/types/common'
import type { Role, RoleWithPermissions, UserDetail } from '@shared/types/entities'
import type { RoleInput, UserInput, UserQuery } from '@shared/types/dto'

export class UserService {
  async list(query: UserQuery): Promise<PageResult<UserDetail>> {
    return userRepository.list(query ?? {})
  }

  async get(id: number): Promise<UserDetail> {
    return userRepository.detail(id)
  }

  async create(input: UserInput): Promise<UserDetail> {
    await this.validate(input)
    const user = await userRepository.create(input)
    await audit('create', 'users', user.id, `Thêm tài khoản ${user.username} (${user.roleName})`)
    return user
  }

  async update(id: number, input: UserInput): Promise<UserDetail> {
    await this.validate(input, true)
    const user = await userRepository.update(id, input)
    await audit('update', 'users', user.id, `Cập nhật tài khoản ${user.username}`)
    return user
  }

  async remove(id: number): Promise<boolean> {
    const user = await userRepository.detail(id)
    await userRepository.assertDeletable(id)
    const done = await userRepository.softDelete(id)
    if (done) await audit('delete', 'users', id, `Xoá tài khoản ${user.username}`)
    return done
  }

  private async validate(input: UserInput, isUpdate = false): Promise<void> {
    const username = input.username?.trim()
    if (!username) throw AppError.validation('Tên đăng nhập không được để trống.')
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      throw AppError.validation(
        'Tên đăng nhập chỉ gồm chữ, số, dấu chấm, gạch dưới và gạch ngang (3–32 ký tự).'
      )
    }
    if (!input.fullName?.trim()) throw AppError.validation('Họ tên không được để trống.')
    if (!(await roleRepository.exists(input.roleId)))
      throw AppError.validation('Vai trò không tồn tại.')
    if (!isUpdate && (!input.password || input.password.length < 6)) {
      throw AppError.validation('Mật khẩu phải có ít nhất 6 ký tự.')
    }
    if (isUpdate && input.password?.trim() && input.password.length < 6) {
      throw AppError.validation('Mật khẩu phải có ít nhất 6 ký tự.')
    }
  }
}

export class RoleService {
  async list(): Promise<RoleWithPermissions[]> {
    return roleRepository.listWithPermissions()
  }

  async create(input: RoleInput): Promise<Role> {
    this.validate(input)
    const role = await roleRepository.create(input)
    await audit('create', 'roles', role.id, `Thêm vai trò ${role.name}`)
    return role
  }

  async update(id: number, input: RoleInput): Promise<Role> {
    this.validate(input)
    const role = await roleRepository.update(id, input)
    await audit('update', 'roles', role.id, `Cập nhật quyền vai trò ${role.name}`, {
      permissions: input.permissions.length
    })
    return role
  }

  async remove(id: number): Promise<boolean> {
    const role = await roleRepository.findByIdOrFail(id, 'Vai trò')
    await roleRepository.assertDeletable(id)
    const done = await roleRepository.softDelete(id)
    if (done) await audit('delete', 'roles', id, `Xoá vai trò ${role.name}`)
    return done
  }

  async options(): Promise<SelectOption[]> {
    return roleRepository.options()
  }

  private validate(input: RoleInput): void {
    if (!input.name?.trim()) throw AppError.validation('Tên vai trò không được để trống.')
    if (!input.code?.trim()) throw AppError.validation('Mã vai trò không được để trống.')
    if (!/^[a-z0-9_-]{2,32}$/.test(input.code.trim().toLowerCase())) {
      throw AppError.validation('Mã vai trò chỉ gồm chữ thường, số, gạch dưới và gạch ngang.')
    }
  }
}

export const userService = new UserService()
export const roleService = new RoleService()

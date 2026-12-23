import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { StorageAdapter } from './storageAdapter.ts'

const validKeyPattern = /^[0-9a-f]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf|doc|docx|xls|xlsx|json)$/

export class LocalDiskStorageAdapter implements StorageAdapter {
  private readonly root: string
  private readonly rootWithSep: string

  constructor(rootDirectory: string) {
    this.root = path.resolve(rootDirectory)
    this.rootWithSep = this.root.endsWith(path.sep) ? this.root : this.root + path.sep
  }

  private resolveSafe(key: string): string {
    if (!validKeyPattern.test(key)) throw new Error('Invalid storage key')
    const target = path.resolve(this.root, key)
    if (!target.startsWith(this.rootWithSep)) throw new Error('Storage key escapes root directory')
    return target
  }

  async put(key: string, data: Buffer): Promise<void> {
    const target = this.resolveSafe(key)
    await mkdir(path.dirname(target), { recursive: true })
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, data, { flag: 'wx' })
      await rename(temp, target)
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
  }

  async get(key: string): Promise<Buffer | undefined> {
    const target = this.resolveSafe(key)
    try {
      return await readFile(target)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    }
  }

  async delete(key: string): Promise<void> {
    const target = this.resolveSafe(key)
    try {
      await unlink(target)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
  }
}

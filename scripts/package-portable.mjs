import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'release', 'QuanLyTrungTam-mysql-local')
const required = ['dist-web', 'dist-server', 'node_modules', 'drizzle/mysql']

for (const directory of required) {
  if (!existsSync(join(root, directory))) {
    throw new Error(`Thiếu ${directory}. Hãy chạy "npm.cmd run build:web" trước.`)
  }
}

await mkdir(join(output, 'runtime'), { recursive: true })

for (const directory of required) {
  const destination = join(output, directory)
  await mkdir(dirname(destination), { recursive: true })
  await rm(destination, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  await cp(join(root, directory), destination, { recursive: true, dereference: true })
}

await cp(join(root, '.env.example'), join(output, '.env.example'))
await cp(join(root, 'MYSQL.md'), join(output, 'MYSQL.md'))
await cp(process.execPath, join(output, 'runtime', 'node.exe'))
await cp(join(root, 'scripts', 'portable', 'update-from-github.bat'), join(output, 'update-from-github.bat'))

await cp(join(root, 'scripts', 'portable', 'start-local.cmd'), join(output, 'start-local.cmd'))

await writeFile(join(output, 'README.txt'), [
  'QUAN LY TRUNG TAM - BAN PORTABLE MYSQL',
  '',
  '1. Tao .env tu .env.example va cau hinh database MySQL 8.4.',
  '2. Chay migration va nhap du lieu theo huong dan MYSQL.md.',
  '3. Chay start-local.cmd de mo ung dung tai http://localhost:3002.',
  ''
].join('\r\n'), 'utf8')

const size = await directorySize(output)
console.info(`Đã tạo bản portable: ${relative(root, output)} (${(size / 1024 / 1024).toFixed(1)} MB)`)

async function directorySize(directory) {
  let total = 0
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    total += entry.isDirectory() ? await directorySize(path) : (await stat(path)).size
  }
  return total
}

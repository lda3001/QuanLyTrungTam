import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './src/main/database/schema/index.ts',
  out: './drizzle/mysql',
  dialect: 'mysql'
})

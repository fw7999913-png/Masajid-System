import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: { environment:'node', include:['tests/server/**/*.test.{ts,mjs}'], fileParallelism:false, maxWorkers:1, testTimeout:15000, hookTimeout:15000 },
})

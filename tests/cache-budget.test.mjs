import assert from 'node:assert/strict'
import { test } from 'node:test'
import policy from '../electron/memory-budget.cjs'

test('optional cache shrinks immediately and expands only after sustained headroom', () => {
  const sample = policy.createMemoryPolicy()
  const read = free => sample({ free: free * 1024 ** 2, total: 16 * 1024 ** 2 })
  const normal = read(3)
  assert.equal(read(8), normal)
  assert.equal(read(8), normal)
  assert.ok(read(8) > normal)
  assert.equal(read(1), 0)
  for (const free of [2, 1, 2, 1, 2]) assert.equal(read(free), 0)
  assert.equal(read(4), 0)
  assert.equal(read(4), 0)
  assert.equal(read(4), normal)
  assert.throws(() => sample({ free: NaN, total: 100 }))
})

test('cross-platform memory sampler parses Linux /proc/meminfo and handles OS policies', async () => {
  const meminfo = [
    'MemTotal:       16384000 kB',
    'MemFree:          512000 kB',
    'MemAvailable:    6144000 kB',
    'Buffers:          256000 kB',
    'Cached:          4096000 kB',
  ].join('\n')
  assert.deepEqual(policy.parseLinuxMeminfo(meminfo), { free: 6144000, total: 16384000 })

  const legacyMeminfo = [
    'MemTotal:       8192000 kB',
    'MemFree:         500000 kB',
    'Buffers:         300000 kB',
    'Cached:         1200000 kB',
  ].join('\n')
  assert.deepEqual(policy.parseLinuxMeminfo(legacyMeminfo), { free: 2000000, total: 8192000 })

  assert.deepEqual(
    await policy.sampleSystemMemoryKB('linux', { readMeminfo: async () => meminfo }),
    { free: 6144000, total: 16384000 },
  )
  assert.deepEqual(
    await policy.sampleSystemMemoryKB('win32', { getSystemMemoryInfo: () => ({ free: 4096000, total: 16384000 }) }),
    { free: 4096000, total: 16384000 },
  )
  assert.equal(await policy.sampleSystemMemoryKB('darwin', { getSystemMemoryInfo: () => ({ free: 120000, total: 16384000 }) }), null)
})

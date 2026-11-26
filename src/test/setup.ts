import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(cleanup)
// jsdom cannot implement scrolling; browser coverage exercises real navigation.
Object.defineProperty(window, 'scrollTo', { value: vi.fn(), writable: true })

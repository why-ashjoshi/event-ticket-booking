import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

// jsdom has no viewport scrolling. Browser checks exercise the real pagination control.
beforeEach(() => { vi.stubGlobal('scrollTo', vi.fn()) })

afterEach(cleanup)

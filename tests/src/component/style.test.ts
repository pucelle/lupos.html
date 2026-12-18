import {UpdateQueue} from 'lupos'
import {addStyle} from '../../../web/out'
import {describe, it, expect} from 'vitest'


describe('Test component styles', () => {
	it('schedules styles added after an earlier flush', async () => {
		let first = `.late-style-first-${Date.now()}{color:red}`
		let second = `.late-style-second-${Date.now()}{color:blue}`

		addStyle(first as any)
		await UpdateQueue.untilComplete()
		let group = document.head.querySelector('style[lupos]')!
		expect(group.textContent).toContain(first)
		expect(group.textContent).not.toContain(second)

		addStyle(second as any)
		await UpdateQueue.untilComplete()

		expect(document.head.querySelector('style[lupos]')).toBe(group)
		expect(group.textContent!.split(first)).toHaveLength(2)
		expect(group.textContent!.split(second)).toHaveLength(2)
	})
})

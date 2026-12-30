import {Part, PartCallbackParameterMask, PartPositionType, UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, expect} from 'vitest'


describe('Test TemplateSlot', () => {

	/** Creates an empty slot at the end of a detached container. */
	function createSlot() {
		let host = document.createElement('div')
		let slot = new lupos.TemplateSlot(new lupos.SlotPosition(lupos.SlotPositionType.AfterContent, host))
		return {host, slot}
	}

	/** Finishes a leave and waits for the resulting DOM cleanup. */
	async function settle(leave: PromiseWithResolvers<void>) {
		leave.resolve()
		await new Promise(resolve => setTimeout(resolve, 0))
	}

	/** Creates a distinct template site with one controllable lifecycle callback pair. */
	function branch(label: string, part: Part) {
		let maker = new lupos.TemplateMaker(() => {
			let el = document.createElement('template')
			let node = document.createTextNode(label)
			el.content.append(node)

			return {
				el,
				position: new lupos.SlotPosition(lupos.SlotPositionType.Before, node),
				parts: [part, PartPositionType.DirectChildNode],
			}
		})

		return new lupos.CompiledTemplateResult(maker, [], null)
	}

	it('keeps a cached branch when its interrupted leave settles', async () => {
		let {host, slot} = createSlot()
		let block = new lupos.CacheBlock(slot)
		let leave = Promise.withResolvers<void>()
		let result = branch('A', {
			afterConnectCallback() {},
			beforeDisconnectCallback: () => leave.promise,
		})

		slot.afterConnectCallback(0)
		block.update(result)
		let first = host.firstChild
		block.update(null)
		block.update(result)
		await settle(leave)

		expect(host.firstChild).toBe(first)
		expect(host.textContent).toBe('A')
	})

	it('reclaims the correct DOM range across overlapping cached leaves', async () => {
		let {host, slot} = createSlot()
		let block = new lupos.CacheBlock(slot)
		let first = Promise.withResolvers<void>()
		let second = Promise.withResolvers<void>()
		let other = Promise.withResolvers<void>()
		let leaves = [first, second]
		let a = branch('A', {
			afterConnectCallback() {},
			beforeDisconnectCallback: () => leaves.shift()?.promise,
		})
		let b = branch('B', {
			afterConnectCallback() {},
			beforeDisconnectCallback: () => other.promise,
		})

		slot.afterConnectCallback(0)
		block.update(a)
		let original = host.firstChild
		block.update(b)
		block.update(a)
		expect(host.textContent).toBe('BA')
		expect(host.lastChild).toBe(original)

		block.update(null)
		await settle(first)
		expect(host.textContent).toBe('BA')

		await settle(second)
		expect(host.textContent).toBe('B')

		block.update(a)
		await settle(other)
		expect(host.textContent).toBe('A')
		expect(host.firstChild).toBe(original)
	})

	it('ignores a pending leave after the same range is recycled immediately', async () => {
		let {host, slot} = createSlot()
		let leave = Promise.withResolvers<void>()
		let pending = true
		let result = branch('A', {
			afterConnectCallback() {},
			beforeDisconnectCallback: () => pending ? leave.promise : undefined,
		})
		let template = result.maker.make(null)
		template.insertNodesBefore(slot.endOuterPosition)
		template.afterConnectCallback(0)
		let previous = template.recycleNodes()
		pending = false
		await template.recycleNodes()
		expect(host.firstChild).toBeNull()

		template.insertNodesBefore(slot.endOuterPosition)
		leave.resolve()
		await previous
		expect(host.textContent).toBe('A')
	})

	it.each(['retained', 'live', 'keyed'])('stops connecting an interrupted %s list', async mode => {
		let {slot} = createSlot()
		let calls: string[] = []
		let first = branch('A', {
			afterConnectCallback() {
				calls.push('A')
				slot.beforeDisconnectCallback(0)
			},
			beforeDisconnectCallback() {
				calls.push('leave A')
			},
		})
		let second = branch('B', {
			afterConnectCallback() {
				calls.push('B')
			},
			beforeDisconnectCallback() {},
		})

		let entries = [first, second]
		if (mode === 'retained') {
			slot.update(entries)
			slot.afterConnectCallback(0)
		}
		else if (mode === 'live') {
			slot.afterConnectCallback(0)
			slot.update(entries)
		}
		else {
			slot.afterConnectCallback(0)
			let loop = new lupos.ForBlock<lupos.CompiledTemplateResult>(slot)
			loop.updateKey(item => item.maker)
			loop.updateRenderFn(item => item)
			loop.updateData(entries)
			loop.afterConnectCallback(0)
			await UpdateQueue.untilComplete()
			loop.beforeDisconnectCallback(0)
		}

		expect(calls).toEqual(['A', 'leave A'])
	})

	it('keeps replacement content inactive when a child updates the disconnecting slot', () => {
		let {host, slot} = createSlot()
		let connected = 0
		let replacement = branch('B', {
			afterConnectCallback() {
				connected++
			},
			beforeDisconnectCallback() {},
		})
		let replace = true
		slot.update(branch('A', {
			afterConnectCallback() {},
			beforeDisconnectCallback() {
				if (replace) {
					replace = false
					slot.update(replacement)
				}
			},
		}))

		slot.afterConnectCallback(0)
		slot.beforeDisconnectCallback(0)
		expect(host.textContent).toBe('B')
		expect(connected).toBe(0)
		slot.afterConnectCallback(0)
		expect(connected).toBe(1)
	})

	it('clears a pending result while keeping the slot connected', async () => {
		let {host, slot} = createSlot()
		let wait = Promise.withResolvers<string>()
		slot.afterConnectCallback(0)
		slot.update('old')
		slot.updateAwait(wait.promise)
		slot.clear()
		wait.resolve('discarded')
		await UpdateQueue.untilComplete()
		expect(host.textContent).toBe('')
		expect(slot.hasContent()).toBe(false)
		expect(slot.connected).toBe(true)
	})

	it('forwards immediate removal requested inside the first disconnect callback', () => {
		let {slot} = createSlot()
		let flags: number[] = []
		slot.update(branch('A', {
			afterConnectCallback() {},
			beforeDisconnectCallback(param) {
				flags.push(param)
				if (flags.length === 1) {
					slot.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
				}
			},
		}))

		slot.afterConnectCallback(0)
		slot.beforeDisconnectCallback(0)
		expect(flags).toEqual([0, PartCallbackParameterMask.MoveImmediately])
		expect(slot.connected).toBe(false)
	})

	it('pauses the slot before callbacks and still forwards immediate removal', async () => {
		let {slot} = createSlot()
		let leave = Promise.withResolvers<void>()
		let flags: number[] = []
		slot.update(branch('A', {
			afterConnectCallback() {},
			beforeDisconnectCallback(param) {
				expect(slot.connected).toBe(false)
				flags.push(param)
				return flags.length === 1 ? leave.promise : undefined
			},
		}))

		expect(slot.connected).toBe(false)
		slot.afterConnectCallback(0)
		expect(slot.connected).toBe(true)
		let pending = slot.beforeDisconnectCallback(0)
		expect(pending).toBeInstanceOf(Promise)
		expect(slot.connected).toBe(false)

		let immediate = slot.beforeDisconnectCallback(PartCallbackParameterMask.MoveImmediately)
		expect(immediate).toBeUndefined()
		expect(flags).toEqual([0, PartCallbackParameterMask.MoveImmediately])
		expect(slot.connected).toBe(false)
		leave.resolve()
		await pending
	})

	it('waits for all children and settles overlapping leaves independently', async () => {
		let {slot} = createSlot()
		let first = Promise.withResolvers<void>()
		let second = Promise.withResolvers<void>()
		let last = Promise.withResolvers<void>()
		let leaves = [first, second, last]
		let part = {
			afterConnectCallback() {},
			beforeDisconnectCallback: () => leaves.shift()?.promise,
		}

		slot.update([branch('A', part), branch('B', part)])
		slot.afterConnectCallback(0)
		let completed: string[] = []
		let previous = Promise.resolve(slot.beforeDisconnectCallback(0))
			.then(() => completed.push('previous'))
		await settle(first)
		expect(completed).toEqual([])

		slot.afterConnectCallback(0)
		let current = Promise.resolve(slot.beforeDisconnectCallback(0))
			.then(() => completed.push('current'))
		second.resolve()
		await previous
		expect(completed).toEqual(['previous'])
		expect(slot.connected).toBe(false)

		last.resolve()
		await current
		expect(completed).toEqual(['previous', 'current'])

		slot.afterConnectCallback(0)
		expect(slot.beforeDisconnectCallback(0)).toBeUndefined()
	})

	it('TemplateSlot', async () => {
		let container = document.createElement('div')
		let pos1 = new lupos.SlotPosition(lupos.SlotPositionType.AfterContent, container)
		let slot = new lupos.TemplateSlot<any>(pos1, null)
		let result = lupos.html`<div>1</div>`
		let text = document.createTextNode('3')

		slot.update(result)
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('1')

		slot.update([result, result])
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('11')

		slot.update('2')
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('2')

		slot.update(text)
		await UpdateQueue.untilComplete()
		expect(container.textContent).toBe('3')
	})
})
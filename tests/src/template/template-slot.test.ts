import {Part, PartConnectedState, PartPositionType, UpdateQueue} from 'lupos'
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

	it('waits for all asynchronous leaves and ignores completion from a prior connection', async () => {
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
		let previous = slot.beforeDisconnectCallback(0)
		await settle(first)
		expect(slot.connectedState).toBe(PartConnectedState.Disconnecting)

		slot.afterConnectCallback(0)
		let current = slot.beforeDisconnectCallback(0)
		second.resolve()
		await previous
		expect(slot.connectedState).toBe(PartConnectedState.Disconnecting)

		last.resolve()
		await current
		expect(slot.connectedState).toBe(PartConnectedState.Disconnected)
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
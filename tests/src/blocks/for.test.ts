import {ForBlockKey, Observed, PartCallbackParameterMask, trackSet, UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, expect, vi} from 'vitest'


describe('Test For Block', () => {
	let render = (list: number[]) => {
		return lupos.html`
			<lu:for ${list}>${(item: number) => lupos.html`
				<div>${item}</div>
			`}</lu:for>
		`
	}


	let container = document.createElement('div')
	let slot = new lupos.TemplateSlot(new lupos.SlotPosition(lupos.SlotPositionType.AfterContent, container), null)
	slot.afterConnectCallback(PartCallbackParameterMask.AsDirectNode)


	it('For Block', async () => {

		slot.update(render([1]))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('1')

		slot.update(render([1, 2]))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('12')

		slot.update(render([2, 3]))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('23')

		slot.update(render([]))
		await UpdateQueue.untilComplete()
		expect(container.textContent).toEqual('')
	})


	it('updates a recycled row in place without moving or reconnecting it', async () => {
		let {container, slot} = createKeyedFixture()
		slot.update(render([1, 2, 3]))
		await UpdateQueue.untilComplete()

		let middle = container.children[1]
		let move = vi.spyOn(lupos.Template.prototype, 'moveNodesBefore')
		let connect = vi.spyOn(lupos.Template.prototype, 'afterConnectCallback')
		let disconnect = vi.spyOn(lupos.Template.prototype, 'beforeDisconnectCallback')
		try {
			slot.update(render([1, 4, 3]))
			await UpdateQueue.untilComplete()
			expect(container.children[1]).toBe(middle)
			expect(middle.textContent).toBe('4')
			expect(move).not.toHaveBeenCalled()
			expect(connect).not.toHaveBeenCalled()
			expect(disconnect).not.toHaveBeenCalled()
		}
		finally {
			move.mockRestore()
			connect.mockRestore()
			disconnect.mockRestore()
			slot.beforeDisconnectCallback(0)
		}
	})

	it('skips a queued loop after disconnect even if its slot stays connected', async () => {
		let {slot, container} = createKeyedFixture()
		let loop = new lupos.ForBlock<number>(slot)
		let calls = 0
		loop.updateRenderFn(item => {
			calls++
			return lupos.html`<div>${item}</div>` as unknown as lupos.CompiledTemplateResult
		})
		loop.updateData([1])
		loop.afterConnectCallback(0)
		loop.beforeDisconnectCallback(0)
		await UpdateQueue.untilComplete()
		expect(calls).toBe(0)

		loop.afterConnectCallback(0)
		await UpdateQueue.untilComplete()
		expect(calls).toBe(1)
		expect(container.textContent).toBe('1')
		loop.beforeDisconnectCallback(0)
	})


	it('For Block with Random Data', async () => {
		for (let i = 0; i < 10; i++) {
			let list: number[] = []
			list.push(Math.floor(Math.random() * 10))

			slot.update(render(list))
			await UpdateQueue.untilComplete()
			expect(container.textContent).toEqual(list.join(''))
		}
	})
})


/** Stable identity and displayed content can change independently. */
interface KeyedItem {

	/** Logical identity, preserved across object replacement. */
	id: number

	/** Content to refresh when an item is replaced. */
	label: string
}


/** Create an isolated connected slot for keyed loop tests. */
function createKeyedFixture() {
	let container = document.createElement('div')
	let slot = new lupos.TemplateSlot(new lupos.SlotPosition(lupos.SlotPositionType.AfterContent, container), null)
	slot.afterConnectCallback(PartCallbackParameterMask.AsDirectNode)
	return {container, slot}
}

/** Render replacement objects with a property name or callback selector. */
function renderKeyed(items: KeyedItem[], key: ForBlockKey<KeyedItem> = 'id') {
	return lupos.html`<lu:for ${item, index} of ${items} key=${key}>
		<div>${index}: ${item.label}</div>
	</lu:for>`
}


/**
 * Settles the leave and waits for disconnect callbacks
 * to remove the DOM nodes outside the render queue.
 */
async function settleLeave(wait: PromiseWithResolvers<boolean>, finished: boolean) {
	wait.resolve(finished)
	await new Promise(resolve => setTimeout(resolve, 0))
}


describe('Test keyed For Block', () => {
	it('reuses property-keyed nodes for replacement objects and reorders them', async () => {
		let {container, slot} = createKeyedFixture()
		slot.update(renderKeyed([{id: 1, label: 'one'}, {id: 2, label: 'two'}]))
		await UpdateQueue.untilComplete()
		let nodes = [...container.querySelectorAll('div')]
		nodes[0].setAttribute('data-state', 'retained')

		slot.update(renderKeyed([{id: 2, label: 'second'}, {id: 1, label: 'first'}]))
		await UpdateQueue.untilComplete()
		let updated = [...container.querySelectorAll('div')]
		expect(updated).toEqual([nodes[1], nodes[0]])
		expect(updated.map(node => node.textContent)).toEqual(['0: second', '1: first'])
		expect(updated[1].getAttribute('data-state')).toBe('retained')
	})

	it('moves a single node between a sibling and the end of its container without walking a range', async () => {
		let {container, slot} = createKeyedFixture()
		let loop = new lupos.ForBlock<number>(slot)
		loop.updateKey(item => item)
		loop.updateRenderFn(item => lupos.html`<div>${item}</div>` as unknown as lupos.CompiledTemplateResult)
		loop.updateData([1, 2, 3])
		loop.afterConnectCallback(0)
		await UpdateQueue.untilComplete()

		let first = container.firstChild
		let walk = vi.spyOn(lupos.SlotPosition.prototype, 'walkNodesFrom')
		try {
			loop.updateData([2, 3, 1])
			await UpdateQueue.untilComplete()
			expect(container.lastChild).toBe(first)
			loop.updateData([1, 2, 3])
			await UpdateQueue.untilComplete()
			expect(container.firstChild).toBe(first)
			expect(container.textContent).toBe('123')
			expect(walk).not.toHaveBeenCalled()
		}
		finally {
			walk.mockRestore()
			loop.beforeDisconnectCallback(0)
		}
	})

	it('restores a leaving row at its new position and ignores obsolete completions', async () => {
		let {container, slot} = createKeyedFixture()
		let first = Promise.withResolvers<boolean>()
		let second = Promise.withResolvers<boolean>()
		let enter = vi.spyOn(lupos.Transition.prototype, 'enter').mockResolvedValue(true)
		let leave = vi.spyOn(lupos.Transition.prototype, 'leave')
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise)

		/** Renders two roots per row to verify that the whole DOM range moves together. */
		let render = (items: KeyedItem[]) => lupos.html`<lu:for ${item} of ${items} key="id">
			<div :transition=${lupos.fade()}>${item.label}</div><span>${item.id}</span>
		</lu:for>`

		try {
			let a = {id: 1, label: 'one'}
			let b = {id: 2, label: 'two'}
			slot.update(render([a, b]))
			await UpdateQueue.untilComplete()
			let [one, id, two, other] = container.children

			slot.update(render([b]))
			await UpdateQueue.untilComplete()
			expect(leave).toHaveBeenCalledOnce()
			expect(container.contains(one)).toBe(true)

			slot.update(render([b, {id: 1, label: 'again'}]))
			await UpdateQueue.untilComplete()
			expect([...container.children]).toEqual([two, other, one, id])
			expect(container.children[2]).toBe(one)
			expect(one.textContent).toBe('again')
			expect(enter).toHaveBeenCalledTimes(3)

			slot.update(render([b]))
			await UpdateQueue.untilComplete()
			await settleLeave(first, false)
			expect(container.contains(one)).toBe(true)
			expect(leave).toHaveBeenCalledTimes(2)

			await settleLeave(second, true)
			expect([...container.children]).toEqual([two, other])

			slot.update(render([a, b]))
			await UpdateQueue.untilComplete()
			expect(container.firstElementChild).not.toBe(one)
		}
		finally {
			first.resolve(false)
			second.resolve(false)
			enter.mockRestore()
			leave.mockRestore()
		}
	})

	it('restores a compatible row when an empty list refills during its leave', async () => {
		let {container, slot} = createKeyedFixture()
		let wait = Promise.withResolvers<boolean>()
		let leave = vi.spyOn(lupos.Transition.prototype, 'leave').mockReturnValue(wait.promise)

		/** Renders the same row site across removals and replacements. */
		let render = (items: KeyedItem[]) => lupos.html`<lu:for ${items} key="id">${(item: KeyedItem) =>
			lupos.html`<div :transition.leave=${lupos.fade()}>${item.label}</div>`
		}</lu:for>`

		try {
			slot.update(render([{id: 1, label: 'old'}]))
			await UpdateQueue.untilComplete()
			let original = container.firstElementChild

			slot.update(render([]))
			await UpdateQueue.untilComplete()
			expect(leave).toHaveBeenCalledOnce()

			slot.update(render([{id: 1, label: 'new'}]))
			await UpdateQueue.untilComplete()
			await settleLeave(wait, false)

			expect(container.children).toHaveLength(1)
			expect(container.firstElementChild).toBe(original)
			expect(original?.textContent).toBe('new')
		}
		finally {
			wait.resolve(false)
			leave.mockRestore()
		}
	})

	it('leaves an incompatible template pending when its key returns', async () => {
		let {container, slot} = createKeyedFixture()
		let wait = Promise.withResolvers<boolean>()
		let leave = vi.spyOn(lupos.Transition.prototype, 'leave').mockReturnValue(wait.promise)

		/** Renders a different template for the same row key. */
		let render = (items: KeyedItem[]) => lupos.html`<lu:for ${items} key="id">${item =>
			item.label === 'old'
				? lupos.html`<div :transition.leave=${lupos.fade()}>old</div>`
				: lupos.html`<span>new</span>`
		}</lu:for>`

		try {
			slot.update(render([{id: 1, label: 'old'}]))
			await UpdateQueue.untilComplete()
			let old = container.querySelector('div')
			slot.update(render([]))
			await UpdateQueue.untilComplete()
			slot.update(render([{id: 1, label: 'new'}]))
			await UpdateQueue.untilComplete()
			expect(container.contains(old)).toBe(true)
			let current = container.querySelector('span')
			expect(current?.textContent).toBe('new')

			await settleLeave(wait, true)
			expect(container.contains(old)).toBe(false)
			expect(container.firstElementChild).toBe(current)
		}
		finally {
			wait.resolve(false)
			leave.mockRestore()
		}
	})

	it('inserts and removes keys without reusing a different item', async () => {
		let {container, slot} = createKeyedFixture()
		slot.update(renderKeyed([{id: 1, label: 'one'}]))
		await UpdateQueue.untilComplete()
		let previous = container.querySelector('div')

		slot.update(renderKeyed([{id: 2, label: 'two'}]))
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).not.toBe(previous)
		expect(container.contains(previous)).toBe(false)
		expect(container.textContent?.trim()).toBe('0: two')

		slot.update(renderKeyed([]))
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).toBeNull()
	})

	it('supports literal key attributes with renderer shorthand', async () => {
		let {container, slot} = createKeyedFixture()

		/** Exercise the static compiler path and shorthand renderer together. */
		let render = (items: KeyedItem[]) => lupos.html`<lu:for ${items} key="id">${item => lupos.html`<div>${item.label}</div>`}</lu:for>`

		slot.update(render([{id: 1, label: 'one'}]))
		await UpdateQueue.untilComplete()
		let node = container.querySelector('div')
		slot.update(render([{id: 1, label: 'updated'}]))
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).toBe(node)
		expect(node?.textContent).toBe('updated')
	})

	it('supports callback keys and dynamically changing the selector', async () => {
		let {container, slot} = createKeyedFixture()
		let selector = (item: KeyedItem) => item.id
		slot.update(renderKeyed([{id: 1, label: 'one'}], selector))
		await UpdateQueue.untilComplete()
		let node = container.querySelector('div')

		slot.update(renderKeyed([{id: 1, label: 'updated'}], item => item.id))
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).toBe(node)
		expect(node?.textContent).toBe('0: updated')

		slot.update(renderKeyed([{id: 1, label: 'updated'}], 'label'))
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).not.toBe(node)
	})

	it('snapshots previous keys when an item key mutates in place', async () => {
		let {container, slot} = createKeyedFixture()
		let item = {id: 1, label: 'one'}
		slot.update(renderKeyed([item]))
		await UpdateQueue.untilComplete()
		let node = container.querySelector('div')
		item.id = 2
		slot.update(renderKeyed([item]))
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).not.toBe(node)
	})

	it('tracks key-property changes even without a new iterable update', async () => {
		let {container, slot} = createKeyedFixture()
		let item = {id: 1, label: 'one'}
		slot.update(renderKeyed([item]))
		await UpdateQueue.untilComplete()
		let node = container.querySelector('div')
		item.id = 2
		trackSet(item, 'id')
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).not.toBe(node)
	})

	it('tracks inline key-extractor reads on observed items', async () => {
		let {container, slot} = createKeyedFixture()

		/** The compiler propagates item observation into the selector parameter. */
		let render = (items: Observed<KeyedItem[]>) => lupos.html`<lu:for ${item} of ${items} key=${item => item.id}><div>${item.label}</div></lu:for>`

		let item = {id: 1, label: 'one'}
		slot.update(render([item]))
		await UpdateQueue.untilComplete()
		let node = container.querySelector('div')
		item.id = 2
		trackSet(item, 'id')
		await UpdateQueue.untilComplete()
		expect(container.querySelector('div')).not.toBe(node)
	})

	it('recreates a keyed row when its template maker changes', async () => {
		let {container, slot} = createKeyedFixture()

		/** Stable keys do not make different template structures interchangeable. */
		let render = (items: KeyedItem[]) => lupos.html`<lu:for ${item} of ${items} key="id">
			${item.label === 'one' ? lupos.html`<div>${item.label}</div>` : lupos.html`<span>${item.label}</span>`}
		</lu:for>`

		slot.update(render([{id: 1, label: 'one'}]))
		await UpdateQueue.untilComplete()
		let node = container.querySelector('div')
		slot.update(render([{id: 1, label: 'two'}]))
		await UpdateQueue.untilComplete()
		expect(container.contains(node)).toBe(false)
		expect(container.querySelector('span')?.textContent).toBe('two')
	})
})

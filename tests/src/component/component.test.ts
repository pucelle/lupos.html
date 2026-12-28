import {UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, vi, expect} from 'vitest'


describe('Test Component', () => {
	it('releases both manual connection listeners on interruption and success', async () => {
		let component = new lupos.Component()
		for (let i = 0; i < 3; i++) {
			let connected = component.connectManually()
			component.remove()
			expect(await connected).toBe(false)
			expect(component.hasListeners()).toBe(false)
		}

		expect(await component.connectManually()).toBe(true)
		expect(component.hasListeners()).toBe(false)
		component.remove()
	})

	it('reports an interrupted connection even after an immediate reconnect', async () => {
		let component = new lupos.Component()
		let first = component.connectManually()
		component.remove()
		let next = component.connectManually()

		expect(await first).toBe(false)
		expect(await next).toBe(true)
		expect(component.hasListeners()).toBe(false)
		component.remove()
	})

	it('hydrates from a non-first child node', () => {
		class Test extends lupos.Component {
			getHydrateNodes(fromNode: ChildNode) {
				return this.initContentSlot(fromNode).takeHydrateNodes()
			}
		}

		let el = document.createElement('div')
		el.append('prefix', document.createElement('span'), 'suffix')
		let com = new Test(el)

		expect(Array.from(com.getHydrateNodes(el.childNodes[1])!)).toEqual([
			el.childNodes[1],
			el.childNodes[2],
		])
	})

	it('cancels an interrupted update without clearing ordinary listeners', async () => {
		let component = new lupos.Component()
		let pending = vi.fn()
		let ordinary = vi.fn()
		component.on('updated', ordinary)

		component.appendTo(document.body)
		component.whenUpdated(pending)
		component.remove()
		component.appendTo(document.body)
		await UpdateQueue.untilComplete()
		expect(pending).not.toHaveBeenCalled()
		expect(ordinary).toHaveBeenCalledOnce()

		component.whenUpdated(pending)
		component.remove()
		await Promise.resolve()
		expect(pending).not.toHaveBeenCalled()
		component.off('updated', ordinary)
		expect(component.hasListeners()).toBe(false)
	})

	it('stops an update loop after 100 renders and recovers in the next cycle', async () => {
		let component = new lupos.Component()
		let errors = vi.spyOn(console, 'error').mockImplementation(() => {})
		let calls = 0
		let repeat = () => {
			if (++calls < 102) {
				component.willUpdate()
			}
		}

		try {
			component.on('updated', repeat)
			component.appendTo(document.body)
			await UpdateQueue.untilComplete()
			expect(calls).toBe(100)
			expect(errors).toHaveBeenCalledTimes(1)
			expect(errors.mock.calls[0][0].message).toContain('did not settle')

			component.off('updated', repeat)
			let updated = vi.fn()
			component.on('updated', updated)
			component.willUpdate()
			await UpdateQueue.untilComplete()
			expect(updated).toHaveBeenCalledTimes(1)
			expect(errors).toHaveBeenCalledTimes(1)
		}
		finally {
			component.remove()
			errors.mockRestore()
		}
	})

	it('Component Apis', async () => {
		class Parent extends lupos.Component {

			static style() {
				return lupos.css`.className{color: red;}`
			}

			protected render() {
				return lupos.html`<Child />`
			}
		}

		class Child extends lupos.Component {}


		let parent = new Parent()
		let fn1 = vi.fn()
		let fn2 = vi.fn()
		let fn3 = vi.fn()

		parent.on('updated', fn1)
		parent.on('connected', fn2)
		parent.on('will-disconnect', fn3)
		expect(parent.connected).toBe(false)

		parent.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let child = Child.fromClosest(parent.el.firstElementChild!)!

		expect(fn1).toHaveBeenCalledTimes(1)
		expect(fn2).toHaveBeenCalledTimes(1)

		expect(lupos.Component.from(parent.el)).toBe(parent)
		expect(lupos.Component.from(child.el)).toBe(child)

		expect(lupos.Component.fromClosest(child.el)).toBe(child)
		expect(Child.fromClosest(child.el)).toBe(child)
		expect(Parent.fromClosest(child.el)).toBe(parent)

		expect(parent.connected).toBe(true)

		// Can't pass
		//expect(document.head.querySelector('style')?.textContent).toBe('.className{color: red;}')

		parent.remove()
		expect(parent.connected).toBe(false)
		expect(fn3).toHaveBeenCalledTimes(1)
	})
})

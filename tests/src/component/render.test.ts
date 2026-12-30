import {Observed, UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, expect} from 'vitest'


describe('Test render', () => {

	it('distinguishes retained component content from empty lists and text', async () => {
		class Child extends lupos.Component {}

		let rendered = lupos.render(lupos.html`<Child />`)
		expect(rendered.hasContentRendered()).toBe(false)
		expect(rendered.getAs(Child)).toBeNull()

		await rendered.connectManually()
		let child = rendered.getAs(Child)
		expect(child).toBeInstanceOf(Child)
		rendered.willUpdate()
		await UpdateQueue.untilComplete()
		rendered.remove()
		expect(rendered.getAs(Child)).toBe(child)

		rendered.renderer = []
		await rendered.connectManually()
		expect(rendered.hasContentRendered()).toBe(false)
		expect(rendered.getAs(Child)).toBeNull()

		rendered.renderer = lupos.html`<Child />`
		rendered.willUpdate()
		await UpdateQueue.untilComplete()
		expect(rendered.getAs(Child)).toBeInstanceOf(Child)

		rendered.renderer = 0
		rendered.willUpdate()
		await UpdateQueue.untilComplete()
		expect(rendered.hasContentRendered()).toBe(true)
		expect(rendered.getAs(Child)).toBeNull()
		rendered.remove()
	})

	it('Render Static', async () => {
		let rendered = lupos.render(lupos.html`<div>123</div>`)
		rendered.appendTo(document.body)

		await UpdateQueue.untilComplete()
		expect(rendered.el.innerHTML).toBe(`<div>123</div>`)
	})


	it('Render Dynamic', async () => {
		let o: Observed<{value: number}> = {value: 1}

		let rendered = lupos.render(() => {
			return lupos.html`<div>${o.value}</div>`
		})

		rendered.appendTo(document.body)
		await UpdateQueue.untilComplete()
		expect(rendered.el.innerHTML).toBe(`<div>1</div>`)

		o.value = 2
		await UpdateQueue.untilComplete()
		expect(rendered.el.innerHTML).toBe(`<div>2</div>`)
	})
})
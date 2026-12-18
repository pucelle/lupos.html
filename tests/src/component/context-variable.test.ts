import * as lupos from '../../../web/out'
import {describe, it, expect} from 'vitest'


describe('Test Context Variable', () => {
	it('finds the declaring component across a non-provider', () => {
		let parentEl = document.createElement('div')
		let childEl = document.createElement('div')
		let middle = document.createElement('div')
		parentEl.append(middle)
		middle.append(childEl)
		new lupos.Component(middle)

		let parent = new lupos.Component(parentEl) as lupos.Component & {prop: number}
		let child = new lupos.Component(childEl)
		parent.prop = 1
		lupos.Component.setContextVariable(parent, 'prop')

		expect(lupos.Component.getContextVariableDeclared(child, 'prop')).toBe(parent)
		expect(lupos.Component.getContextVariableDeclared(child, 'missing')).toBeUndefined()
	})

	it('reads updated values through a cached provider', () => {
		let parentEl = document.createElement('div')
		let childEl = document.createElement('div')
		parentEl.append(childEl)

		let parent = new lupos.Component(parentEl) as lupos.Component & {prop: number}
		let child = new lupos.Component(childEl)
		parent.prop = 1
		lupos.Component.setContextVariable(parent, 'prop')

		let provider = () => lupos.Component.getContextVariableDeclared(child, 'prop') as typeof parent
		expect(provider().prop).toBe(1)
		parent.prop = 2
		expect(provider()).toBe(parent)
		expect(provider().prop).toBe(2)
	})
})

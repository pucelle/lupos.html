import {type Props, UpdateQueue} from 'lupos'
import {Component, html, type PropsBinding} from 'lupos.html'
import {afterEach, describe, expect, it} from 'vitest'
import {hydrateCom} from '../hydration/utils'


/** Represents a component with both explicit inputs and inputs supplied through `:props`. */
class Badge extends Component {

	/** Caption supplied by the parent. */
	label = 'original'

	/** Explicit input on the same tag. */
	count = 0

	/** Render both fields so the test also checks component notifications. */
	override render() {
		return html`<span>${this.label}/${this.count}</span>`
	}
}


/** A replacement component with a different initial value. */
class Alternate extends Badge {
	override count = 9
}


/** Native input with a property shared by the bag and the template. */
class Form extends Component {

	/** Reactive properties for the input. */
	input: Props<HTMLInputElement> | null = {value: 'ignored', title: 'one', disabled: true}

	/** Keep the explicit value even when the bag changes. */
	override render() {
		return html`<input :props=${this.input} .value=${'explicit'} />`
	}
}


afterEach(() => {
	document.body.replaceChildren()
})


describe('HTML :props', () => {
	it('tracks native key changes and leaves omitted keys and null bags untouched', async () => {
		let view = new Form()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let input = view.el.querySelector('input')!
		expect(input.value).toBe('explicit')
		expect(input.title).toBe('one')
		expect(input.disabled).toBe(true)

		view.input!.title = 'two'
		delete view.input!.disabled
		view.input!.readOnly = true
		await UpdateQueue.untilComplete()
		expect(input.title).toBe('two')
		expect(input.disabled).toBe(true)
		expect(input.readOnly).toBe(true)

		view.input = null
		await UpdateQueue.untilComplete()
		expect(input.title).toBe('two')
		expect(input.readOnly).toBe(true)
		expect(input.value).toBe('explicit')
		view.remove()
	})

	it('updates component fields and reserves explicit inputs in either order', async () => {
		class Parent extends Component {
			readonly bag: Props<Badge> = {label: 'one', count: 20}

			override render() {
				return html`<Badge :props=${this.bag} .count=${7} /><Badge ..count=${8} :props=${this.bag} />`
			}
		}

		let view = new Parent()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let labels = () => Array.from(view.el.querySelectorAll('span'), span => span.textContent)
		expect(labels()).toEqual(['one/7', 'one/8'])

		view.bag.label = 'two'
		view.bag.count = 30
		await UpdateQueue.untilComplete()
		expect(labels()).toEqual(['two/7', 'two/8'])

		delete view.bag.label
		await UpdateQueue.untilComplete()
		expect(labels()).toEqual(['two/7', 'two/8'])
		view.remove()
	})

	it('disabling a guarded bag clears its ref and preserves the last writes', async () => {
		class Guard extends Component {
			data: {input: Props<HTMLInputElement>} | null = null
			binding: PropsBinding<HTMLInputElement> | null = null

			override render() {
				return html`<input ?:props=${this.data, this.data.input} :ref.binding=${this.binding} />`
			}
		}

		let view = new Guard()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let input = view.el.querySelector('input')!
		expect(view.binding).toBeNull()
		for (let title of ['one', 'two']) {
			input.title = title
			view.data = {input: {title: title + ' active'}}
			await UpdateQueue.untilComplete()
			expect(input.title).toBe(title + ' active')
			expect(view.binding).toBeTruthy()
			view.data = null
			await UpdateQueue.untilComplete()
			expect(input.title).toBe(title + ' active')
			expect(view.binding).toBeNull()
		}
		view.remove()
	})

	it('applies an unchanged bag to a new dynamic component', async () => {
		class Switcher extends Component {
			Type: typeof Badge = Badge
			bag = {label: 'shared', count: 22}
			count = 7

			override render() {
				return html`<${this.Type} :props=${this.bag} ..count=${this.count} />`
			}
		}

		let view = new Switcher()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let original = view.el.querySelector('span')
		expect(view.el.textContent).toBe('shared/7')
		view.Type = Alternate
		await UpdateQueue.untilComplete()
		expect(view.el.querySelector('span')).not.toBe(original)
		expect(view.el.textContent).toBe('shared/7')
		view.remove()
	})

	it('updates the hydrated input in place', async () => {
		let {com, compare} = await hydrateCom(Form, Form, el => document.body.append(el))
		compare()
		let input = com.el.querySelector('input')!
		com.input = {title: 'hydrated'}
		await UpdateQueue.untilComplete()
		expect(com.el.querySelector('input')).toBe(input)
		expect(input.title).toBe('hydrated')
		expect(input.value).toBe('explicit')
		com.remove()
	})
})

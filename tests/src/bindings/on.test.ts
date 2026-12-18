import {UpdateQueue} from 'lupos'
import {Component, Events, html, OnBinding} from 'lupos.html'
import {GestureEvents} from 'ff-kit'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {hydrateCom} from '../hydration/utils'


/** A cached template with transferred methods and a replaceable handler. */
class Buttons extends Component {

	/** Select the cached branch. */
	visible = true

	/** Select a new method without replacing the element. */
	alternate = false

	/** Event receivers and names recorded in call order. */
	calls: string[] = []

	/** First handler, shared across two event types. */
	first(event: Event) {
		this.calls.push('first-' + event.type)
	}

	/** Alternate click handler. */
	second(event: Event) {
		this.calls.push('second-' + event.type)
	}

	/** Keep the element alive across branch changes. */
	override render() {
		return html`<lu:if ${this.visible} cache>
			<button @click=${this.alternate ? this.second : this.first}
				@mousedown.prevent=${this.first} @mouseup.once=${this.first}></button>
		</lu:if>`
	}
}


afterEach(() => {
	vi.restoreAllMocks()
	document.body.replaceChildren()
})


describe('HTML event parts', () => {
	it('groups methods, preserves receiver and prevents duplicate handlers across cached reconnects', async () => {
		let com = new Buttons()
		let add = vi.spyOn(document, 'addEventListener')
		let remove = vi.spyOn(document, 'removeEventListener')
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let button = com.el.querySelector('button')!
		expect(add.mock.calls.filter(([name]) => name === 'click')).toHaveLength(1)

		button.click()
		let down = new MouseEvent('mousedown', {bubbles: true, cancelable: true})
		button.dispatchEvent(down)
		expect(down.defaultPrevented).toBe(true)
		button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
		button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
		expect(com.calls).toEqual(['first-click', 'first-mousedown', 'first-mouseup'])

		com.alternate = true
		await UpdateQueue.untilComplete()
		button.click()
		expect(com.calls.at(-1)).toBe('second-click')
		com.visible = false
		await UpdateQueue.untilComplete()
		expect(remove.mock.calls.filter(([name]) => name === 'click')).toHaveLength(1)
		button.click()
		expect(com.calls).toHaveLength(4)
		com.visible = true
		await UpdateQueue.untilComplete()
		expect(com.el.querySelector('button')).toBe(button)
		button.click()
		expect(com.calls).toHaveLength(5)
		com.remove()
	})

	it('hydrates without replacing the element or receiver', async () => {
		let {com, compare} = await hydrateCom(Buttons, Buttons, el => document.body.append(el))
		compare()
		com.el.querySelector('button')!.click()
		expect(com.calls).toEqual(['first-click'])
		com.remove()
	})

	it('updates a dynamic event name, capture and native opt-out while connected', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let context = {}
		let part = new OnBinding(button, context)
		let a = vi.fn()
		let b = vi.fn()
		part.update('click', a)
		part.afterConnectCallback(0)
		button.dispatchEvent(new Event('click'))
		expect(a).not.toHaveBeenCalled()
		part.update('click', b, {delegate: false})
		button.dispatchEvent(new Event('click'))
		expect(b.mock.contexts).toEqual([context])
		part.update('mouseup', b, {capture: true})
		button.click()
		button.dispatchEvent(new Event('mouseup'))
		part.beforeDisconnectCallback(0)
		button.dispatchEvent(new Event('mouseup'))
		expect(b).toHaveBeenCalledTimes(2)
	})

	it('keeps once consumed on equivalent updates and notices in-place option changes', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let part = new OnBinding(button, {})
		let fn = vi.fn()
		let options = {delegate: true, once: true}
		part.update('click', fn, options)
		part.afterConnectCallback(0)
		button.click()
		part.update('click', fn, {...options})
		button.click()
		expect(fn).toHaveBeenCalledOnce()
		options.delegate = false
		part.update('click', fn, options)
		button.dispatchEvent(new Event('click'))
		expect(fn).toHaveBeenCalledTimes(2)
		part.beforeDisconnectCallback(0)
	})

	it('groups direct and delegated events and releases both on disconnect', async () => {
		class Test extends Component {

			/** Switch callback without installing another native listener. */
			alternate = false

			/** Record the order of handler delivery. */
			log: string[] = []

			/** First click handler. */
			first() {
				this.log.push('first')
			}

			/** Replacement click handler. */
			second() {
				this.log.push('second')
			}

			/** Only the click and keyboard handlers opt out of delegation. */
			override render() {
				return html`<button
					@click.stop=${this.alternate ? this.second : this.first}
					@keydown.native=${e => this.log.push(e.key)}
					@mouseup=${() => this.log.push('up')}
				/>`
			}
		}

		let view = new Test()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let button = view.el.querySelector('button')!
		let ancestor = vi.fn()
		view.el.addEventListener('click', ancestor)
		button.click()
		button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}))
		button.dispatchEvent(new Event('mouseup'))
		expect(view.log).toEqual(['first', 'Enter'])
		expect(ancestor).not.toHaveBeenCalled()

		view.alternate = true
		await UpdateQueue.untilComplete()
		button.dispatchEvent(new Event('click'))
		button.dispatchEvent(new Event('mouseup', {bubbles: true}))
		expect(view.log).toEqual(['first', 'Enter', 'second', 'up'])

		await view.remove()
		button.click()
		button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))
		expect(view.log).toHaveLength(4)
	})

	it('routes stop to the DOM host even when the component declares click', async () => {
		class Control extends Component<{click: (id: number) => void}> {}
		class Test extends Component {

			/** Record native clicks separately from emitter payloads. */
			values: number[] = []

			/** Only the host event participates in DOM propagation. */
			override render() {
				return html`<Control @click.stop=${e => this.values.push(e.clientX)}
					@@click=${id => this.values.push(id)} />`
			}
		}

		let view = new Test()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let host = view.el.firstElementChild as HTMLElement
		let ancestor = vi.fn()
		view.el.addEventListener('click', ancestor)
		host.dispatchEvent(new MouseEvent('click', {bubbles: true, clientX: 42}))
		expect(ancestor).not.toHaveBeenCalled()
		expect(view.values).toEqual([42])
		view.remove()
	})

	it('switches dynamic stop on and off without retaining the native listener', () => {
		let parent = document.createElement('div')
		let button = document.createElement('button')
		parent.append(button)
		document.body.append(parent)
		let ancestor = vi.fn()
		let handler = vi.fn()
		let part = new OnBinding(button, {})
		parent.addEventListener('click', ancestor)
		part.update('click', handler, {delegate: true}, ['stop'])
		part.afterConnectCallback(0)
		button.click()
		expect(ancestor).not.toHaveBeenCalled()
		expect(handler).toHaveBeenCalledOnce()

		part.update('click', handler, {delegate: true})
		button.dispatchEvent(new Event('click'))
		expect(handler).toHaveBeenCalledOnce()
		button.click()
		expect(ancestor).toHaveBeenCalledOnce()
		expect(handler).toHaveBeenCalledTimes(2)
		part.beforeDisconnectCallback(0)
	})

	it('compiles :on with a per-registration opt-out', async () => {
		class Test extends Component {
			/** Count non-bubbling deliveries. */
			count = 0

			/** Handle a native click. */
			click() {
				this.count++
			}

			/** Exercise the dynamic binding compiler. */
			override render() {
				return html`<button :on=${'click', this.click, {delegate: false}}></button>`
			}
		}

		let com = new Test()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		com.el.querySelector('button')!.dispatchEvent(new Event('click'))
		expect(com.count).toBe(1)
		com.remove()
	})

	it('toggles a built-in ?:on alongside a static handler', async () => {
		class Test extends Component {

			/** Conditional registration and recorded events. */
			active = false
			keys: string[] = []
			clicks = 0

			/** Both registrations belong to the same button. */
			override render() {
				return html`<button
					@click=${() => this.clicks++}
					?:on=${this.active, 'keydown', e => this.keys.push(e.key)}
				></button>`
			}
		}

		let com = new Test()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let button = com.el.querySelector('button')!

		/** Wait for each registration change before dispatch. */
		async function dispatch(active: boolean) {
			com.active = active
			await UpdateQueue.untilComplete()
			button.click()
			button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
		}

		await dispatch(false)
		await dispatch(true)
		await dispatch(false)
		await dispatch(true)
		expect(com.keys).toEqual(['Enter', 'Enter'])
		expect(com.clicks).toBe(4)
		com.remove()
	})

	it('binds static and conditional gestures and resets once after reconnect', async () => {
		class Test extends Component {

			/** Dynamic registration remains independent of the static tap. */
			active = true
			calls: string[] = []

			/** Static and dynamic gesture names both infer all arguments. */
			override render() {
				return html`<button
					@tap.once=${event => this.calls.push(event.type)}
					?:on=${this.active, 'slide', (event, direction, start) => {
						this.calls.push(event.type + direction + start.x)
					}, {minimumSlideDistance: 20}}
				/>`
			}
		}

		let view = new Test()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let button = view.el.querySelector('button')!

		/** Start and release on the same receiver. */
		function gesture(distance: number) {
			for (let type of ['touchstart', 'touchend']) {
				let event = new Event(type, {bubbles: true})
				let clientX = type === 'touchstart' ? 0 : distance
				Object.assign(event, {changedTouches: [{identifier: 1, clientX, clientY: 0}]})
				button.dispatchEvent(event)
			}
		}

		gesture(0)
		gesture(0)
		gesture(25)
		expect(view.calls).toEqual(['touchend', 'touchendright0'])
		view.active = false
		await UpdateQueue.untilComplete()
		gesture(25)
		expect(view.calls).toHaveLength(2)
		await view.remove()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		gesture(0)
		expect(view.calls).toEqual(['touchend', 'touchendright0', 'touchend'])
		view.remove()
	})

	it('retains gesture events and removes capture registrations exactly once', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let capture = vi.fn()
		let tap = vi.fn()
		let scope = {}
		let add = vi.spyOn(GestureEvents, 'on')
		let remove = vi.spyOn(GestureEvents, 'off')
		let part = new Events(button, scope, ['click', capture, ['capture'], 'tap', tap])
		part.afterConnectCallback()
		part.afterConnectCallback()
		button.click()
		part.beforeDisconnectCallback()
		part.beforeDisconnectCallback()
		button.click()
		expect(capture.mock.contexts).toEqual([scope])
		expect(add).toHaveBeenCalledWith(button, 'tap', tap, scope, undefined)
		expect(remove).toHaveBeenCalledWith(button, 'tap', tap, scope)
	})

	it('moves the DOM event part to a replacement dynamic component', async () => {
		class First extends Component {}
		class Second extends Component {}
		class Test extends Component {

			/** Dynamic component constructor. */
			Child = First

			/** Count deliveries across replacements. */
			count = 0

			/** Increment the original parent receiver. */
			click() {
				this.count++
			}

			/** DOM events belong to the current component host. */
			override render() {
				return html`<${this.Child} @click=${this.click} />`
			}
		}

		let com = new Test()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let first = com.el.firstElementChild as HTMLElement
		first.click()
		com.Child = Second
		await UpdateQueue.untilComplete()
		let second = com.el.firstElementChild as HTMLElement
		expect(second).not.toBe(first)
		second.click()
		expect(com.count).toBe(2)
		com.remove()
	})
})

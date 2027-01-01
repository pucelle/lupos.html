import {DOMEvents, DOMModifiableEvents, EventModifiers, PartDelegator, UpdateQueue} from 'lupos'
import {Component, EventBinding, Events, html, OnBinding} from 'lupos.html'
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
		let direct = vi.spyOn(DOMEvents, 'on')
		let modified = vi.spyOn(DOMModifiableEvents, 'on')
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let button = com.el.querySelector('button')!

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

		for (let i = 0; i < 3; i++) {
			com.visible = false
			await UpdateQueue.untilComplete()
			button.click()
			expect(com.calls).toHaveLength(4 + i * 2)

			com.visible = true
			await UpdateQueue.untilComplete()
			expect(com.el.querySelector('button')).toBe(button)
			button.click()
			button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
			button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
			button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
			expect(com.calls.slice(4 + i * 2)).toEqual(['second-click', 'first-mousedown'])
		}

		com.remove()
		expect(direct.mock.calls.filter(([el, name]) => el === button && name === 'click')).toHaveLength(1)
		expect(modified.mock.calls.filter(([el, name]) => el === button && name === 'mousedown')).toHaveLength(1)
		expect(modified.mock.calls.filter(([el, name]) => el === button && name === 'mouseup')).toHaveLength(1)
	})

	it('keeps grouped replacements independent and preserves once after an update', async () => {

		/** Represents a group whose callbacks can change without reinstalling the listeners. */
		class Group extends Buttons {

			/** Renders two handlers that change together on the same element. */
			override render() {
				return html`<button @click=${this.alternate ? this.second : this.first}
					@mouseup.once=${this.alternate ? this.first : this.second}></button>`
			}
		}

		let view = new Group()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let button = view.el.querySelector('button')!

		button.click()
		view.alternate = true
		await UpdateQueue.untilComplete()
		button.click()
		button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))

		view.alternate = false
		await UpdateQueue.untilComplete()
		button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
		expect(view.calls).toEqual(['first-click', 'second-click', 'first-mouseup'])
		view.remove()
	})

	it('forwards every argument with the original receiver across empty callbacks', () => {
		let context = {}
		let binding = new EventBinding(context)
		let listener = vi.fn()

		binding.handle(1, 2)
		binding.handler = listener
		binding.handle(3, 4)
		binding.handler = null
		binding.handle(5, 6)

		expect(listener.mock.calls).toEqual([[3, 4]])
		expect(listener.mock.contexts).toEqual([context])
	})

	it('installs native and delegated listeners only once across disconnects', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let scope = {}
		let handler = vi.fn()
		let off = vi.spyOn(DOMEvents, 'offNative')
		let individual = vi.spyOn(DOMEvents, 'off')
		let part = new Events(button, scope, [
			'click', handler,
			'mousedown', handler, ['prevent'],
			'keydown', handler, ['native'],
		])

		for (let i = 0; i < 3; i++) {
			part.afterConnectCallback()
			part.afterConnectCallback()
			button.click()
			button.dispatchEvent(new Event('mousedown', {bubbles: true}))
			button.dispatchEvent(new Event('keydown'))
			part.beforeDisconnectCallback()
			part.beforeDisconnectCallback()

			// Repeated lifecycle callbacks alone do not remove a listener.
			button.click()
			button.dispatchEvent(new Event('mousedown', {bubbles: true}))
			button.dispatchEvent(new Event('keydown'))
			expect(handler).toHaveBeenCalledTimes((i + 1) * 6)
			expect(individual).not.toHaveBeenCalled()
			expect(off).not.toHaveBeenCalled()
		}
	})

	it('shares static filters while delegated and native once listeners stay consumed', () => {
		let names = EventModifiers.prepareStatic('left', 'once')
		let direct = EventModifiers.prepareStatic('right', 'native', 'once')
		let buttons = [document.createElement('button'), document.createElement('button')]
		let handler = vi.fn()
		let parts = buttons.map(button => new Events(button, button, [
			'click', handler, names,
			'click', handler, direct,
		]))

		document.body.append(...buttons)
		for (let i = 0; i < 2; i++) {
			for (let part of parts) {
				part.afterConnectCallback()
			}
			for (let button of buttons) {
				for (let value of [1, 0, 0, 2, 2]) {
					button.dispatchEvent(new MouseEvent('click', {button: value, bubbles: true}))
				}
			}
			expect(handler.mock.contexts).toEqual([buttons[0], buttons[0], buttons[1], buttons[1]])

			for (let part of parts) {
				part.beforeDisconnectCallback()
			}
		}
	})

	it('keeps a once listener independent from an ordinary use of the same method', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let handler = vi.fn()
		let scope = {}
		let part = new Events(button, scope, [
			'click', handler,
			'click', handler, ['once'],
		])

		part.afterConnectCallback()
		part.beforeDisconnectCallback()
		button.click()
		expect(handler.mock.contexts).toEqual([scope, scope])

		for (let i = 0; i < 3; i++) {
			part.afterConnectCallback()
			button.click()
			button.click()
			expect(handler).toHaveBeenCalledTimes(2 + (i + 1) * 2)
			part.beforeDisconnectCallback()
		}
	})

	it('keeps independent handlers in their original order across reconnects on a shared target', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let external = vi.fn()
		let own = vi.fn()
		let part = new Events(button, {}, ['click', own])
		part.afterConnectCallback()
		DOMEvents.on(button, 'click', external)
		part.beforeDisconnectCallback()
		button.click()
		expect(own).toHaveBeenCalledOnce()
		part.afterConnectCallback()
		button.click()
		expect(own).toHaveBeenCalledTimes(2)
		expect(external).toHaveBeenCalledTimes(2)
		expect(own.mock.invocationCallOrder[1]).toBeLessThan(external.mock.invocationCallOrder[1])
		part.beforeDisconnectCallback()
		DOMEvents.off(button, 'click', external)
	})

	it('chooses the backend again when reconnecting outside the original document', () => {
		let button = document.createElement('button')
		let handler = vi.fn()
		let part = new Events(button, {}, ['click', handler])
		document.body.append(button)
		part.afterConnectCallback()
		part.beforeDisconnectCallback()

		button.remove()
		part.afterConnectCallback()
		button.dispatchEvent(new Event('click'))
		part.beforeDisconnectCallback()
		button.dispatchEvent(new Event('click'))
		expect(handler).toHaveBeenCalledTimes(2)

		let other = document.implementation.createHTMLDocument()
		other.body.append(button)
		part.afterConnectCallback()
		button.dispatchEvent(new Event('click'))
		button.click()
		expect(handler).toHaveBeenCalledTimes(3)
		part.beforeDisconnectCallback()
	})

	it('consumes native once only once across moves without changing the source array', () => {
		let button = document.createElement('button')
		let method = vi.fn()
		let entries = ['click', method, ['native', 'once']] as ConstructorParameters<typeof Events>[2]
		let part = new Events(button, button, entries)

		for (let i = 0; i < 3; i++) {
			document.body.append(button)
			part.afterConnectCallback()
			button.click()
			button.click()
			part.beforeDisconnectCallback()
			button.remove()
			button.click()
		}

		expect(method).toHaveBeenCalledOnce()
		expect(entries[1]).toBe(method)
	})

	it('preserves duplicate methods and unrelated native listeners across document and shadow moves', () => {
		let button = document.createElement('button')
		let scope = {}
		let method = vi.fn()
		let part = new Events(button, scope, [
			'click', method,
			'keydown', method, ['native'],
			'click', method, ['prevent'],
		])

		document.body.append(button)
		part.afterConnectCallback()
		DOMEvents.on(button, 'click', method, scope, {delegate: false})
		part.beforeDisconnectCallback()

		let other = document.implementation.createHTMLDocument()
		other.body.append(button)
		part.afterConnectCallback()
		button.click()
		expect(method).toHaveBeenCalledTimes(3)
		part.beforeDisconnectCallback()
		DOMEvents.offNative(button, 'click', method, scope, false)

		let host = document.createElement('div')
		document.body.append(host)
		host.attachShadow({mode: 'open'}).append(button)
		part.afterConnectCallback()
		button.dispatchEvent(new MouseEvent('click'))
		expect(method).toHaveBeenCalledTimes(5)
		part.beforeDisconnectCallback()
		button.dispatchEvent(new MouseEvent('click'))
		expect(method).toHaveBeenCalledTimes(7)

		document.body.append(button)
		part.afterConnectCallback()
		button.click()
		expect(method).toHaveBeenCalledTimes(9)
		part.beforeDisconnectCallback()
	})

	it('retains pending once handlers across adoption and consumption across shadow moves', () => {
		let button = document.createElement('button')
		let shadow = document.body.appendChild(document.createElement('div')).attachShadow({mode: 'open'})
		let other = document.implementation.createHTMLDocument()
		let handler = vi.fn()
		let part = new Events(button, {}, ['click', handler, ['once']])
		document.body.append(button)
		part.afterConnectCallback()

		for (let root of [other.body, shadow, document.body]) {
			part.beforeDisconnectCallback()
			root.append(button)
			part.afterConnectCallback()
			button.click()
			expect(handler).toHaveBeenCalledOnce()
		}
	})

	it('keeps native order and cancels unfinished taps without reinstalling the gesture', () => {
		let button = document.createElement('button')
		let order: string[] = []
		let tap = vi.fn()
		let slide = new PartDelegator(() => new OnBinding(button, {}))
		slide.update(true, 'slide', vi.fn())
		let part = new Events(button, {}, ['mousemove', () => order.push('template'), 'tap', tap])
		document.body.append(button)
		part.afterConnectCallback()
		button.addEventListener('mousemove', () => order.push('external'))

		/** Start and release the same contact across a physical move. */
		function touch(type: string) {
			let event = new Event(type, {bubbles: true})
			Object.assign(event, {changedTouches: [{identifier: 1, clientX: 0, clientY: 0}]})
			button.dispatchEvent(event)
		}

		touch('touchstart')
		part.beforeDisconnectCallback()
		button.remove()
		button.dispatchEvent(new MouseEvent('mousemove'))
		document.body.append(button)
		part.afterConnectCallback()
		touch('touchend')
		expect(tap).not.toHaveBeenCalled()

		// Disabling a sibling gesture does not detach the element.
		slide.afterConnectCallback(0)
		touch('touchstart')
		slide.update(false)
		touch('touchend')
		expect(tap).toHaveBeenCalledOnce()
		button.dispatchEvent(new MouseEvent('mousemove'))
		expect(order).toEqual(['template', 'external', 'template', 'external'])
	})

	it('drops explicitly disabled dynamic listeners even when the element is cached', () => {
		let button = document.createElement('button')
		let handler = vi.fn()
		let make = vi.fn(() => new OnBinding(button, {}))
		let part = new PartDelegator(make)
		part.update(true, 'mousemove', handler)
		document.body.append(button)
		part.afterConnectCallback(0)
		part.beforeDisconnectCallback(0)
		button.remove()
		part.update(false)
		button.dispatchEvent(new MouseEvent('mousemove'))
		expect(handler).not.toHaveBeenCalled()

		document.body.append(button)
		part.afterConnectCallback(0)
		part.update(true, 'mousemove', handler)
		expect(make).toHaveBeenCalledTimes(2)
		button.dispatchEvent(new MouseEvent('mousemove'))
		expect(handler).toHaveBeenCalledOnce()
	})

	it('rearms a consumed once listener only after an explicit disable', () => {
		let button = document.createElement('button')
		let first = vi.fn()
		let next = vi.fn()
		let part = new PartDelegator(() => new OnBinding(button, {}))
		document.body.append(button)
		part.afterConnectCallback(0)
		part.update(true, 'click', first, {once: true})
		button.click()
		part.beforeDisconnectCallback(0)
		part.update(true, 'click', next, {once: true})
		part.afterConnectCallback(0)
		button.click()
		expect(first).toHaveBeenCalledOnce()
		expect(next).not.toHaveBeenCalled()

		part.update(false)
		part.update(true, 'click', next, {once: true})
		button.click()
		button.click()
		expect(next).toHaveBeenCalledOnce()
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
		expect(b).toHaveBeenCalledTimes(3)
	})

	it('reconnects with only the latest dynamic binding after a detached update', () => {
		let button = document.createElement('button')
		document.body.append(button)
		let part = new OnBinding(button, {})
		let old = vi.fn()
		let current = vi.fn()
		part.update('click', old)
		part.afterConnectCallback(0)
		part.beforeDisconnectCallback(0)
		button.remove()
		part.update('mouseup', current, undefined, ['prevent'])
		document.body.append(button)
		part.afterConnectCallback(0)
		part.afterConnectCallback(0)
		button.click()
		let event = new MouseEvent('mouseup', {bubbles: true, cancelable: true})
		button.dispatchEvent(event)
		expect(event.defaultPrevented).toBe(true)
		expect(old).not.toHaveBeenCalled()
		expect(current).toHaveBeenCalledOnce()
		part.beforeDisconnectCallback(0)
	})

	it('keeps a filtered once option pending across a cache move until the first match', () => {
		let parent = document.createElement('div')
		let child = document.createElement('button')
		parent.append(child)
		document.body.append(parent)
		let part = new OnBinding(parent, {})
		let handler = vi.fn()
		part.update('click', handler, {once: true}, ['self'])
		part.afterConnectCallback(0)
		child.click()
		expect(handler).not.toHaveBeenCalled()

		part.beforeDisconnectCallback(0)
		parent.remove()
		document.body.append(parent)
		part.afterConnectCallback(0)
		parent.click()
		parent.click()
		expect(handler).toHaveBeenCalledOnce()
		part.dispose()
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
		part.beforeDisconnectCallback(0)
		part.afterConnectCallback(0)
		part.update('click', fn, {...options})
		button.click()
		expect(fn).toHaveBeenCalledOnce()
		options.delegate = false
		part.update('click', fn, options)
		button.dispatchEvent(new Event('click'))
		expect(fn).toHaveBeenCalledTimes(2)
		part.beforeDisconnectCallback(0)
	})

	it('keeps native callbacks available for explicit dispatch after removal', async () => {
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
		expect(view.log.slice(4)).toEqual(['second', 'Escape'])
	})

	it('consumes direct and replaceable component listeners once per registration', async () => {

		/** Represents a control that fires component events independently of its DOM host. */
		class Control extends Component<{
			save: (value: number) => void
			confirm: (value: number) => void
		}> {}

		/** Represents a component that tests both event prefixes and callback replacement. */
		class Test extends Component {

			/** The values received in event order. */
			values: number[] = []

			/** Whether to replace the confirmation callback before its first invocation. */
			alternate = false

			/** Records the value on the original receiver of the method. */
			record(value: number) {
				this.values.push(value)
			}

			/** Records the negated value to distinguish calls to the replacement handler. */
			replace(value: number) {
				this.values.push(-value)
			}

			override render() {
				return html`<Control @save.once=${this.record}
					@@confirm.once=${this.alternate ? this.replace : this.record} />`
			}
		}

		let view = new Test()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let child = Control.from(view.el.firstElementChild!)!
		view.alternate = true
		await UpdateQueue.untilComplete()
		child.fire('save', 1)
		child.fire('save', 2)
		child.fire('confirm', 3)
		view.alternate = false
		await UpdateQueue.untilComplete()
		child.fire('confirm', 4)
		expect(view.values).toEqual([1, -3])
		view.remove()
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

	it('retains consumed gestures and releases disabled conditional gestures', async () => {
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
		expect(view.calls).toEqual(['touchend', 'touchendright0'])
		view.remove()
	})

	it('keeps gesture and capture registrations installed across disconnection', () => {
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
		expect(capture.mock.contexts).toEqual([scope, scope])
		expect(add).toHaveBeenCalledWith(button, 'tap', tap, scope, undefined)
		expect(remove).not.toHaveBeenCalled()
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

import {UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, expect} from 'vitest'


describe('Projected content', () => {

	it('places caller content in the default slot', async () => {
		class Parent extends lupos.Component {
			protected render() {
				return lupos.html`<Child><div>Slot Content</div></Child>`
			}
		}

		class Child extends lupos.Component {

			protected render() {
				return lupos.html`<slot />`
			}
		}

		let parent = new Parent()
		parent.appendTo(document.body)
		await UpdateQueue.untilComplete()
		expect(parent.el.querySelector('slot')?.textContent).toBe('Slot Content')
	})

	it('connects projected templates after forwarding, including on reconnect', async () => {
		let events: string[] = []

		class Parent extends lupos.Component {
			protected render() {
				return lupos.html`<Forward>${lupos.html`<Child />`}</Forward>`
			}
		}

		class Forward extends lupos.Component {
			protected render() {
				return lupos.html`<Receiver><slot /></Receiver>`
			}
		}

		class Receiver extends lupos.Component {
			protected render() {
				return lupos.html`<section><slot /></section>`
			}
		}

		class Child extends lupos.Component {
			protected onConnected() {
				events.push(this.el.closest('section')?.localName ?? 'missing')
			}

			protected onWillDisconnect() {
				events.push('disconnect')
			}
		}

		let parent = new Parent()
		parent.appendTo(document.body)
		await UpdateQueue.untilComplete()
		expect(events).toEqual(['section'])

		await parent.remove()
		parent.appendTo(document.body)
		await UpdateQueue.untilComplete()
		expect(events).toEqual(['section', 'disconnect', 'section'])
		await parent.remove()
	})

	it('releases projected references when the caller removes a cached receiver', async () => {
		class Parent extends lupos.Component {
			show = true
			ref: HTMLElement | null = null

			protected render() {
				return lupos.html`<lu:cache>${this.show ? this.renderReceiver() : null}</lu:cache>`
			}

			private renderReceiver() {
				return lupos.html`<Receiver><span :ref=${this.ref} /></Receiver>`
			}
		}

		class Receiver extends lupos.Component {
			protected render() {
				return lupos.html`<section><slot /></section>`
			}
		}

		let parent = new Parent()
		parent.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let span = parent.ref
		expect(span?.closest('section')).toBeTruthy()

		parent.show = false
		await UpdateQueue.untilComplete()
		expect(parent.ref).toBeNull()

		parent.show = true
		await UpdateQueue.untilComplete()
		expect(parent.ref).toBe(span)
		await parent.remove()
	})

	it('skips children if the receiver disconnects before its first render', async () => {
		let connections = 0

		class Parent extends lupos.Component {
			protected render() {
				return lupos.html`<Receiver><Child /></Receiver>`
			}
		}

		class Receiver extends lupos.Component {
			protected render() {
				return lupos.html`<slot />`
			}
		}

		class Child extends lupos.Component {
			protected onConnected() {
				connections++
			}
		}

		let parent = new Parent()
		parent.appendTo(document.body)
		parent.update()
		await parent.remove()
		await UpdateQueue.untilComplete()
		expect(connections).toBe(0)
	})

	it('reconnects existing children when switching between a slot and a direct host', async () => {
		let parents: string[] = []

		class Parent extends lupos.Component {
			Receiver: typeof Slotted | typeof Direct = Slotted

			protected render() {
				return lupos.html`<${this.Receiver}><Child /></>`
			}
		}

		class Slotted extends lupos.Component {
			protected render() {
				return lupos.html`<section><slot /></section>`
			}
		}

		class Direct extends lupos.Component {}

		class Child extends lupos.Component {
			protected onConnected() {
				parents.push(this.el.parentElement!.localName)
			}
		}

		let parent = new Parent()
		parent.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let child = parent.el.querySelector('slot')!.firstElementChild

		parent.Receiver = Direct
		await UpdateQueue.untilComplete()
		expect(parent.el.firstElementChild!.firstElementChild).toBe(child)

		parent.Receiver = Slotted
		await UpdateQueue.untilComplete()
		expect(parents).toEqual(['slot', 'div', 'slot'])
		expect(parent.el.querySelector('slot')!.firstElementChild).toBe(child)
		await parent.remove()
	})
})
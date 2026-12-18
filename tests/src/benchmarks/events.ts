import {Component, html} from 'lupos.html'
import {UpdateQueue} from 'lupos'


/** Each mounted view contains 200 compiled buttons and 600 registrations. */
class Buttons extends Component {

	/** A simple non-reactive count lets the runner verify delivery. */
	calls = 0

	/** Shared unbound method on the component prototype. */
	handle(e: Event) {
		if (e.currentTarget !== e.target) {
			throw new Error('Unexpected receiver')
		}
		this.calls++
	}

	/** Reuse one compiled template for every button. */
	override render() {
		return Array.from({length: 200}, () => html`
			<button @click=${this.handle} @mousedown=${this.handle} @mouseup=${this.handle}></button>
		`)
	}
}


/** Include insertion, template update and binding in mount time. */
export async function mount() {
	let com = new Buttons()
	com.appendTo(document.body)
	await UpdateQueue.untilComplete()
	return com
}


/** Median time per operation across the measured batches. */
function median(times: number[]) {
	return times.sort((a, b) => a - b)[Math.floor(times.length / 2)]
}


/** Force collection in the isolated benchmark browser before sampling retained JS heap. */
async function heap() {
	let browser = window as any
	await UpdateQueue.untilComplete()
	await new Promise(resolve => setTimeout(resolve, 0))
	browser.gc()
	await new Promise(resolve => setTimeout(resolve, 0))
	browser.gc()
	return (performance as any).memory.usedJSHeapSize as number
}


/** Measure connection, actual bubbling dispatch, cleanup and retained JS heap per view. */
export async function benchmark() {
	let mounts: number[] = []
	let dispatches: number[] = []
	let removes: number[] = []
	for (let round = 0; round < 23; round++) {
		let start = performance.now()
		let com = await mount()
		let mounted = performance.now() - start
		let buttons = Array.from(com.el.querySelectorAll('button'))
		let events = ['click', 'mousedown', 'mouseup'].map(type => new MouseEvent(type, {bubbles: true}))

		let before = performance.now()
		for (let i = 0; i < 10; i++) {
			for (let button of buttons) {
				for (let event of events) {
					button.dispatchEvent(event)
				}
			}
		}
		let elapsed = performance.now() - before
		if (com.calls !== 6000) {
			throw new Error('Unexpected handler count ' + com.calls)
		}
		let end = performance.now()
		com.remove()
		let removed = performance.now() - end
		if (round >= 8) {
			mounts.push(mounted)
			dispatches.push(elapsed * 1000 / 6000)
			removes.push(removed)
		}
	}

	let retained = []
	for (let round = 0; round < 3; round++) {
		let views = []
		let baseline = await heap()
		for (let i = 0; i < 30; i++) {
			views.push(await mount())
		}
		if (document.querySelectorAll('button').length !== views.length * 200) {
			throw new Error('Unexpected number of live views')
		}
		retained.push((await heap() - baseline) / views.length)
		for (let view of views) {
			view.remove()
		}
	}

	return {
		mountMs: median(mounts),
		dispatchUs: median(dispatches),
		removeMs: median(removes),
		retainedJSBytes: Math.round(median(retained)),
		heapSamples: retained.map(bytes => Math.round(bytes)).join(', '),
	}
}

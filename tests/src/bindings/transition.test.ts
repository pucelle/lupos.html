import {DOMEvents, PerFrameTransitionOptions, UpdateQueue} from 'lupos'
import * as lupos from '../../../web/out'
import {describe, it, expect, vi} from 'vitest'


describe('Test :transition', () => {

	// Jest env has no web animation API.
	const perFrameFade = lupos.Transition.define(function(el: HTMLElement, options: PerFrameTransitionOptions = {}) {
		return {
			...options,
			perFrame: (progress: number) => {
				el.style.opacity = progress + ''
			},
		}
	})


	// Enter transition from 0 to 1
	async function expectPlayingEnterTransition(div: HTMLElement) {
		expect(Number(div.style.opacity)).toBe(0)

		await sleep(100)
		expect(Number(div.style.opacity)).toBeGreaterThan(0)
		expect(Number(div.style.opacity)).toBeLessThan(1)

		await sleep(200)
		expect(Number(div.style.opacity)).toBe(1)
	}


	// Leave transition from 1 to 0
	async function expectPlayingLeaveTransition(div: HTMLElement) {
		expect(Number(div.style.opacity)).toBe(1)

		await sleep(100)
		expect(Number(div.style.opacity)).toBeGreaterThan(0)
		expect(Number(div.style.opacity)).toBeLessThan(1)

		await sleep(200)
		expect(Number(div.style.opacity)).toBe(0)
	}


	async function expectNotPlayingTransition(div: HTMLElement) {
		expect(div.style.opacity).toBe('')
		await sleep(100)
		expect(div.style.opacity).toBe('')
	}


	it('allows focus and keyboard input during enter and makes the subtree inert only during leave', async () => {
		let host = document.createElement('div')
		let button = document.createElement('button')
		host.append(button)
		document.body.append(host)

		let transition = new lupos.Transition(host)
		let effect = lupos.Transition.define(() => ({duration: 1000, perFrame: () => {}}))
		let handler = vi.fn()
		let keydown = vi.fn()
		button.addEventListener('click', handler)
		DOMEvents.on(button, 'keydown', keydown)

		try {
			for (let phase of ['enter', 'leave'] as const) {
				let started = Promise.withResolvers<void>()
				host.addEventListener(`transition-${phase}-started`, () => started.resolve(), {once: true})
				let playing = transition[phase](effect())
				expect(host.hasAttribute('inert')).toBe(phase === 'leave')
				await started.promise

				if (phase === 'enter') {
					expect(host.style.pointerEvents).toBe('none')
					button.focus()
					expect(document.activeElement).toBe(button)
					button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))
					expect(keydown).toHaveBeenCalledOnce()
				}
				else {
					expect(host.hasAttribute('inert')).toBe(true)
				}

				button.click()
				await transition.finish()
				expect(await playing).toBe(true)
				expect(host.hasAttribute('inert')).toBe(false)
				expect(host.style.pointerEvents).toBe('')
			}

			expect(handler).toHaveBeenCalledTimes(2)
		}
		finally {
			DOMEvents.off(button, 'keydown', keydown)
			transition.cancel()
			host.remove()
		}
	})

	it('tracks overlapping enters separately from a leave and restores the inline style', async () => {
		let el = document.createElement('button')
		el.style.setProperty('pointer-events', 'auto', 'important')
		let first = new lupos.Transition(el)
		let second = new lupos.Transition(el)
		let third = new lupos.Transition(el)
		let plays = [first.enter(lupos.fade()), second.enter(lupos.fade()), third.leave(lupos.fade())]
		third.cancel()
		first.cancel()
		expect(el.hasAttribute('inert')).toBe(false)
		expect(el.style.pointerEvents).toBe('none')
		second.cancel()
		expect(el.style.pointerEvents).toBe('auto')
		expect(el.style.getPropertyPriority('pointer-events')).toBe('important')
		expect(await Promise.all(plays)).toEqual([false, false, false])
	})

	it('releases inert only after the last leave, including cancellation and failed preparation', async () => {
		let el = document.createElement('button')
		let first = new lupos.Transition(el)
		let second = new lupos.Transition(el)
		let plays = [first.leave(lupos.fade()), second.leave(lupos.fade())]
		first.cancel()
		expect(el.hasAttribute('inert')).toBe(true)
		second.cancel()
		expect(el.hasAttribute('inert')).toBe(false)
		expect(await Promise.all(plays)).toEqual([false, false])

		let failed = lupos.Transition.define(async () => {
			throw new Error('failed preparation')
		})
		await expect(first.leave(failed())).rejects.toThrow('failed preparation')
		expect(el.hasAttribute('inert')).toBe(false)
	})

	it('preserves an existing inert attribute when a transition is cancelled', async () => {
		let el = document.createElement('div')
		el.setAttribute('inert', 'inert')
		let transition = new lupos.Transition(el)
		let playing = transition.leave(lupos.fade())
		expect(transition.running).toBe(true)
		transition.cancel()
		expect(await playing).toBe(false)
		expect(el.getAttribute('inert')).toBe('inert')
	})

	it('restores SVG interactivity after overlapping transitions', async () => {
		let el = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
		el.style.setProperty('interactivity', 'auto', 'important')
		let first = new lupos.Transition(el)
		let second = new lupos.Transition(el)
		let other = first.leave(lupos.fade())
		let leaving = second.leave(lupos.fade())
		second.cancel()
		expect(el.style.getPropertyValue('interactivity')).toBe('inert')
		first.cancel()
		expect(el.style.getPropertyValue('interactivity')).toBe('auto')
		expect(el.style.getPropertyPriority('interactivity')).toBe('important')
		expect(await Promise.all([other, leaving])).toEqual([false, false])
	})

	it('resumes an interrupted per-frame leave from its visible value', async () => {
		let div = document.createElement('div')
		let transition = new lupos.Transition(div)
		let sample = Promise.withResolvers<number>()
		let fade = lupos.Transition.define(() => ({
			duration: 1000,
			easing: 'linear' as const,
			perFrame: (value: number) => {
				if (value < 0.9) {
					sample.resolve(value)
				}
				div.style.opacity = String(value)
			},
		}))

		let leaving = transition.leave(fade())
		let current = await sample.promise
		expect(current).toBeGreaterThan(0)
		let entering = transition.enter(fade())
		expect(await leaving).toBe(false)
		expect(div.hasAttribute('inert')).toBe(false)
		expect(div.style.pointerEvents).toBe('none')
		await vi.waitFor(() => expect(Number(div.style.opacity)).toBeGreaterThan(current))
		await transition.finish()
		expect(await entering).toBe(true)
		expect(div.style.pointerEvents).toBe('')
		expect(div.style.opacity).toBe('1')
	})

	it('captures computed CSS before cancelling a web animation on reversal', async () => {
		let div = document.createElement('div')
		let transition = new lupos.Transition(div)
		let started = Promise.withResolvers<void>()
		let animation = {
			playState: 'running',
			timeline: document.timeline,
			cancel: () => div.style.removeProperty('opacity'),
			onfinish: () => {},
		}

		// Happy DOM has no animation timeline,
		// so the mock supplies the current style until cancellation.
		let animate = vi.fn((_frames: Keyframe[] | PropertyIndexedKeyframes | null) => {
			started.resolve()
			return animation as unknown as Animation
		})
		div.animate = animate

		document.body.append(div)
		try {
			let leaving = transition.leave(lupos.fade())
			await started.promise
			div.style.opacity = '0.65'
			started = Promise.withResolvers<void>()
			let entering = transition.enter(lupos.fade())
			await started.promise
			expect(await leaving).toBe(false)
			expect(animate.mock.calls[1][0]).toEqual([{opacity: '0.65'}, {opacity: '1'}])
			animation.onfinish()
			expect(await entering).toBe(true)
		}
		finally {
			div.remove()
		}
	})

	it.each([false, true])('removes a relocated host after repeated disconnects (immediate: %s)', async immediate => {

		/** Represents a modal with independent mask and content transitions. */
		class Modal extends lupos.Component {

			/** Returns two children that leave together. */
			protected render(): lupos.RenderResult {
				return lupos.html`
					<div :transition.global.leave=${perFrameFade({duration: 30})}></div>
					<div :transition.global.leave=${perFrameFade({duration: 30})}></div>
				`
			}
		}

		let modal = new Modal()
		modal.appendTo(document.body)
		await UpdateQueue.untilComplete()

		let removal = modal.remove(true)
		let ownerLeave = modal.beforeDisconnectCallback(0)
		expect(modal.el.isConnected).toBe(true)
		expect(ownerLeave).toBeInstanceOf(Promise)
		expect(modal.beforeDisconnectCallback(0)).toBe(ownerLeave)

		if (immediate) {
			expect(modal.remove()).toBeUndefined()
			expect(modal.disconnecting).toBe(false)
			expect(modal.el.isConnected).toBe(false)
		}

		await removal
		expect(modal.el.isConnected).toBe(false)
	})

	it('keeps a second leave active when the cancelled leave settles', async () => {

		/** Represents a view with a leave transition on its child. */
		class View extends lupos.Component {

			/** Renders a child that plays only the leave phase of its transition. */
			protected render() {
				return lupos.html`<div :transition.global.leave=${perFrameFade()}></div>`
			}
		}

		let view = new View()
		view.appendTo(document.body)
		await UpdateQueue.untilComplete()

		let child = view.el.firstElementChild!
		let started = Promise.withResolvers<void>()
		child.addEventListener('transition-leave-started', () => started.resolve(), {once: true})

		let first = view.remove(true)
		await started.promise

		// Start the next leave before the cancelled leave settles.
		let second: Promise<void> | void = undefined
		view.once('updated', () => {
			second = view.remove(true)
		})
		view.appendTo(document.body)
		await first

		expect.soft(second).toBeInstanceOf(Promise)
		expect.soft(view.disconnecting).toBe(true)
		expect.soft(view.el.isConnected).toBe(true)

		await second
		expect(view.disconnecting).toBe(false)
		expect(view.el.isConnected).toBe(false)
	})

	it(':transition=${...}', async () => {
		class Com extends lupos.Component {

			prop: boolean = false

			protected render() {
				return this.prop ? lupos.html`<div :transition=${perFrameFade()}>Transition</div>` : null
			}
		}


		let com = new Com()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		expect(com.el.firstElementChild).toBe(null)


		com.prop = true
		await UpdateQueue.untilComplete()

		let div = com.el.firstElementChild as HTMLElement
		let fn2 = vi.fn()
		let started = Promise.withResolvers<void>()
		let fn3 = vi.fn(() => started.resolve())
		let fn4 = vi.fn()
		DOMEvents.on(div, 'transition-enter-ended', fn2)
		DOMEvents.on(div, 'transition-leave-started', fn3)
		DOMEvents.on(div, 'transition-leave-ended', fn4)

		// Enter transition from 0 to 1
		await expectPlayingEnterTransition(div)
		expect(fn2).toHaveBeenCalledTimes(1)

		// Leave transition started
		com.prop = false
		await started.promise
		expect(fn3).toHaveBeenCalledTimes(1)

		// Leave transition from 1 to 0
		await expectPlayingLeaveTransition(div)

		expect(com.el.firstElementChild).toBe(null)
		expect(fn4).toHaveBeenCalledTimes(1)
	})


	it('No transition for not directly moving node', async () => {
		class Com extends lupos.Component {

			prop: boolean = true
			div!: HTMLElement

			protected render() {
				return this.prop
					? lupos.html`
						<div>
							<div :ref=${this.div} :transition=${perFrameFade()}>Transition</div>
						</div>
					`
					: null
			}
		}

		let com = new Com()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()
		let div = com.div

		// No enter transition from 0 to 1
		await expectNotPlayingTransition(div)

		// Leave transition started
		com.prop = false
		await UpdateQueue.untilComplete()

		// No leave transition from 1 to 0
		await expectNotPlayingTransition(div)
	})


	it('Have transition for global modifier', async () => {
		class Com extends lupos.Component {

			prop: boolean = true
			div!: HTMLElement

			protected render() {
				return this.prop
					? lupos.html`
						<div>
							<div :ref=${this.div} :transition.global=${perFrameFade()}>Transition</div>
						</div>
					`
					: null
			}
		}


		let com = new Com()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()

		let div = com.div

		// Enter transition from 0 to 1
		await expectPlayingEnterTransition(div)

		// Leave transition started
		com.prop = false
		await UpdateQueue.untilComplete()

		// Leave transition from 1 to 0
		await expectPlayingLeaveTransition(div)
	})


	it('Have transition for component itself', async () => {
		class Com extends lupos.Component {

			prop: boolean = false
			child!: Child

			protected render() {
				return this.prop ? lupos.html`<Child :ref=${this.child} />` : null
			}
		}

		class Child extends lupos.Component {
			protected render() {
				return lupos.html`
					<template :transition=${perFrameFade()}>Transition</template>
				`
			}
		}


		let com = new Com()
		com.appendTo(document.body)
		await UpdateQueue.untilComplete()

		// Show Child
		com.prop = true
		await UpdateQueue.untilComplete()
		let div = com.child.el

		// Enter transition from 0 to 1
		await expectPlayingEnterTransition(div)

		// Leave transition started
		com.prop = false
		await UpdateQueue.untilComplete()

		// Leave transition from 1 to 0
		await expectPlayingLeaveTransition(div)
	})
})


/** Returns a promise which will be resolved after counting timeout for `ms` milliseconds. */
function sleep(ms: number = 0) {
	let {promise, resolve} = Promise.withResolvers()
	setTimeout(resolve, ms)
	
	return promise
}

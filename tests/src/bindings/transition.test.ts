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
		await vi.waitFor(() => expect(Number(div.style.opacity)).toBeGreaterThan(current))
		await transition.finish()
		expect(await entering).toBe(true)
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

		// Happy DOM has no animation timeline. Supply the current style until cancellation.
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
		let fn3 = vi.fn()
		let fn4 = vi.fn()
		DOMEvents.on(div, 'transition-enter-ended', fn2)
		DOMEvents.on(div, 'transition-leave-started', fn3)
		DOMEvents.on(div, 'transition-leave-ended', fn4)

		// Enter transition from 0 to 1
		await expectPlayingEnterTransition(div)
		expect(fn2).toHaveBeenCalledTimes(1)

		// Leave transition started
		com.prop = false
		await sleep(10)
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

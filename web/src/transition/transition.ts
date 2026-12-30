import {TransitionResult as SharedResult, TransitionPropertiesGetter as SharedGetter, UpdateQueue, PerFrameTransition, PerFrameTransitionOptions} from 'lupos'
import {WebTransition, WebTransitionKeyFrame, WebTransitionOptions} from './web-transition'
import {suspendInput} from './input'
import {IN_SSR} from '../ssr'


export interface WebTransitionProperties extends PerFrameTransitionOptions {

	/** 
	 * Specifies the element to play transition.
	 * If omit, use current element.
	 */
	el?: Element

	/** 
	 * Start frame, specifies the start state of enter or end state of leave.
	 * It's normally a "zero" state.
	 */
	startFrame: WebTransitionKeyFrame

	/** 
	 * End frame, specifies the end state of enter or start state of leave.
	 * It's normally a "100%" state.
	 */
	endFrame: WebTransitionKeyFrame
}

export interface PerFrameTransitionProperties extends PerFrameTransitionOptions {

	/**
	 * Process somethings per frame.
	 * `progress` betweens `0~1`.
	 */
	perFrame: (progress: number) => void
}

/** 
 * Transition properties to decide how to run the transition,
 * A defined transition getter should return this.
 * It's decided by target element and options for this transition getter.
 */
export type TransitionProperties = WebTransitionProperties
	| PerFrameTransitionProperties
	| WebTransitionProperties[]

/** 
 * A transition getter,
 * it accepts target element and options for this transition getter,
 * and return transition properties.
 * 
 * Can either return a transition properties, null, or a promise resolved by these.
 * 
 * Normally you should choose returning `startFrame` and `endFrame` to use web transition.
 */
export type TransitionPropertiesGetter<E extends Element, O extends PerFrameTransitionOptions | undefined>
	= SharedGetter<E, O, TransitionProperties>

/** 
 * Calls `Transition.define` returned.
 * Give it to a `new Transition` can play it.
 */
export type DefinedTransition<E extends Element = Element, O extends PerFrameTransitionOptions = PerFrameTransitionOptions>
	= (options?: O) => TransitionResult<E, O>


/**
 * Intermediate class generate from instantiating a defined transition.
 * It caches options for later playing.
 */
export const TransitionResult = SharedResult<Element, any, TransitionProperties>
export type TransitionResult<E extends Element = Element, O extends PerFrameTransitionOptions = any>
	= SharedResult<E, O, TransitionProperties>


/** Mixed transition type, enum of two, either web or per-frame. */
const enum MixedTransitionType {
	PerFrame,
	Web,
}

/** Web or Per Frame Transition. */
interface MixedTransition {
	type: MixedTransitionType
	transition: PerFrameTransition | WebTransition
	props: PerFrameTransitionProperties | WebTransitionProperties

	/** The visible value from which the effect resumes when its direction reverses. */
	from?: number | WebTransitionKeyFrame
}


/**
 * `Transition` can play transition according to a defined transition,
 * with some transition options.
 * 
 * `Transition` will dispatch 4 events on target element:
 * - `transition-enter-started`: After enter transition started.
 * - `transition-enter-ended`: After enter transition ended.
 * - `transition-leave-started`: After leave transition started.
 * - `transition-leave-ended`: After leave transition ended.
 * All these event are not able to bubble.
 */
export class Transition {

	/** 
	 * Define a transition, it accepts a transition getter,
	 * which make a transition properties object from target element and some options.
	 * And output a function which returns an object to cache this getter and captured options.
	 * 
	 * Note uses `defineTransition` cause executing codes in top level,
	 * so you may need to set `sideEffects: false` to make tree shaking work as expected.
	 */
	static define<E extends Element, O extends PerFrameTransitionOptions>(
		getter: TransitionPropertiesGetter<E, O>
	): (options?: O) => TransitionResult<E, O>
	{
		return SharedResult.define(getter)
	}


	private readonly el: Element
	private version = 0
	private result: TransitionResult | null = null
	private mixedTransitions: MixedTransition[] = []

	/**
	 * The active phase.
	 * An interrupted frame can resume only in the opposite phase of the same transition.
	 */
	private phase?: 'enter' | 'leave'

	/** Whether ready to play transition. */
	private ready: Promise<boolean> | null = null

	/** Release the active subtree when cancelled or finished. */
	private resumeInput?: () => void

	/** Finish promise. */
	private promise: Promise<boolean> | null = null

	constructor(el: Element) {
		this.el = el
	}

	/** Whether transition is playing, or will run. */
	get running(): boolean {
		return !!this.resumeInput
	}

	/** Update by new transition result like `fade()`. */
	update(result: TransitionResult | null) {
		this.result = result

		// Cancel transition immediately if transition value becomes `null`.
		if (!this.result) {
			this.cancel()
			this.mixedTransitions = []
		}
	}

	/** Play an enter effect after rendering. */
	enter(result: TransitionResult): Promise<boolean> {
		return this.play('enter', result)
	}

	/** Keep the leaving subtree inactive until removal or interruption. */
	leave(result: TransitionResult): Promise<boolean> {
		return this.play('leave', result)
	}

	/** Apply the phase’s input rules during preparation and playback. */
	private async play(phase: 'enter' | 'leave', result: TransitionResult): Promise<boolean> {
		if (IN_SSR) {
			return true
		}

		this.prepareReversal(phase, result)
		this.phase = phase
		this.result = result

		let version = ++this.version
		let finished = false
		
		this.resumeInput = suspendInput(this.el, phase)

		try {
			this.ready = this.prepareTransitions(phase, result, version)
			if (!await this.ready || version !== this.version) {
				return false
			}

			this.ready = null
			this.el.dispatchEvent(new CustomEvent(`transition-${phase}-started`))

			if (version !== this.version) {
				return false
			}

			let players = this.mixedTransitions.map(mixed => this.playMixedTransition(mixed, phase))
			this.promise = Promise.all(players).then(results => results.every(Boolean))
			
			finished = (await this.promise) && version === this.version
		}
		finally {
			if (version === this.version) {
				this.endPlayback()
			}
		}

		if (finished) {
			this.el.dispatchEvent(new CustomEvent(`transition-${phase}-ended`))
		}

		return finished
	}

	/** A reversed transition continues from the visible frame. */
	private prepareReversal(phase: 'enter' | 'leave', result: TransitionResult) {
		let reversing = this.phase !== phase && this.result?.getter === result.getter
		for (let mixed of this.mixedTransitions) {
			let player = mixed.transition
			mixed.from = undefined

			if (reversing && player.running) {
				mixed.from = player instanceof WebTransition
					? player.$readFrame({...player.startFrame, ...player.endFrame})
					: player.currentValue
			}
		}

		if (this.running) {
			this.cancel()
		}
	}

	/** Wait for layout and ignore late results from cancelled transitions. */
	private async prepareTransitions(
		phase: 'enter' | 'leave',
		result: TransitionResult,
		version: number
	): Promise<boolean> {
		await UpdateQueue.untilComplete()
		if (version !== this.version) {
			return false
		}

		let props = await result.getter(this.el, result.options, phase)
		if (!props || version !== this.version) {
			return false
		}

		this.updateMixedTransitions(Array.isArray(props) ? props : [props])
		return true
	}

	/** Update for transition players. */
	private updateMixedTransitions(propsArray: (PerFrameTransitionProperties | WebTransitionProperties)[]) {

		// Cancel old transitions.
		for (let t of this.mixedTransitions) {
			t.transition.cancel()
		}

		for (let i = 0; i < propsArray.length; i++) {
			let props = propsArray[i]
			let type = this.getTransitionType(props)

			// Options exclude null or undefined transition properties.
			let options = cleanEmptyValues({
				duration: props.duration,
				easing: props.easing,
				delay: props.delay,
			})

			if (this.mixedTransitions.length < i + 1
				|| !this.isExistingMixedTransitionMatch(this.mixedTransitions[i], type, props)
			) {
				let transition: PerFrameTransition | WebTransition

				if (type === MixedTransitionType.PerFrame) {
					transition = new PerFrameTransition(options)
				}
				else {
					let el = (props as WebTransitionProperties).el ?? this.el
					transition = new WebTransition(el, options as WebTransitionOptions)
				}

				this.mixedTransitions[i] = {type, transition, props}
			}
			else {
				let mixed = this.mixedTransitions[i]
				
				let defaultOptions = type === MixedTransitionType.PerFrame
					? PerFrameTransition.DefaultOptions
					: WebTransition.DefaultOptions

				mixed.transition.assignOptions({...defaultOptions, ...options})
				mixed.props = props
			}
		}

		if (this.mixedTransitions.length > propsArray.length) {
			this.mixedTransitions = this.mixedTransitions.slice(0, propsArray.length)
		}
	}

	/** Get transition type by transition properties. */
	private getTransitionType(props: TransitionProperties): MixedTransitionType {
		if ((props as PerFrameTransitionProperties).perFrame) {
			return MixedTransitionType.PerFrame
		}
		else {
			return MixedTransitionType.Web
		}
	}

	/** Test whether existing mixed transition still match with newly type and props. */
	private isExistingMixedTransitionMatch(mixed: MixedTransition, type: MixedTransitionType, props: TransitionProperties): boolean {
		if (type !== mixed.type) {
			return false
		}

		if (type == MixedTransitionType.Web) {
			let transition = mixed.transition as WebTransition
			let el = (props as WebTransitionProperties).el ?? this.el

			if (transition.el !== el) {
				return false
			}
		}

		return true
	}

	/** Play each mixed transition. */
	private playMixedTransition(mixed: MixedTransition, phase: 'enter' | 'leave'): Promise<boolean> {
		let entering = phase === 'enter'

		if (mixed.type === MixedTransitionType.PerFrame) {
			let {perFrame} = mixed.props as PerFrameTransitionProperties
			let transition = mixed.transition as PerFrameTransition<number>
			let from = typeof mixed.from === 'number' ? mixed.from : entering ? 0 : 1

			return transition.playBetween(from, entering ? 1 : 0, perFrame)
		}
		else {
			let {startFrame, endFrame} = mixed.props as WebTransitionProperties
			let transition = mixed.transition as WebTransition
			let from = typeof mixed.from === 'object' ? mixed.from : entering ? startFrame : endFrame
			
			return transition.playBetween(from, entering ? endFrame : startFrame)
		}
	}

	/** 
	 * Finish current transition immediately,
	 * for per-frame transition, will apply final state,
	 * for web transition, will fallback to initial state,
	 */
	async finish() {
		let version = this.version

		if (this.ready && (!await this.ready || version !== this.version)) {
			return
		}

		for (let {transition} of this.mixedTransitions) {
			transition.finish()
		}
	}
	
	/** 
	 * Cancel current transition if is playing.
	 * Note after cancelled,
	 * for per-frame transition, will persist current state,
	 * for web transition, will fallback to initial state,
	 * Both of them will not apply final state.
	 */
	cancel() {
		for (let {transition} of this.mixedTransitions) {
			transition.cancel()
		}

		this.version++
		this.endPlayback()
	}

	/** Clear pending work without waiting for an asynchronous getter to resolve. */
	private endPlayback() {
		this.ready = null
		this.promise = null
		this.resumeInput?.()
		this.resumeInput = undefined
	}

	/** 
	 * Resolved after transition end, with finished state as value.
	 * If no transition is playing, returns `null`.
	 */
	async untilEnd(): Promise<boolean | null> {
		let version = this.version

		if (this.ready && (!await this.ready || version !== this.version)) {
			return null
		}

		if (this.promise) {
			return this.promise
		}

		return null
	}
}


/** Clear all keys which relevant values are `null` or `undefined`. */
function cleanEmptyValues<T extends object>(o: T): T {
	for (let key of Object.keys(o) as (keyof T)[]) {
		if (o[key] === null || o[key] === undefined) {
			delete o[key]
		}
	}

	return o
}

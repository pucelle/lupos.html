import {DOMEventOptions, DOMEvents, DOMModifiableEvents, EventBinding, EventModifiers, EventType, InferEventHandler, Binding, Disposable, Part, PartCallbackParameterMask} from 'lupos'
import {ObjectUtils, GestureEvents} from 'ff-kit'


export {EventBinding} from 'lupos'


/** Both dom event and gesture events. */
export type EventTypeMixed = EventType | GestureEvents.EventType

/** Both dom event and gesture handlers. */
export type EventHandlerMixed<T extends EventTypeMixed = EventTypeMixed> =
	T extends GestureEvents.EventType ? GestureEvents.Events[T]
	: T extends EventType ? InferEventHandler<T>
	: never

/** Both dom event and gesture event options. */
export type EventOptionsMixed<T extends EventTypeMixed = EventTypeMixed> =
	T extends GestureEvents.EventType ? GestureEvents.Options : DOMEventOptions


/** Native registration only applies to DOM events. */
type EventModifierMixed<T extends EventTypeMixed> = T extends GestureEvents.EventType
	? 'self' | 'once' | 'prevent' | 'stop'
	: DOMModifiableEvents.EventModifierByType<T>


/** Compiler entries alternate event name and handler, followed by optional modifiers. */
type EventEntry = EventTypeMixed | EventHandlerMixed | EventBinding | EventModifiers.Names


/** Static DOM and gesture listeners live as long as their element. */
export class Events implements Part {

	/** Target shared by the compiled entries. */
	private el: Element

	/** Receiver and compiler entries are only needed at the first connection. */
	private context: any
	private entries?: EventEntry[]

	/** Only gesture targets have pending recognition to cancel. */
	private hasGestures = false

	constructor(el: Element, context: any, entries: EventEntry[]) {
		this.el = el
		this.context = context
		this.entries = entries
	}

	/** Install in source order once, preserving consumed listeners across moves. */
	afterConnectCallback() {
		let entries = this.entries
		if (!entries) {
			DOMEvents.refreshDelegation(this.el)
			return
		}

		for (let i = 0; i < entries.length;) {
			let type = entries[i++] as EventTypeMixed
			let handler = entries[i++] as EventHandlerMixed | EventBinding
			let modifiers = Array.isArray(entries[i]) ? entries[i++] as EventModifiers.Names : undefined
			let scope = this.context

			if (typeof handler !== 'function') {
				scope = handler
				handler = handler.handle
			}

			if (bind(this.el, type, handler, scope, modifiers)) {
				this.hasGestures = true
			}
		}

		this.entries = undefined
		this.context = null
	}

	/** A contact must not continue after the element leaves the tree. */
	beforeDisconnectCallback() {
		if (this.hasGestures) {
			GestureEvents.cancel(this.el)
		}
	}
}


/** Dynamic event names and listener options, including gesture events. */
export class OnBinding implements Binding, Part, Disposable {

	/** Bound element. */
	protected readonly el: Element

	/** Template receiver. */
	protected readonly context: any

	/** Current event name. */
	protected type: EventTypeMixed | null = null

	/** Latest callback, read at dispatch time. */
	protected handler: EventHandlerMixed | null = null

	/** Registration settings for the next connection. */
	protected options?: EventOptionsMixed

	/** Filters and registration modifiers. */
	protected modifiers?: string[]

	/** Whether the element participates in a connected template. */
	private connected = false

	/** A previously installed once listener may already have fired. */
	private installed = false

	constructor(el: Element, context: any) {
		this.el = el
		this.context = context
	}

	/** Changing just the callback keeps the listener and its once state intact. */
	update<T extends EventTypeMixed>(
		type: T,
		handler: EventHandlerMixed<T> | null,
		options?: EventOptionsMixed<T>,
		modifiers?: EventModifierMixed<T>[]
	) {
		let changed = this.type !== type
			|| !ObjectUtils.deepEqual(this.options, options, 1)
			|| !EventModifiers.sameNames(this.modifiers, modifiers)

		this.handler = handler
		if (!changed) {
			return
		}

		this.unbindBound()
		this.type = type
		this.options = options && {...options}
		this.modifiers = modifiers?.slice()

		if (this.connected) {
			this.bindCurrent()
		}
	}

	/** Keep the registration until its configuration changes or the binding is disabled. */
	afterConnectCallback(_param: PartCallbackParameterMask | 0) {
		this.connected = true
		
		if (this.installed) {
			DOMEvents.refreshDelegation(this.el)
		}
		else {
			this.bindCurrent()
		}
	}

	/** Remember installation even after a once handler has removed itself. */
	private bindCurrent() {
		if (this.type) {
			bind(this.el, this.type, this.handle, this, this.modifiers, this.options)
			this.installed = true
		}
	}

	/** Conditional deactivation also applies while the template is cached. */
	dispose() {
		this.handler = null
		this.connected = false
		this.unbindBound()
	}

	/** Release just this registration, leaving other gesture sequences intact. */
	protected unbindBound() {
		if (!this.installed || !this.type) {
			return
		}

		this.installed = false
		if (GestureEvents.hasType(this.type)) {
			GestureEvents.off(this.el, this.type, this.handle, this)
		}
		else {
			let capture = !!(this.options as DOMEventOptions)?.capture || !!this.modifiers?.includes('capture')
			DOMEvents.off(this.el, this.type, this.handle, this, capture)
		}
	}

	/** Gesture events may provide more than one argument. */
	protected handle(...args: any[]) {
		(this.handler as any)?.call(this.context, ...args)
	}

	/** End the current gesture without consuming the next one. */
	beforeDisconnectCallback(_param: PartCallbackParameterMask | 0) {
		this.connected = false

		if (this.type && GestureEvents.hasType(this.type)) {
			GestureEvents.cancel(this.el)
		}
	}
}


/** Register an entry and report whether its target needs gesture cancellation. */
function bind(
	el: Element,
	type: EventTypeMixed,
	handler: EventHandlerMixed,
	scope: any,
	modifiers?: EventModifiers.Names,
	options?: EventOptionsMixed
): boolean {
	if (GestureEvents.hasType(type)) {
		let settings = options as GestureEvents.Options | undefined
		if (modifiers?.length) {
			settings = {
				...settings,
				self: settings?.self || modifiers.includes('self'),
				prevent: settings?.prevent || modifiers.includes('prevent'),
				stop: settings?.stop || modifiers.includes('stop'),
			}
		}

		let listen = modifiers?.includes('once') ? GestureEvents.once : GestureEvents.on
		listen(el, type, handler as any, scope, settings)

		return true
	}
	else if (modifiers?.length) {
		DOMModifiableEvents.on(el, type, modifiers as any, handler as any, scope, options as DOMEventOptions)
	}
	else {
		DOMEvents.on(el, type, handler as any, scope, options as DOMEventOptions)
	}

	return false
}

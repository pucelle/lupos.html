import {DOMEventOptions, DOMEvents, DOMModifiableEvents, EventType, InferEventHandler, Binding, Part, PartCallbackParameterMask} from 'lupos'
import {ObjectUtils, GestureEvents} from 'ff-kit'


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
type EventEntry = EventTypeMixed | EventHandlerMixed | string[]


/** One lifecycle part for all statically named events on an element. */
export class Events implements Part {

	/** Target shared by the compiled entries. */
	private el: Element

	/** Real template receiver, shared by the direct method registrations. */
	private context: any

	/** Flat event list avoids per-handler objects on ordinary elements. */
	private entries: EventEntry[]

	/** Repeated lifecycle callbacks must not install duplicate listeners. */
	private connected = false

	constructor(el: Element, context: any, entries: EventEntry[]) {
		this.el = el
		this.context = context
		this.entries = entries
	}

	/** Register after insertion so the runtime can choose the owner document. */
	afterConnectCallback() {
		this.setConnected(true)
	}

	/** Release listeners before removal or caching. */
	beforeDisconnectCallback() {
		this.setConnected(false)
	}

	/** Traverse the exact same entries on connection and disconnection. */
	private setConnected(connected: boolean) {
		if (this.connected === connected) {
			return
		}

		this.connected = connected
		let entries = this.entries

		for (let i = 0; i < entries.length;) {
			let type = entries[i++] as EventTypeMixed
			let handler = entries[i++] as EventHandlerMixed
			let modifiers = Array.isArray(entries[i]) ? entries[i++] as string[] : undefined

			if (connected) {
				bind(this.el, type, handler, this.context, modifiers)
			}
			else {
				unbind(this.el, type, handler, this.context, !!modifiers?.includes('capture'))
			}
		}
	}
}


/** Dynamic event names and listener options, including gesture events. */
export class OnBinding implements Binding, Part {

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

	/** Capture is part of native listener identity. */
	private capture = false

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
			|| !ObjectUtils.deepEqual(this.modifiers, modifiers, 1)

		if (changed && this.connected) {
			this.unbindBound()
		}

		this.type = type
		this.handler = handler

		if (changed) {
			this.options = options && {...options}
			this.modifiers = modifiers?.slice()
		}

		if (changed && this.connected) {
			this.bindCurrent()
		}
	}

	/** Connect once, including when a cached template is restored. */
	afterConnectCallback(_param: PartCallbackParameterMask | 0) {
		if (!this.connected) {
			this.connected = true
			this.bindCurrent()
		}
	}

	/** Track the original capture flag even when options change later. */
	private bindCurrent() {
		if (this.type) {
			this.capture = !!(this.options as DOMEventOptions)?.capture || !!this.modifiers?.includes('capture')
			bind(this.el, this.type, this.handle, this, this.modifiers, this.options)
		}
	}

	/** Remove from the actual backend chosen at registration time. */
	protected unbindBound() {
		if (this.type) {
			unbind(this.el, this.type, this.handle, this, this.capture)
		}
	}

	/** Gesture events may provide more than one argument. */
	protected handle(...args: any[]) {
		(this.handler as any)?.call(this.context, ...args)
	}

	/** Drop the registration while keeping the latest binding values. */
	beforeDisconnectCallback(_param: PartCallbackParameterMask | 0) {
		if (this.connected) {
			this.connected = false
			this.unbindBound()
		}
	}
}


/** Share the same event family and modifier handling for both template forms. */
function bind(
	el: Element,
	type: EventTypeMixed,
	handler: EventHandlerMixed,
	scope: any,
	modifiers?: string[],
	options?: EventOptionsMixed
) {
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
	}
	else if (modifiers?.length) {
		DOMModifiableEvents.on(el, type, modifiers as any, handler as any, scope, options as DOMEventOptions)
	}
	else {
		DOMEvents.on(el, type, handler as any, scope, options as DOMEventOptions)
	}
}


/** Remove both wrapped and direct callbacks using their original identity. */
function unbind(el: Element, type: EventTypeMixed, handler: EventHandlerMixed, scope: any, capture: boolean) {
	if (GestureEvents.hasType(type)) {
		GestureEvents.off(el, type, handler as any, scope)
	}
	else {
		DOMEvents.off(el, type, handler as any, scope, capture)
	}
}

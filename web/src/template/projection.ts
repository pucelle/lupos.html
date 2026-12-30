import {FlatTemplateParts, Part, PartCallbackParameterMask, ProjectionPart, Template} from 'lupos'
import type {ProjectionRange} from './projection-range'


/** Represents the lifecycle of a projected DOM range. */
export class HTMLProjection extends ProjectionPart<HTMLElement> {

	/**
	 * The caller-owned range that the receiving outlet restores on connection.
	 * @internal
	 */
	declare readonly range: ProjectionRange

	/** The projected parts in the caller's template order. */
	declare private readonly parts: FlatTemplateParts

	constructor(range: ProjectionRange, parts: FlatTemplateParts) {
		super()
		this.range = range
		this.parts = parts
		range.projection = this
	}

	/** Moves the nodes into the slot and returns a part that connects them after placement. */
	outlet(slot: HTMLSlotElement): Part {
		this.range.moveTo(slot)

		return new SlotOutlet(this, slot)
	}

	/** Connects the caller's parts in template order. */
	protected connect(param: PartCallbackParameterMask | 0) {
		Template.connectParts(this.parts, param, this)
	}

	/** Disconnects projected parts and waits for their transitions before the range is removed. */
	protected disconnect(param: PartCallbackParameterMask | 0): Promise<void> | void {
		return Template.disconnectParts(this.parts, param)
	}
}


/** Represents A `<slot>` receiver that hosts a projected DOM range. */
class SlotOutlet implements Part {

	/** The caller's projection that owns the range. */
	declare private readonly projection: HTMLProjection

	/** The destination slot in this template instance. */
	declare private readonly slot: HTMLSlotElement

	constructor(projection: HTMLProjection, slot: HTMLSlotElement) {
		this.projection = projection
		this.slot = slot
	}

	/** Called after the receiver connects. Restores the projected nodes to this slot. */
	afterConnectCallback() {
		this.projection.range.moveTo(this.slot)
		this.projection.place(this.slot)
	}

	/** Called before disconnection. Releases the placement only if this slot still owns it. */
	beforeDisconnectCallback(param: PartCallbackParameterMask | 0): Promise<void> | void {
		return this.projection.release(param, this.slot)
	}
}

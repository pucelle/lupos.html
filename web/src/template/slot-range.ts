import {disconnectParts, getTemplatePartParameter, Part, PartCallbackParameterMask, PartPositionType} from 'lupos'


/** n empty slot with no lifecycle parts still participates in the compiled template. */
export const EMPTY_SLOT_PART: Part = {
	afterConnectCallback() {},
	beforeDisconnectCallback() {},
}


/** 
 * Locate the start and end position of a node range.
 * So later can pick nodes within the range and move them.
 * 
 * Use it to remember rest slot range.
 * Compiler may need to insert a comment node in the end
 * to make the end inner node stable, and avoid breaking the
 * range after contents of component-itself appended.
 */
export class SlotRange {

	readonly startInnerNode: ChildNode
	readonly endInnerNode: ChildNode

	/** Related slot part, to make can manage inner parts. */
	part?: RestSlotPart

	constructor(startInnerNode: ChildNode, endInnerNode: ChildNode) {
		this.startInnerNode = startInnerNode
		this.endInnerNode = endInnerNode
	}

	/** 
	 * Move slot nodes into target parent container.
	 * Hydration and cached templates may already have the correct parent.
	  */
	moveTo(parent: HTMLElement) {
		if (this.startInnerNode.parentNode !== parent) {
			parent.append(...this.walkNodes())
		}
	}

	/** Walk nodes in the range. */
	*walkNodes(): Iterable<ChildNode> {
		let node: ChildNode | null = this.startInnerNode

		while (node) {
			yield node

			if (node === this.endInnerNode) {
				break
			}

			node = node.nextSibling
		}
	}
}


/** 
 * Connect projected inner parts which belongs to parent component
 * only after self component connected.
 */
export class RestSlotPart implements Part {

	/** Stable slot range for the <slot>, in self component. */
	private readonly range: SlotRange

	/** Child parts which belongs to the parent components. */
	private readonly parts: [Part, PartPositionType][]

	/** Connect parameter for inner parts. */
	private sourceParam: PartCallbackParameterMask | 0 | null = null

	/** The active outlet, or the host for components with direct children. */
	private parent: HTMLElement | null = null

	constructor(range: SlotRange, parts: [Part, PartPositionType][]) {
		this.range = range
		this.parts = parts
		range.part = this
	}

	/** 
	 * When compiling `<slot>` in parent component,
	 * outlet to a virtual part, and when parent connect,
	 * it firstly connect self component, then it's slot part,
	 * then these slot contents originally belongs to parent.
	 */
	outlet(slot: HTMLSlotElement): Part {
		this.range.moveTo(slot)

		return {
			afterConnectCallback: () => this.place(slot),
			beforeDisconnectCallback: param => this.release(param, slot),
		}
	}

	afterConnectCallback(param: PartCallbackParameterMask | 0) {
		this.sourceParam = param

		if (this.parent) {
			this.connect(param)
		}
	}

	/**
	 * Insert range contents into target container,
	 * and then connect each inner parts which belongs to parent component.
	 */
	place(parent: HTMLElement) {
		this.range.moveTo(parent)

		let connected = this.parent !== null
		this.parent = parent

		if (!connected && this.sourceParam !== null) {
			this.connect(this.sourceParam)
		}
	}

	/** Connect all the inner parts. */
	private connect(param: PartCallbackParameterMask | 0) {
		for (let [part, position] of this.parts) {
			part.afterConnectCallback(getTemplatePartParameter(param, position))
		}
	}

	/** When template updated and will be replaced. */
	release(param: PartCallbackParameterMask | 0, parent = this.parent) {
		if (parent && this.parent === parent) {
			this.parent = null

			if (this.sourceParam !== null) {
				return disconnectParts(this.parts, param)
			}
		}
	}

	beforeDisconnectCallback(param: PartCallbackParameterMask | 0) {
		this.sourceParam = null

		if (this.parent) {
			return disconnectParts(this.parts, param)
		}
	}
}

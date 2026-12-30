/** 
 * Contents that can be included in a `<tag>${...}<.tag>`.
 * **Do Not** change the values of each enum item.
 */
export const enum SlotPositionType {

	/** 
	 * End position collapse with end of parent container range.
	 * Will add or remove to the end of child contents.
	 */
	AfterContent = 0,

	/** 
	 * End position collapse with start of next sibling node.
	 * Will add or remove before the start of current node.
	 */
	Before = 1,
}

export type SlotStartInnerPositionType = SlotPositionType.Before
export type SlotEndOuterPositionType = SlotPositionType.Before | SlotPositionType.AfterContent


/** 
 * A `TemplateSlotPosition` indicates where a template slot located.
 * It try to find closest node, container, or slot for reference,
 * And helps to insert or remove contents from this position.
 */
export class SlotPosition<T = SlotPositionType> {

	type: T
	marker: Element | ChildNode

	constructor(type: T, target: Element | ChildNode) {
		this.type = type
		this.marker = target
	}
	
	/** Returns the node immediately after this boundary, or `null` at the end of the parent. */
	getStartNode(): ChildNode | null {
		if (this.type === SlotPositionType.Before) {
			return (this.marker as ChildNode)
		}
		else {
			return null
		}
	}

	/** Inserts nodes or a whole template fragment before this boundary. */
	insertNodesBefore(...newNodes: (ChildNode | DocumentFragment)[]) {
		if (this.type === SlotPositionType.Before) {
			let node = this.marker as ChildNode
			node.before(...newNodes)
		}
		else {
			let parent = this.marker as Element
			parent.append(...newNodes)
		}
	}

	/**
	 * Moves a node before this boundary.
	 * Uses `moveBefore()` when available
	 * to preserve focus and custom element state during sibling reordering.
	 */
	moveNodeBefore(node: ChildNode) {
		let before = this.getStartNode()
		let parent = before ? before.parentNode : this.marker as Element

		if (typeof parent?.moveBefore === 'function' && node.parentNode === parent) {
			parent.moveBefore(node, before)
		}
		else {
			this.insertNodesBefore(node)
		}
	}

	/** Walk nodes from specified node, and until before of current position. */
	*walkNodesFrom(from: ChildNode): Iterable<ChildNode> {
		let untilBeforeNode = this.getStartNode()
		let node: ChildNode | null = from

		do {
			yield node
			node = node.nextSibling
		}
		while (node && node !== untilBeforeNode)
	}
}

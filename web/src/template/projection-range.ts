import type {Part} from 'lupos'
import type {HTMLProjection} from './projection'


/** The placeholder part for an outlet whose projected DOM has no lifecycle callbacks. */
export const EMPTY_SLOT_PART: Part = {
	afterConnectCallback() {},
	beforeDisconnectCallback() {},
}


/** Represents an inclusive range of caller-supplied DOM nodes bounded by stable nodes or markers. */
export class ProjectionRange {

	/** The first node included in the projected range. */
	readonly startInnerNode: ChildNode

	/** The last node included in the projected range. */
	readonly endInnerNode: ChildNode

	/** The projection that manages lifecycle callbacks, if the caller supplied any parts. */
	projection?: HTMLProjection

	constructor(startInnerNode: ChildNode, endInnerNode: ChildNode) {
		this.startInnerNode = startInnerNode
		this.endInnerNode = endInnerNode
	}

	/** Moves the range into the parent unless hydrated or cached nodes are already in place. */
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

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
	readonly firstNode: ChildNode

	/** The last node included in the projected range. */
	readonly lastNode: ChildNode

	/** The projection that manages lifecycle callbacks, if the caller supplied any parts. */
	projection?: HTMLProjection

	constructor(firstNode: ChildNode, lastNode: ChildNode) {
		this.firstNode = firstNode
		this.lastNode = lastNode
	}

	/** Moves the range into the parent unless hydrated or cached nodes are already in place. */
	moveTo(parent: HTMLElement) {
		if (this.firstNode.parentNode !== parent) {
			parent.append(...this.walkNodes())
		}
	}

	/** Iterates over both boundaries and the nodes between them. */
	*walkNodes(): Iterable<ChildNode> {
		let node: ChildNode | null = this.firstNode

		while (node) {
			yield node

			if (node === this.lastNode) {
				break
			}

			node = node.nextSibling
		}
	}
}

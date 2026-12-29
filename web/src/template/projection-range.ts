import type {Part} from 'lupos'
import type {HTMLProjection} from './projection'


/** Projected DOM without lifecycle callbacks still contributes a part at its outlet. */
export const EMPTY_SLOT_PART: Part = {
	afterConnectCallback() {},
	beforeDisconnectCallback() {},
}


/** Inclusive range of caller-supplied DOM nodes, bounded by stable nodes or markers. */
export class ProjectionRange {

	/** First node in the projected range. */
	readonly startInnerNode: ChildNode

	/** Last node in the projected range. */
	readonly endInnerNode: ChildNode

	/** Only callers with lifecycle parts need a projection. */
	projection?: HTMLProjection

	constructor(startInnerNode: ChildNode, endInnerNode: ChildNode) {
		this.startInnerNode = startInnerNode
		this.endInnerNode = endInnerNode
	}

	/** Hydrated and cached nodes may already be in the correct container. */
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

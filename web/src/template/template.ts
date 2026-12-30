import {DIRECT_PART_CHANGE, Template as SharedTemplate} from 'lupos'
import {SlotPosition, SlotStartInnerPositionType} from './slot-position'
import {TemplateMaker, TemplateInitResult} from './template-maker'
import {SlotPositionMap} from './slot-position-map'


/** The live boundary following each inserted template. */
const POSITION_MAP = /*#__PURE__*/new SlotPositionMap()


/** Represents one instance of an HTML template bound to a rendering context. */
export class Template<A extends any[] = any[]> extends SharedTemplate<TemplateMaker | null, any> {

	/** The container that holds the nodes before insertion and after recycling. */
	readonly el: HTMLTemplateElement

	/** The first node in the template's DOM range. */
	readonly startInnerPosition: SlotPosition<SlotStartInnerPositionType>

	/** Applies new values to the current nodes and bindings. */
	readonly update: (values: A) => void

	/** The leave that still owns this DOM range until the template returns. */
	declare private pendingRecycle?: Promise<void>

	constructor(initResult: TemplateInitResult, maker: TemplateMaker | null, context: any) {
		super(maker, context, initResult.parts)

		this.el = initResult.el
		this.startInnerPosition = initResult.position
		this.update = initResult.update ?? noop
	}

	/** Returns the first node of the template's range. */
	getFirstNode(): ChildNode | null {
		return this.startInnerPosition.marker
	}

	/** Inserts or restores the range before its inputs and connection callbacks run. */
	insertNodesBefore(position: SlotPosition) {
		if (this.pendingRecycle) {
			this.pendingRecycle = undefined
			this.moveNodesBefore(position)
			return
		}

		position.insertNodesBefore(this.el.content)
		POSITION_MAP.addPosition(this, position)
	}

	/** Records the boundary of an existing range during hydration. */
	hydrateNodesBefore(position: SlotPosition) {
		POSITION_MAP.addPosition(this, position)
	}

	/** Disconnects the parts and returns the nodes to the template once their leaves finish. */
	async recycleNodes() {
		return this.$recycleNodes()
	}

	/**
	 * Recycles the range synchronously unless a part starts a leave.
	 * @internal
	 */
	$recycleNodes(): Promise<void> | void {
		let pending = this.beforeDisconnectCallback(DIRECT_PART_CHANGE)
		if (pending) {
			this.pendingRecycle = pending

			return pending.then(() => {

				// A cached branch may have returned and started another leave.
				if (this.pendingRecycle === pending) {
					this.$recycleDisconnectedNodes()
				}
			})
		}

		this.$recycleDisconnectedNodes()
	}

	/**
	 * Returns the disconnected range to its container and unlinks its boundary.
	 * @internal
	 */
	$recycleDisconnectedNodes() {

		// An immediate removal can supersede an earlier asynchronous leave.
		if (this.pendingRecycle) {
			this.pendingRecycle = undefined
		}

		let position = POSITION_MAP.getPosition(this)!
		let firstNode = this.getFirstNode()

		if (firstNode) {
			if (firstNode.nextSibling === position.getStartNode()) {
				this.el.content.appendChild(firstNode)
			}
			else {
				this.el.content.append(...position.walkNodesFrom(firstNode))
			}
		}

		POSITION_MAP.deletePosition(this, position)
	}

	/** Moves the inserted DOM range while preserving the connections of its parts. */
	moveNodesBefore(position: SlotPosition) {
		let oldPosition = POSITION_MAP.getPosition(this)!
		if (oldPosition === position) {
			return
		}

		let firstNode = this.getFirstNode()
		if (firstNode) {
			if (firstNode.nextSibling === oldPosition.getStartNode()) {
				position.moveNodeBefore(firstNode)
			}
			else {
				position.insertNodesBefore(...oldPosition.walkNodesFrom(firstNode))
			}
		}

		POSITION_MAP.movePosition(this, oldPosition, position)
	}
}


/** Handles updates for static templates. */
function noop() {}

import {DIRECT_PART_CHANGE, Template as SharedTemplate} from 'lupos'
import {SlotPosition, SlotStartInnerPositionType, SlotPositionType} from './slot-position'
import {TemplateMaker, TemplateInitResult} from './template-maker'
import {SlotPositionMap} from './slot-position-map'


/** 
 * Help to cache template insert positions,
 * Especially manage positions when template insert and delete dynamically.
 */
const PositionMap = /*#__PURE__*/new SlotPositionMap()


/** 
 * Represents a template make from a template literal html`...`,
 * and bound with a context.
 */
export class Template<A extends any[] = any[]> extends SharedTemplate<TemplateMaker | null, any> {

	readonly el: HTMLTemplateElement
	readonly startInnerPosition: SlotPosition<SlotStartInnerPositionType>
	readonly update: (values: A) => void

	/** 
	 * If `maker` is `null`, normally create template from `new Template(...)`,
	 * not `Maker.make(...)`. then can only update by `slot.updateTemplateOnly(...)`.
	 */
	constructor(initResult: TemplateInitResult, maker: TemplateMaker | null, context: any) {
		super(maker, context, initResult.parts)

		this.el = initResult.el
		this.startInnerPosition = initResult.position
		this.update = initResult.update ?? noop
	}

	/** 
	 * Get first node of all the contents in current template.
	 * Can only get when nodes exist in current template.
	 * If cant find a node, returns `null`.
	 */
	getFirstNode(): ChildNode | null {
		if (this.startInnerPosition.type === SlotPositionType.Before) {
			return this.startInnerPosition.marker as ChildNode
		}
		else {
			return this.startInnerPosition.marker as Element
		}
	}

	/** 
	 * Insert all nodes of current template before a position.
	 * Note you must ensure these nodes stay in current template, or been recycled.
	 * Will not call connect callback, you should do it manually after current template updated.
	 */
	insertNodesBefore(position: SlotPosition) {
		position.insertNodesBefore(...this.el.content.childNodes)
		PositionMap.addPosition(this, position)
	}

	/** 
	 * When hydrating nodes of current template before a position,
	 * and map template with position.
	 */
	hydrateNodesBefore(position: SlotPosition) {
		PositionMap.addPosition(this, position)
	}

	/** 
	 * Recycle nodes that was firstly created in current template,
	 * move them back to current template.
	 * Note you must ensure these nodes have been inserted to a position already.
	 * Will call disconnect callback before recycling nodes.
	 */
	async recycleNodes() {
		let promise = this.beforeDisconnectCallback(DIRECT_PART_CHANGE)

		// Ensure be able to recycle nodes immediately if possible.
		if (promise) {
			await promise
		}

		this.$recycleDisconnectedNodes()
	}

	/** @internal Detach the range nodes and template position. */
	$recycleDisconnectedNodes() {
		let position = PositionMap.getPosition(this)!
		let firstNode = this.getFirstNode()

		if (firstNode) {
			this.el.content.append(...position.walkNodesFrom(firstNode))
		}

		PositionMap.deletePosition(this, position)
	}

	/** 
	 * Move nodes that was first created in current template, to before a new position.
	 * Note you must ensure these nodes have been inserted to a position.
	 */
	moveNodesBefore(position: SlotPosition) {
		let oldPosition = PositionMap.getPosition(this)!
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

		PositionMap.movePosition(this, oldPosition, position)
	}
}


function noop() {}

import type {Template} from './template'
import type {SlotPosition} from './slot-position'


/** Represents the two-way mapping between each template and the boundary immediately after it. */
export class SlotPositionMap {

	/** The boundary immediately after each template. */
	private tpMap = new WeakMap<Template<any>, SlotPosition>()

	/** The template immediately before each boundary, if any. */
	private ptMap = new WeakMap<SlotPosition, Template<any>>()

	/** Links a template between its predecessor and the destination boundary. */
	addPosition(template: Template<any>, position: SlotPosition) {
		this.link(this.ptMap.get(position), template.startInnerPosition)
		this.link(template, position)
	}

	/**
	 * Returns the exclusive end of the template's node range,
	 * or `undefined` if it has no recorded position.
	 */
	getPosition(template: Template<any>): SlotPosition | undefined {
		return this.tpMap.get(template)
	}

	/** Updates the links at the old and new boundaries when a template moves. */
	movePosition(template: Template<any>, oldPosition: SlotPosition, position: SlotPosition) {
		this.link(this.ptMap.get(template.startInnerPosition), oldPosition)
		this.addPosition(template, position)
	}

	/** Removes both links for the template and joins its predecessor to the following boundary. */
	deletePosition(template: Template<any>, position: SlotPosition) {
		this.link(this.ptMap.get(template.startInnerPosition), position)
		this.tpMap.delete(template)
		this.ptMap.delete(template.startInnerPosition)
	}

	/**
	 * Links a boundary to its preceding template, if any.
	 * The first boundary has no predecessor.
	 */
	private link(template: Template<any> | undefined, position: SlotPosition) {
		if (template) {
			this.tpMap.set(template, position)
			this.ptMap.set(position, template)
		}
		else {
			this.ptMap.delete(position)
		}
	}
}

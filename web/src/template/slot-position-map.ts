import type {Template} from './template'
import type {SlotPosition} from './slot-position'


/** Track each template and the boundary immediately after it in both directions. */
export class SlotPositionMap {

	/** Boundary immediately after each template. */
	private tpMap = new WeakMap<Template<any>, SlotPosition>()

	/** Template immediately before each boundary, if any. */
	private ptMap = new WeakMap<SlotPosition, Template<any>>()

	/** Insert a template between the previous template and the destination. */
	addPosition(template: Template<any>, position: SlotPosition) {
		this.link(this.ptMap.get(position), template.startInnerPosition)
		this.link(template, position)
	}

	/** Return the exclusive end of the template's node range. */
	getPosition(template: Template<any>): SlotPosition | undefined {
		return this.tpMap.get(template)
	}

	/** Close the old gap and overwrite the moved template's links in place. */
	movePosition(template: Template<any>, oldPosition: SlotPosition, position: SlotPosition) {
		this.link(this.ptMap.get(template.startInnerPosition), oldPosition)
		this.addPosition(template, position)
	}

	/** Close the gap and discard both links owned by the removed template. */
	deletePosition(template: Template<any>, position: SlotPosition) {
		this.link(this.ptMap.get(template.startInnerPosition), position)
		this.tpMap.delete(template)
		this.ptMap.delete(template.startInnerPosition)
	}

	/** The first boundary in a range has no preceding template. */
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

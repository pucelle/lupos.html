import type {Part} from 'lupos'
import {Component, ComponentConstructor} from '../component'
import {ProjectionRange, TemplateSlot, makeTemplateByComponent} from '../template'
import {matchDynamicComponent} from '../template/html-locator'


/** 
 * After compiling all the properties applied to a component,
 * and update latest component reference.
 * get this binder as a function.
 */
type DynamicComponentBinder = (com: Component) => Part | void


/** 
 * Compiled by:
 * 
 * ```html
 * 	<${DynamicComponent}>
 * ```
 */
export class DynamicComponentBlock {

	readonly binder: DynamicComponentBinder
	readonly slot: TemplateSlot

	/** DOM range shared by every receiver of this dynamic tag. */
	readonly $projectionRange: ProjectionRange | null

	private originalEl: HTMLElement | undefined
	private Com: ComponentConstructor | null = null

	constructor(binder: DynamicComponentBinder, originalEl: HTMLElement, slot: TemplateSlot, projectionRange: ProjectionRange | null = null) {
		this.binder = binder
		this.originalEl = originalEl
		this.slot = slot
		this.$projectionRange = projectionRange
	}

	/** Update with new Component Constructor. */
	update(NewCom: ComponentConstructor) {
		if (NewCom === this.Com) {
			return
		}

		let el = this.originalEl
		if (el) {
			el = matchDynamicComponent(el, NewCom, this.$projectionRange)
		}

		let com = new NewCom(el)
		let events = this.binder(com)

		// Only a replacement moves the nodes. The initial host may already be hydrated.
		com.$projectionRange = this.$projectionRange
		if (this.Com) {
			this.$projectionRange?.moveTo(com.el)
		}
		else {
			this.originalEl = undefined
		}

		let template = makeTemplateByComponent(com, events || undefined)
		this.slot.updateExternalTemplate(template, [])

		this.Com = NewCom
	}
}

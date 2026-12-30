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

	/** The DOM range shared by successive receivers of the dynamic tag. */
	readonly $projectionRange: ProjectionRange | null

	private originalEl: HTMLElement | undefined

	/** The constructor of the active component. */
	private type: ComponentConstructor | null = null

	constructor(binder: DynamicComponentBinder, originalEl: HTMLElement, slot: TemplateSlot, projectionRange: ProjectionRange | null = null) {
		this.binder = binder
		this.originalEl = originalEl
		this.slot = slot
		this.$projectionRange = projectionRange
	}

	/** Replaces the active component when its constructor changes. */
	update(type: ComponentConstructor) {
		if (type === this.type) {
			return
		}

		let el = this.originalEl
		if (el) {
			el = matchDynamicComponent(el, type, this.$projectionRange)
		}

		let com = new type(el)
		let events = this.binder(com)

		// Only replacements move the projected nodes.
		// The initial host may already contain hydrated content.
		com.$projectionRange = this.$projectionRange
		if (this.type) {
			this.$projectionRange?.moveTo(com.el)
		}
		else {
			this.originalEl = undefined
		}

		let template = makeTemplateByComponent(com, events || undefined)
		this.slot.updateExternalTemplate(template, [])

		this.type = type
	}
}

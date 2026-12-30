import {trackGet} from 'lupos'
import {TemplateSlot, SlotPosition, SlotPositionType, SlotEndOuterPositionType} from '../template'
import {Component} from './component'
import {RenderResult} from './types'


/** Rendered result, or a function to return it. */
export type RenderResultRenderer = RenderResult | (() => RenderResult)


/** 
 * Render a component like with `<slot>` as tag to contain content specified by html`...` bound with `context`,
 * or contain responsive content render by function like `() => html`...`` bound with `context`.
 */
export function render(renderer: RenderResultRenderer, context: any = null): RenderedComponentLike {
	return new RenderedComponentLike(renderer, context)
}


/** 
 * Same as an anonymous component, except it attaches to a context,
 * and render all the things within that context.
 */
export class RenderedComponentLike<E = any> extends Component<E> {

	/** `context` can be overwritten. */
	context: any

	/** `renderer` can be overwritten. */
	renderer: RenderResultRenderer

	/** The last resolved component, retained while its element is disconnected. */
	private componentRenderedAs: Component | null = null

	constructor(renderer: RenderResultRenderer, context: any, el: HTMLElement = document.createElement('slot')) {
		super(el)
		
		this.renderer = renderer
		this.context = context
	}
	
	/** Replace context of content slot. */
	protected override initContentSlot(): TemplateSlot {
		let position = new SlotPosition<SlotEndOuterPositionType>(SlotPositionType.AfterContent, this.el)
		return new TemplateSlot(position)
	}

	protected override render(): RenderResult {
		trackGet(this, 'renderer')

		if (typeof this.renderer === 'function') {
			return this.renderer.call(this.context)
		}
		else {
			return this.renderer
		}
	}

	/** Invalidates the lookup when the renderer replaces or appends content. */
	protected override onUpdated() {
		super.onUpdated()

		if (this.componentRenderedAs && this.componentRenderedAs.el !== this.el.lastElementChild) {
			this.componentRenderedAs = null
		}
	}

	/**
	 * Returns the component on the last rendered element, or `null` for empty content.
	 * E.g., render a popup or contextmenu based on current rendered.
 	 * Normally you should wait for render complete then get, or you will receive `null`.
	 */
	getAs<T extends typeof Component = typeof Component>(cons: T): InstanceType<T> | null {
		if (this.componentRenderedAs?.connected) {
			return this.componentRenderedAs as InstanceType<T>
		}

		let element = this.hasContentRendered() && this.el.lastElementChild
		if (!element) {
			this.componentRenderedAs = null
		}
		else if (element !== this.componentRenderedAs?.el) {
			this.componentRenderedAs = cons.from(element)

			if (!this.componentRenderedAs && this.connected) {
				throw new Error(`The "renderer" must render a "<${cons.name}>" type of component!`)
			}
		}

		return this.componentRenderedAs as InstanceType<T> | null
	}
}
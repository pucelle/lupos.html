import {HTMLLocator, HydrateHTMLLocator} from './html-locator'
import {getComponentHydrationHash} from '../component/from-element'
import type {ComponentConstructor} from '../component/types'


/** 
 * Create a template maker from inner html string.
 * Call the returned function to get a template element containing the html content.
 */
export class HTMLMaker {

	private html: string
	private wrapped: boolean
	private template: HTMLTemplateElement | null = null

	/** One cached fragment may be shared by literals with different component constructors. */
	private componentHosts?: [Element, number][]

	constructor(html: string, wrapped: boolean = false) {
		this.html = html
		this.wrapped = wrapped
	}

	private initTemplate() {
		this.template = document.createElement('template')
		this.template.innerHTML = this.html

		// Remove wrapped container.
		if (this.wrapped) {
			let container = this.template.content.firstElementChild!
			container.replaceWith(...container.childNodes)
		}
	}

	/** Resolve the compiler's constructor table before cloning or matching any host. */
	private prepareComponents(constructors: readonly ComponentConstructor[]) {
		if (!this.componentHosts) {
			this.componentHosts = []
			for (let el of this.template!.content.querySelectorAll('[com]')) {
				let index = el.getAttribute('com')!
				if (/^\d+$/.test(index) && constructors[Number(index)]) {
					this.componentHosts.push([el, Number(index)])
				}
			}
		}

		for (let [el, index] of this.componentHosts) {
			let hash = getComponentHydrationHash(constructors[index]) ?? ''
			if (el.getAttribute('com') !== hash) {
				el.setAttribute('com', hash)
			}
		}
	}

	/** Note `hydrateNodes` should have at least one element if provided. */
	make(
		hydrateNodes: ArrayLike<ChildNode> | undefined,
		constructors?: readonly ComponentConstructor[]
	): HTMLLocator | HydrateHTMLLocator {
		if (!this.template) {
			this.initTemplate()
		}

		if (constructors) {
			this.prepareComponents(constructors)
		}

		if (hydrateNodes) {
			return new HydrateHTMLLocator(this.template!, hydrateNodes)
		}
		else {
			return new HTMLLocator(this.template!)
		}
	}
}

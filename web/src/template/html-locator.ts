import {willHydrateFrom} from '../component'
import {getComponentByElement, getComponentHydrationHash} from '../component/from-element'
import type {ComponentConstructor} from '../component/types'
import type {SlotRange} from './slot-range'


/** Dynamic placeholders must wait for the selected constructor. */
const DynamicComponentTemplates = /*#__PURE__*/ new WeakMap<HTMLElement, Element>()


/** Read the identity from formatted SSR markup, excluding development names. */
function getRenderedComponentHash(el: Element): string | null {
	return el.getAttribute('com')
}


/** Replace a mismatched dynamic host, keeping the caller’s slot content. */
export function matchDynamicComponent(el: HTMLElement, Com: ComponentConstructor, slot: SlotRange | null): HTMLElement {
	let template = DynamicComponentTemplates.get(el)
	if (!template) {
		return el
	}

	DynamicComponentTemplates.delete(el)
	if (el.getAttribute('com') === getComponentHydrationHash(Com)) {
		return el
	}

	let fresh = template.cloneNode(false) as HTMLElement
	if (slot) {
		fresh.append(...slot.walkNodes())
	}

	el.replaceWith(fresh)
	return fresh
}


/** For locating comment nodes by their id. */
export class HTMLLocator {

	/** The template element to store all child nodes. */
	el: HTMLTemplateElement

	/** The comment map to store comments by id. */
	private markerMap: Map<string, Comment> = new Map()

	constructor(template: HTMLTemplateElement) {

		// Clone the parsed fragment so unwrapped SVG nodes keep their namespace and siblings.
		this.el = template.cloneNode(false) as HTMLTemplateElement
		this.el.content.appendChild(template.content.cloneNode(true))
		
		this.walkForMarkers()
	}

	private walkForMarkers() {
		let walker = document.createTreeWalker(
			this.el.content, 
			NodeFilter.SHOW_COMMENT,
			null
		)

		let currentNode
		while (currentNode = walker.nextNode()) {
			let id = (currentNode as Comment).textContent
			this.markerMap.set(id, currentNode as Comment)
		}
	}

	childAt(index: number) {
		return this.el.content.childNodes[index]
	}

	getMarker(id: string): Comment {
		return this.markerMap.get(id)!
	}

	getNodes(_id: string): undefined {
		return undefined
	}
}


/** For hydration comment nodes by their id. */
export class HydrateHTMLLocator {

	/** The template element to store all child nodes. */
	el: HTMLTemplateElement
	
	/** Nodes after hydrated. */
	private hydratedNodes: ChildNode[]

	/** The comment map to store comments by id. */
	private markerMap: Map<string, Comment> = new Map()

	/** The ranged nodes of specified id. */
	private rangedNodesMap: Map<string, ChildNode[]> = new Map()

	/** Note `hydrateNodes` should have at least one element. */
	/** Constructors indexed by named component placeholders. */
	private readonly constructors: readonly ComponentConstructor[]

	constructor(
		template: HTMLTemplateElement,
		hydrateNodes: ArrayLike<ChildNode>,
		constructors: readonly ComponentConstructor[] = []
	) {
		this.constructors = constructors
		this.hydratedNodes = new Array(template.content.childNodes.length)

		// Initialize an empty template container.
		this.el = document.createElement('template')

		// Patch to SSR nodes.
		this.patchNodesRecursively(template.content.childNodes, hydrateNodes, 0, false)
	}

	/** Returns the node index which have handled hydration end at. */
	private patchNodesRecursively(
		templateNodes: ArrayLike<ChildNode>,
		hydrateNodes: ArrayLike<ChildNode>,
		depth: number,
		canClearRestTNodes: boolean
	): number {
		let hIndex = 0
		let latestHNode = hydrateNodes[0]

		for (let tIndex = 0; tIndex < templateNodes.length; tIndex++) {
			let tNode = templateNodes[tIndex]
			let hNode = hIndex < hydrateNodes.length ? hydrateNodes[hIndex] : null

			// hydration list end, clone from template to append.
			if (!hNode) {
				hNode = tNode.cloneNode(true) as ChildNode
				this.walkAndMapMarkers(hNode as Element)

				latestHNode.after(hNode)
			}
			else if (tNode.nodeType === Node.ELEMENT_NODE) {
				let hNodeMismatch = hNode.nodeType !== Node.ELEMENT_NODE
					|| !this.matchesElement(tNode as Element, hNode as Element)

				// Missing match, replace it.
				if (hNodeMismatch) {
					let newHNode = tNode.cloneNode(true) as ChildNode
					this.walkAndMapMarkers(newHNode as Element)

					hNode!.replaceWith(newHNode)
					hNode = newHNode
				}

				// Handle component. 
				else if ((tNode as Element).hasAttribute('com')) {
					if ((tNode as Element).getAttribute('com') === '' && getRenderedComponentHash(hNode as Element)) {
						DynamicComponentTemplates.set(hNode as HTMLElement, tNode as Element)
					}

					this.patchElementAttributes(tNode as Element, hNode as Element)

					if (tNode.childNodes.length > 0) {
						this.patchRestSlotNodes(tNode as Element, hNode as Element, depth)
					}
					else {
						willHydrateFrom(hNode as Element, hNode.firstChild)
					}
				}

				// Skip rest slot contents hydration.
				else if ((tNode as Element).localName !== 'slot') {
					this.patchElementAttributes(tNode as Element, hNode as Element)

					// Skip elements which will apply `:html`. 
					if (!(tNode as Element).hasAttribute('html')) {
						this.patchChildNodesRecursively(tNode, hNode, depth)
					}
				}
			}
			else if (tNode.nodeType === Node.COMMENT_NODE) {
				let markerId = tNode.textContent!

				let hNodeMismatch = hNode.nodeType !== Node.COMMENT_NODE
					|| hNode.textContent !== markerId

				// Search for the comment marker by id.
				if (hNodeMismatch) {
					let markerIndex = this.findMarker(markerId, hIndex, hydrateNodes)
					if (markerIndex !== -1) {
						hIndex = markerIndex
						hNode = hydrateNodes[markerIndex]
						hNodeMismatch = false
					}
				}

				// Missing match, replace it.
				if (hNodeMismatch) {
					let newHNode = tNode.cloneNode(true) as ChildNode
					hNode!.replaceWith(newHNode)
					hNode = newHNode
				}

				if (markerId) {
					this.markerMap.set(markerId, hNode as Comment)
				}
			}
			else if (tNode.nodeType === Node.TEXT_NODE) {
				let hNodeMismatch = hNode.nodeType !== Node.TEXT_NODE

				// Missing match, insert text before current node.
				if (hNodeMismatch) {
					let newText = tNode.cloneNode(true) as ChildNode
					hNode.before(newText)

					if (depth === 0) {
						this.hydratedNodes[tIndex] = newText
					}

					// A live childNodes list now includes the new text.
					// Not enter when hydrateNodes is a snapshot array.
					// That happens, for example, when component hydration starts after
					// the first child and initContentSlot passes a slice of childNodes.
					if (hydrateNodes[hIndex] === newText) {
						hIndex++
					}

					latestHNode = newText
					continue
				}
				else {
					hNode.textContent = tNode.textContent
				}
			}

			if (depth === 0) {
				this.hydratedNodes[tIndex] = hNode
			}
			
			latestHNode = hNode
			hIndex++
		}

		// Removes redundant nodes.
		// If is children of a sub component, like `...<Sub>HERE</Sub>`,
		// Will not remove rest nodes because they may be de newly made contents
		// inside <Sub>, so we leave them to be handled by <Sub> component.
		if (hIndex < hydrateNodes.length
			&& !canClearRestTNodes
		) {
			this.clearHydrateNodes(templateNodes, hydrateNodes, hIndex)
		}

		return hIndex
	}

	/** Match named component hosts by their server hash, with a fallback for legacy HTML. */
	private matchesElement(template: Element, rendered: Element): boolean {
		if (template.localName !== rendered.localName) {
			return false
		}

		let hash = getRenderedComponentHash(rendered)
		if (!hash) {
			return true
		}

		let index = template.getAttribute('com')
		if (index === null) {
			return false
		}

		let Com = index === '' ? undefined : this.constructors[Number(index)]
		return !Com || getComponentHydrationHash(Com) === hash
	}

	/** Patch for rest slot nodes. */
	private patchRestSlotNodes(tNode: Element, hNode: Element, depth: number) {

		// Locate hydrated rest slot contents.
		let restSlotMarkerId = tNode.firstChild!.textContent!
		let restSlotMarker = this.walkAndFindMarker(hNode, restSlotMarkerId)

		if (restSlotMarker) {
			let restSlotParent = restSlotMarker.parentElement!


			// Have `<slot />` exists in component,
			// rest nodes get inserted into it.
			if (restSlotParent.localName === 'slot') {
				let hNodes = restSlotParent.childNodes
				this.patchNodesRecursively(tNode.childNodes, hNodes, depth + 1, true)

				// Hydrate from first child of component.
				willHydrateFrom(hNode, hNode.firstChild)
			}

			// `<slot />` is not exist in component,
			// rest nodes get inserted into start position of component.
			else {
				let hNodes = restSlotParent.childNodes
				let endIndex = this.patchNodesRecursively(tNode.childNodes, hNodes, depth + 1, true)
				let fromNode = endIndex >= hNodes.length ? null : hNodes[endIndex]

				// Nodes from the index are the nodes rendered by sub component itself.
				// But may insert more nodes before when parent updating.
				willHydrateFrom(hNode, fromNode)
			}
		}

		// Without the boundary, the child must render afresh. Discard its stale
		// subtree before installing the parent-owned slot nodes.
		else {
			let template = document.createElement('template')

			for (let i = 0; i < tNode.childNodes.length; i++) {
				let cloned = tNode.childNodes[i].cloneNode(true)
				template.content.append(cloned)
			}

			this.walkAndMapMarkers(template.content)
			hNode.replaceChildren(template.content)
		}
	}

	/** 
	 * Patch element attributes, ensure hNode have
	 * all the attributes tNode provided,
	 * But leaves additional attrs which hNode have only.
	 */
	private patchElementAttributes(tNode: Element, hNode: Element) {
		let tAttrs = tNode.attributes
		let hAttrs = hNode.attributes

		for (let tAttr of tAttrs) {
			if (tAttr.name !== 'com' && hAttrs.getNamedItem(tAttr.name)?.value !== tAttr.value) {
				hAttrs.setNamedItem(tAttr.cloneNode() as Attr)
			}
		}
	}

	/** Can handle when `hNode` have no child nodes. */
	private patchChildNodesRecursively(tNode: Node, hNode: Node, depth: number) {

		// Empty text node will be removed.
		if (hNode.childNodes.length === 0) {
			if (tNode.childNodes.length > 0) {
				for (let child of tNode.childNodes) {
					hNode.appendChild(child.cloneNode(true))
				}
			}
		}

		// Skip both have no child nodes.
		else if (hNode.childNodes.length > 0) {
			this.patchNodesRecursively(tNode.childNodes, hNode.childNodes, depth + 1, false)
		}
	}

	/** Clear hydration nodes that have no template nodes match. */
	private clearHydrateNodes(templateNodes: ArrayLike<ChildNode>, hydrateNodes: ArrayLike<ChildNode>, hIndex: number) {
		
		// Like `<Row><Col /></Row>`, row template not specify `<slot>`,
		// so `<Col />` becomes silent rest slot contents.
		let clearFromIndex = hydrateNodes.length - 1

		if (templateNodes.length === 0) {
			let containerCom = getComponentByElement(hydrateNodes[0].parentElement!)
			if (containerCom) {
				let restSlotStartNode = containerCom.$getRestSlotStartNode()
				if (restSlotStartNode) {
					for (let i = hydrateNodes.length - 1; i >= hIndex; i--) {
						if (hydrateNodes[i] === restSlotStartNode) {
							clearFromIndex = i - 1
							break
						}
					}
				}
			}
		}

		if (clearFromIndex >= hIndex) {
			for (let i = clearFromIndex; i >= hIndex; i--) {
				hydrateNodes[i].remove()
			}
		}
	}

	/** Walk and build markers map. */
	private walkAndMapMarkers(node: Node) {
		if (node.nodeType === Node.COMMENT_NODE) {
			let id = (node as Comment).textContent
			if (id) {
				this.markerMap.set(id, node as Comment)
			}
		}
		else if (node.nodeType === Node.ELEMENT_NODE
			|| node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
		) {	
			let walker = document.createTreeWalker(
				node, 
				NodeFilter.SHOW_COMMENT,
				null
			)

			let currentNode
			while (currentNode = walker.nextNode()) {
				let id = (currentNode as Comment).textContent
				if (id) {
					this.markerMap.set(id, currentNode as Comment)
				}
			}
		}
	}

	/** Walk and try to find a specified id of marker. */
	private walkAndFindMarker(node: Node, markerId: string): Node | undefined {
		let walker = document.createTreeWalker(
			node, 
			NodeFilter.SHOW_COMMENT,
			null
		)

		let currentNode
		while (currentNode = walker.nextNode()) {
			let id = (currentNode as Comment).textContent
			if (id === markerId) {
				return currentNode
			}
		}

		return undefined
	}

	/** Scan for specified id marker. */
	private findMarker(markerId: string, hIndex: number, hydrateNodes: ArrayLike<ChildNode>): number {
		for (let i = hIndex + 1; i < hydrateNodes.length; i++) {
			let node = hydrateNodes[i]
			if (node.nodeType === Node.COMMENT_NODE
				&& node.textContent === markerId
			) {
				let rangedNodes: ChildNode[] = Array.prototype.slice.call(hydrateNodes, hIndex, i)
				this.rangedNodesMap.set(markerId, rangedNodes)
				
				return i
			}
		}

		return -1
	}

	childAt(index: number) {
		return this.hydratedNodes[index]
	}

	getMarker(id: string): Comment {
		return this.markerMap.get(id)!
	}

	getNodes(id: string): ChildNode[] | undefined {
		return this.rangedNodesMap.get(id)
	}
}

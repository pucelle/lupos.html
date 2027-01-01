import {willHydrateFrom} from '../component'
import {getComponentByElement, getComponentHydrationHash} from '../component/from-element'
import type {ComponentConstructor} from '../component/types'
import {copyChildNodes} from './copy-child-nodes'
import type {ProjectionRange} from './projection-range'


/** Dynamic placeholders must wait for the selected constructor. */
const DynamicComponentTemplates = /*#__PURE__*/ new WeakMap<HTMLElement, Element>()


/** Replace a mismatched dynamic host, keeping the caller’s slot content. */
export function matchDynamicComponent(el: HTMLElement, Com: ComponentConstructor, range: ProjectionRange | null): HTMLElement {
	let template = DynamicComponentTemplates.get(el)
	if (!template) {
		return el
	}

	DynamicComponentTemplates.delete(el)
	if (el.getAttribute('com') === getComponentHydrationHash(Com)) {
		return el
	}

	let fresh = template.cloneNode(false) as HTMLElement
	if (range) {
		fresh.append(...range.walkNodes())
	}

	el.replaceWith(fresh)
	return fresh
}


/** Represents the nodes of a newly cloned HTML fragment. */
export class HTMLLocator {

	/** The container holding the cloned nodes until insertion. */
	el: HTMLTemplateElement

	/** The comment markers indexed on the first lookup. */
	private markerMap?: Map<string, Comment>

	constructor(template: HTMLTemplateElement) {

		// Clone the fragment so unwrapped SVG nodes keep their namespace and siblings.
		this.el = template.cloneNode(false) as HTMLTemplateElement
		this.el.content.appendChild(template.content.cloneNode(true))
	}

	/** Returns a top-level node by its position in the fragment. */
	childAt(index: number): ChildNode {
		return this.el.content.childNodes[index]
	}

	/** Returns the comment with the specified compiler-generated ID. */
	getMarker(id: string): Comment {
		this.markerMap ??= this.collectMarkers()
		return this.markerMap.get(id)!
	}

	/** Indexes the comments while the fragment still contains the cloned nodes. */
	private collectMarkers(): Map<string, Comment> {
		let markers = new Map<string, Comment>()
		let walker = document.createTreeWalker(this.el.content, NodeFilter.SHOW_COMMENT)
		let node: Node | null

		while (node = walker.nextNode()) {
			markers.set((node as Comment).data, node as Comment)
		}

		return markers
	}

	/** A fresh fragment has no server-rendered nodes to hydrate. */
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
	constructor(template: HTMLTemplateElement, hydrateNodes: ArrayLike<ChildNode>) {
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
					if ((tNode as Element).getAttribute('com') === '' && (hNode as Element).getAttribute('com')) {
						DynamicComponentTemplates.set(hNode as HTMLElement, tNode as Element)
					}

					this.patchElementAttributes(tNode as Element, hNode as Element)

					if (tNode.childNodes.length > 0) {
						this.patchProjectedNodes(tNode as Element, hNode as Element, depth)
					}
					else {
						willHydrateFrom(hNode as Element, hNode.firstChild)
					}
				}

				// The caller hydrates projected content.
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

		let hash = rendered.getAttribute('com')
		let expected = template.getAttribute('com')

		// A dynamic host is checked later when its constructor is selected.
		return !hash || expected === '' || expected === hash
	}

	/** Matches projected nodes during hydration even if the receiver has moved them. */
	private patchProjectedNodes(tNode: Element, hNode: Element, depth: number) {

		let projectionParent = this.findProjectionParent(tNode, hNode)
		if (projectionParent) {

			// Have `<slot />` exists in component,
			// rest nodes get inserted into it.
			if (projectionParent.localName === 'slot') {
				let hNodes = projectionParent.childNodes
				this.patchNodesRecursively(tNode.childNodes, hNodes, depth + 1, true)

				// Hydrate from first child of component.
				willHydrateFrom(hNode, hNode.firstChild)
			}

			// `<slot />` is not exist in component,
			// rest nodes get inserted into start position of component.
			else {
				let hNodes = projectionParent.childNodes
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
		
		// A direct host such as `<Row><Col /></Row>`
		// must keep its projected children during hydration.
		let clearFromIndex = hydrateNodes.length - 1

		if (templateNodes.length === 0) {
			let host = getComponentByElement(hydrateNodes[0].parentElement!)
			let start = host?.$projectionRange?.firstNode
			if (start) {
				for (let i = clearFromIndex; i >= hIndex; i--) {
					if (hydrateNodes[i] === start) {
						clearFromIndex = i - 1
						break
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

	/** Returns the host or its own slot when the projected range still matches the caller. */
	private findProjectionParent(template: Element, host: Element): Element | null {
		let start = template.firstChild!
		let first = host.firstChild

		if (first?.nodeType === Node.COMMENT_NODE && first.textContent === start.textContent) {
			return this.matchesAnchors(start, first) ? host : null
		}

		// A child component can reuse the same marker IDs inside its own outlet.
		let walker = document.createTreeWalker(host, NodeFilter.SHOW_COMMENT)
		let node
		
		while (node = walker.nextNode()) {
			if (node.textContent !== start.textContent) {
				continue
			}

			let slot = node.parentElement!
			if (slot === host || slot.localName !== 'slot' || slot.firstChild !== node) {
				continue
			}

			let parent = slot.parentElement!
			while (parent !== host && !parent.hasAttribute('com')) {
				parent = parent.parentElement!
			}

			if (parent === host && this.matchesAnchors(start, slot.firstChild!)) {
				return slot
			}
		}

		return null
	}

	/** Checks the caller's direct anchors in order before patching any nodes. */
	private matchesAnchors(start: ChildNode, first: ChildNode): boolean {
		let node = first
		for (let expected = start.nextSibling; expected; expected = expected.nextSibling) {
			if (expected.nodeType !== Node.COMMENT_NODE) {
				continue
			}

			// A projected list normally ends at the last child, regardless of its size.
			let id = expected.textContent
			if (!expected.nextSibling) {
				let last = first.parentNode!.lastChild!
				if (last !== node && last.nodeType === Node.COMMENT_NODE && last.textContent === id) {
					return true
				}
			}

			// The receiver may append its own content after the projected range.
			let next = node.nextSibling
			while (next && (next.nodeType !== Node.COMMENT_NODE || next.textContent !== id)) {
				next = next.nextSibling
			}

			if (!next) {
				return false
			}

			node = next
		}

		return true
	}

	/** Scan for specified id marker. */
	private findMarker(markerId: string, hIndex: number, hydrateNodes: ArrayLike<ChildNode>): number {
		for (let i = hIndex + 1; i < hydrateNodes.length; i++) {
			let node = hydrateNodes[i]
			if (node.nodeType === Node.COMMENT_NODE
				&& node.textContent === markerId
			) {
				this.rangedNodesMap.set(markerId, copyChildNodes(hydrateNodes, hIndex, i))
				
				return i
			}
		}

		return -1
	}

	childAt(index: number): ChildNode {
		return this.hydratedNodes[index]
	}

	getMarker(id: string): Comment {
		return this.markerMap.get(id)!
	}

	getNodes(id: string): ChildNode[] | undefined {
		return this.rangedNodesMap.get(id)
	}
}

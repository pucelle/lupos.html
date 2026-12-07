import type {Component} from './component'
import type {ComponentConstructor} from './types'


/** An uncompiled subclass must not inherit its parent component identity. */
export function getComponentHydrationHash(Com: ComponentConstructor): string | undefined {
	return Com.HydrationHash
}


/** 
 * Type hashes indexed by component instance ID for final SSR formatting.
 * Index by a document, so can also GC after document recycled.
 */
const SSRComponentHashes = /*#__PURE__*/ new WeakMap<Document, Map<string, string>>()


/** 
 * Record the identity using the same marker and instance ID used for debugging.
 * Only for SSR env.
 */
export function recordSSRComponent(el: Element, iid: number, Com: ComponentConstructor) {
	let key = String(iid)
	el.setAttribute('com', Com.name)
	el.setAttribute('iid', key)

	let hash = getComponentHydrationHash(Com)
	if (hash) {
		// Cached template fragments may still belong to an earlier SSR document.
		let doc = document
		let hashes = SSRComponentHashes.get(doc)
		if (!hashes) {
			hashes = new Map()
			SSRComponentHashes.set(doc, hashes)
		}

		hashes.set(key, hash)
	}
}


/** Resolve the hash for an instance in the document being serialized. */
export function getSSRComponentHash(doc: Document, iid: string): string | undefined {
	return SSRComponentHashes.get(doc)?.get(iid)
}


/** To cache `element -> component` map. */
const ElementComponentMap: WeakMap<Element, Component> = /*#__PURE__*/new WeakMap()

/** 
 * To cache elements for components which will be hydrated.
 * Map value is the child node should hydrate from.
 */
const WillHydrateFromMap: WeakMap<Element, ChildNode | null> = /*#__PURE__*/new WeakMap()



/** Add an `element -> component` map after component connected. */
export function addElementComponentMap(el: Element, com: Component) {
	ElementComponentMap.set(el, com)
}


/** Delete `element -> component` map after component disconnected. */
export function deleteElementComponentMap(el: Element) {
	ElementComponentMap.delete(el)
}


/** Get component instance by an associated element. */
export function getComponentByElement(el: Element): Component | undefined {
	return ElementComponentMap.get(el)
}


/** Test whether have component instance bound by an associated element. */
export function hasComponentByElement(el: Element): boolean {
	return ElementComponentMap.has(el)
}


/** Element related component will be hydrated later. */
export function willHydrateFrom(el: Element, fromNode: ChildNode | null) {
	WillHydrateFromMap.set(el, fromNode)
}


/** Check the index that a component element need to be hydrated from. */
export function needsHydrateFrom(el: Element): ChildNode | null | undefined {
	return WillHydrateFromMap.get(el)
}


/** To complete hydration of element. */
export function completeHydration(el: Element) {
	WillHydrateFromMap.delete(el)
}

